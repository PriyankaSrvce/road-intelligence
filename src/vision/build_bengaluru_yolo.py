"""Convert Bengaluru Pascal-VOC XML annotations + images into a YOLO dataset.

Maps frozen classes from configs/classes.yaml:
    D00 -> 0 (longitudinal_crack)
    D10 -> 1 (transverse_crack)
    D20 -> 2 (alligator_crack)
    D40 -> 3 (pothole)

Clean frames (only "Clean" objects) get empty .txt label files.
Unmapped codes (e.g. Block crack, D01, D11, Repair) are dropped, and by default
frames containing any unmapped code are excluded until team review.

Run from repo root:
    python src/vision/build_bengaluru_yolo.py
"""
import argparse
import shutil
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

import cv2
import pandas as pd
import yaml

IMG_EXTS = (".jpg", ".jpeg", ".png")


def load_class_map(cfg_path: Path):
    cfg = yaml.safe_load(cfg_path.read_text(encoding="utf-8"))["classes"]
    code_to_id = {}
    names = {}
    for cid, info in cfg.items():
        cid_int = int(cid)
        code_to_id[info["code"]] = cid_int
        names[cid_int] = info["name"]
    return code_to_id, names


def find_image(img_dir: Path, filename: str, stem: str):
    if filename:
        p = img_dir / filename
        if p.exists():
            return p
    for ext in IMG_EXTS:
        p = img_dir / f"{stem}{ext}"
        if p.exists():
            return p
    return None


def parse_xml(xml_path: Path):
    root = ET.parse(xml_path).getroot()
    filename = (root.findtext("filename") or "").strip()
    src = root.find("source")
    meta = {
        "timestamp_ist": (src.findtext("timestamp_ist") or "").strip() if src is not None else "",
        "latitude": src.findtext("latitude") if src is not None else None,
        "longitude": src.findtext("longitude") if src is not None else None,
        "speed_mps": src.findtext("speed_mps") if src is not None else None,
        "gps_accuracy_m": src.findtext("gps_accuracy_m") if src is not None else None,
    }
    objs = []
    for obj in root.findall("object"):
        code = (obj.findtext("name") or "").strip()
        box = obj.find("bndbox")
        if not code or box is None:
            continue
        xmin = float(box.findtext("xmin"))
        ymin = float(box.findtext("ymin"))
        xmax = float(box.findtext("xmax"))
        ymax = float(box.findtext("ymax"))
        objs.append((code, xmin, ymin, xmax, ymax))
    return filename, meta, objs


def clip_box(xmin: float, ymin: float, xmax: float, ymax: float, w: int, h: int):
    cx1 = max(0.0, min(float(w), xmin))
    cy1 = max(0.0, min(float(h), ymin))
    cx2 = max(0.0, min(float(w), xmax))
    cy2 = max(0.0, min(float(h), ymax))
    was_clipped = (cx1 != xmin) or (cy1 != ymin) or (cx2 != xmax) or (cy2 != ymax)
    return cx1, cy1, cx2, cy2, was_clipped


def resize_long_side(img, long_side: int):
    h, w = img.shape[:2]
    if long_side <= 0 or max(h, w) == long_side:
        return img
    scale = long_side / float(max(h, w))
    new_w = int(round(w * scale))
    new_h = int(round(h * scale))
    interp = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_LINEAR
    return cv2.resize(img, (new_w, new_h), interpolation=interp)


def main():
    ap = argparse.ArgumentParser(description="Build Bengaluru YOLO dataset.")
    ap.add_argument("--root", default="data/bengaluru/raw/dataset")
    ap.add_argument("--out", default="data/bengaluru/yolo_all")
    ap.add_argument("--classes", default="configs/classes.yaml")
    ap.add_argument("--long-side", type=int, default=1920)
    ap.add_argument(
        "--include-unmapped",
        action="store_true",
        help="Keep frames with unmapped codes (only dropping unmapped boxes).",
    )
    ap.add_argument("--limit", type=int, default=0, help="Process only first N XMLs (for smoke test).")
    ap.add_argument("--force", action="store_true", help="Delete --out first if it exists.")
    args = ap.parse_args()

    out = Path(args.out)
    if out.exists():
        if not args.force:
            raise SystemExit(f"{out} already exists. Re-run with --force to rebuild.")
        shutil.rmtree(out)

    code_to_id, names = load_class_map(Path(args.classes))
    root = Path(args.root)
    xml_dir = root / "annotations" / "xmls"
    img_dir = root / "images"

    (out / "images" / "all").mkdir(parents=True, exist_ok=True)
    (out / "labels" / "all").mkdir(parents=True, exist_ok=True)

    xml_files = sorted(xml_dir.glob("*.xml"))
    if args.limit > 0:
        xml_files = xml_files[: args.limit]

    stats = Counter()
    unmapped_counts = Counter()
    box_rows = []
    meta_rows = []

    for xp in xml_files:
        filename, meta, objs = parse_xml(xp)
        ip = find_image(img_dir, filename, xp.stem)
        if ip is None:
            stats["missing_image"] += 1
            continue

        img = cv2.imread(str(ip))
        if img is None:
            stats["unreadable_image"] += 1
            continue
        orig_h, orig_w = img.shape[:2]

        codes_raw = [c for c, *_ in objs]
        has_unmapped = False
        has_clean = False
        yolo_lines = []
        kept_ids = []

        for code, xmin, ymin, xmax, ymax in objs:
            if code == "Clean":
                has_clean = True
                stats["clean_boxes_ignored"] += 1
                continue
            if code not in code_to_id:
                has_unmapped = True
                unmapped_counts[code] += 1
                stats["unmapped_boxes_dropped"] += 1
                continue

            cx1, cy1, cx2, cy2, was_clipped = clip_box(xmin, ymin, xmax, ymax, orig_w, orig_h)
            if was_clipped:
                stats["clipped_boxes"] += 1
            if cx2 <= cx1 or cy2 <= cy1:
                stats["degenerate_boxes_skipped"] += 1
                continue

            cid = code_to_id[code]
            cx = ((cx1 + cx2) / 2.0) / orig_w
            cy = ((cy1 + cy2) / 2.0) / orig_h
            bw = (cx2 - cx1) / orig_w
            bh = (cy2 - cy1) / orig_h
            yolo_lines.append(f"{cid} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}")
            kept_ids.append(cid)

        if has_unmapped and not args.include_unmapped:
            stats["excluded_frames_unmapped"] += 1
            continue

        resized = resize_long_side(img, args.long_side)
        new_h, new_w = resized.shape[:2]
        out_img = out / "images" / "all" / f"{xp.stem}.jpg"
        out_lbl = out / "labels" / "all" / f"{xp.stem}.txt"
        cv2.imwrite(str(out_img), resized)
        out_lbl.write_text("\n".join(yolo_lines) + ("\n" if yolo_lines else ""), encoding="utf-8")

        session = xp.stem.rsplit("_frame_", 1)[0]
        is_clean = len(yolo_lines) == 0
        if is_clean:
            stats["clean_frames_written"] += 1
        if has_clean and not yolo_lines:
            stats["clean_tag_empty_labels"] += 1

        stats["frames_written"] += 1
        stats["boxes_written"] += len(yolo_lines)
        for cid in kept_ids:
            box_rows.append({"session": session, "class_id": cid})

        meta_rows.append(
            {
                "image_id": xp.stem,
                "session": session,
                "filename": out_img.name,
                "timestamp_ist": meta["timestamp_ist"],
                "latitude": meta["latitude"],
                "longitude": meta["longitude"],
                "speed_mps": meta["speed_mps"],
                "gps_accuracy_m": meta["gps_accuracy_m"],
                "orig_w": orig_w,
                "orig_h": orig_h,
                "new_w": new_w,
                "new_h": new_h,
                "n_boxes": len(yolo_lines),
                "is_clean": is_clean,
                "codes_raw": "|".join(codes_raw),
            }
        )

    pd.DataFrame(meta_rows).to_csv(out / "frames_meta.csv", index=False)

    ds = {
        "path": str(out.resolve()).replace("\\", "/"),
        "val": "images/all",
        "test": "images/all",
        "names": names,
    }
    with open(out / "dataset.yaml", "w", encoding="utf-8") as f:
        yaml.safe_dump(ds, f, sort_keys=False)

    print("Conversion summary:")
    for k in sorted(stats):
        print(f"  {k}: {stats[k]}")
    if unmapped_counts:
        print("Unmapped codes seen (boxes):", dict(sorted(unmapped_counts.items())))

    if box_rows:
        df = pd.DataFrame(box_rows)
        table = df.pivot_table(index="session", columns="class_id", aggfunc="size", fill_value=0)
        for cid in sorted(names):
            if cid not in table.columns:
                table[cid] = 0
        table = table[sorted(names)]
        table.columns = [names[c] for c in table.columns]
        table["total"] = table.sum(axis=1)
        table.loc["ALL"] = table.sum(axis=0)
        print("\nPer-session class counts:")
        print(table.to_string())


if __name__ == "__main__":
    main()
