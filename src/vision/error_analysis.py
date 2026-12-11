"""Error analysis for YOLO road-damage predictions against ground truth.

Matches predictions to ground truth (IoU >= 0.50), classifies each outcome as
TP, FP, FN, or class confusion, aggregates counts per class and per session,
and saves annotated previews of the worst cases into:
    <out>/<class>/<FN|FP|confusion>/

Run from repo root:
    python src/vision/error_analysis.py --data data/bengaluru/yolo_all/dataset.yaml --split test
"""
import argparse
import os
import shutil
from collections import Counter, defaultdict
from pathlib import Path

os.environ.setdefault("YOLO_CONFIG_DIR", str(Path("runs/.ultralytics").resolve()))

import cv2
import numpy as np
import pandas as pd
import yaml
from ultralytics import YOLO

IMG_EXTS = (".jpg", ".jpeg", ".png")
CLASSES = ["longitudinal_crack", "transverse_crack", "alligator_crack", "pothole"]


def resolve_base(ds: dict, yaml_path: Path) -> Path:
    if "path" in ds and Path(ds["path"]).exists():
        return Path(ds["path"])
    return yaml_path.parent


def compute_iou(a, b) -> float:
    x1 = max(a[0], b[0])
    y1 = max(a[1], b[1])
    x2 = min(a[2], b[2])
    y2 = min(a[3], b[3])
    iw = max(0.0, x2 - x1)
    ih = max(0.0, y2 - y1)
    inter = iw * ih
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1])
    area_b = max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])
    union = area_a + area_b - inter
    return inter / union if union > 0.0 else 0.0


def load_gt_boxes(lbl_path: Path, w: int, h: int):
    boxes = []
    if not lbl_path.exists():
        return boxes
    for line in lbl_path.read_text(encoding="utf-8").splitlines():
        parts = line.strip().split()
        if len(parts) != 5:
            continue
        cid = int(float(parts[0]))
        cx, cy, bw, bh = (float(x) for x in parts[1:])
        x1 = (cx - bw / 2.0) * w
        y1 = (cy - bh / 2.0) * h
        x2 = (cx + bw / 2.0) * w
        y2 = (cy + bh / 2.0) * h
        boxes.append({"cid": cid, "box": (x1, y1, x2, y2), "area_ratio": bw * bh})
    return boxes


def infer_session(stem: str) -> str:
    if "_frame_" in stem:
        return stem.rsplit("_frame_", 1)[0]
    if "_" in stem:
        return stem.split("_", 1)[0]
    return "all"


def draw_preview(img_path: Path, gts, preds, max_side: int = 1280):
    img = cv2.imread(str(img_path))
    if img is None:
        return None
    h, w = img.shape[:2]
    scale = 1.0
    if max_side > 0 and max(h, w) > max_side:
        scale = max_side / float(max(h, w))
        img = cv2.resize(img, (int(round(w * scale)), int(round(h * scale))), interpolation=cv2.INTER_AREA)

    for g in gts:
        x1, y1, x2, y2 = (int(round(v * scale)) for v in g["box"])
        cv2.rectangle(img, (x1, y1), (x2, y2), (0, 200, 0), 3)
        cv2.putText(
            img, f"GT:{CLASSES[g['cid']]}", (x1, max(22, y1 - 6)),
            cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 200, 0), 2,
        )
    for p in preds:
        x1, y1, x2, y2 = (int(round(v * scale)) for v in p["box"])
        cv2.rectangle(img, (x1, y1), (x2, y2), (0, 0, 255), 2)
        cv2.putText(
            img, f"P:{CLASSES[p['cid']]} {p['conf']:.2f}", (x1, min(img.shape[0] - 8, y2 + 22)),
            cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 255), 2,
        )
    return img


def main():
    ap = argparse.ArgumentParser(description="YOLO error analysis: TP, FP, FN, and class confusions.")
    ap.add_argument("--weights", default="models/yolov8s_rdd_india_baseline.pt")
    ap.add_argument("--data", default="data/bengaluru/yolo_all/dataset.yaml")
    ap.add_argument("--split", default="test")
    ap.add_argument("--out", default="data/bengaluru/reports/hard_cases")
    ap.add_argument("--csv-dir", default="data/bengaluru/reports/error_analysis")
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--conf", type=float, default=0.25)
    ap.add_argument("--iou", type=float, default=0.50)
    ap.add_argument("--max-previews", type=int, default=15)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    yaml_path = Path(args.data)
    ds = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    base = resolve_base(ds, yaml_path)
    img_dir = base / ds[args.split]
    lbl_dir = base / ds[args.split].replace("images", "labels", 1)

    img_paths = sorted(p for p in img_dir.iterdir() if p.suffix.lower() in IMG_EXTS)
    if args.limit > 0:
        img_paths = img_paths[: args.limit]

    out_dir = Path(args.out)
    if out_dir.exists():
        shutil.rmtree(out_dir)
    csv_dir = Path(args.csv_dir)
    csv_dir.mkdir(parents=True, exist_ok=True)

    model = YOLO(args.weights)
    cls_counts = {c: Counter() for c in CLASSES}
    sess_counts = defaultdict(Counter)
    confusion_mat = Counter()
    hard_buckets = defaultdict(list)  # (cname, kind) -> list of (score, img_path, gts, preds, note)
    frame_stats = []

    print(f"Running error analysis on {len(img_paths)} images (imgsz={args.imgsz}, conf={args.conf}, iou={args.iou})...")
    for idx, ip in enumerate(img_paths, 1):
        img = cv2.imread(str(ip))
        if img is None:
            continue
        h, w = img.shape[:2]
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        blur_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        brightness = float(gray.mean())

        gts = load_gt_boxes(lbl_dir / f"{ip.stem}.txt", w, h)
        res = model.predict(source=img, imgsz=args.imgsz, conf=args.conf, device=args.device, verbose=False)[0]
        preds = []
        if res.boxes is not None and len(res.boxes) > 0:
            xyxy = res.boxes.xyxy.cpu().numpy()
            confs = res.boxes.conf.cpu().numpy()
            cids = res.boxes.cls.cpu().numpy().astype(int)
            for box, cf, ci in zip(xyxy, confs, cids):
                preds.append({"cid": int(ci), "conf": float(cf), "box": tuple(float(v) for v in box)})
        preds.sort(key=lambda d: d["conf"], reverse=True)

        matched_gt = set()
        matched_pred = set()
        session = infer_session(ip.stem)

        # Pass 1: same-class TP
        for pi, p in enumerate(preds):
            best_gi, best_iou = -1, 0.0
            for gi, g in enumerate(gts):
                if gi in matched_gt or g["cid"] != p["cid"]:
                    continue
                iou = compute_iou(p["box"], g["box"])
                if iou >= args.iou and iou > best_iou:
                    best_gi, best_iou = gi, iou
            if best_gi >= 0:
                matched_gt.add(best_gi)
                matched_pred.add(pi)
                cname = CLASSES[p["cid"]]
                cls_counts[cname]["TP"] += 1
                sess_counts[session]["TP"] += 1

        # Pass 2: cross-class confusion
        for pi, p in enumerate(preds):
            if pi in matched_pred:
                continue
            best_gi, best_iou = -1, 0.0
            for gi, g in enumerate(gts):
                if gi in matched_gt or g["cid"] == p["cid"]:
                    continue
                iou = compute_iou(p["box"], g["box"])
                if iou >= args.iou and iou > best_iou:
                    best_gi, best_iou = gi, iou
            if best_gi >= 0:
                matched_gt.add(best_gi)
                matched_pred.add(pi)
                g_name = CLASSES[gts[best_gi]["cid"]]
                p_name = CLASSES[p["cid"]]
                cls_counts[g_name]["confusion_as_gt"] += 1
                cls_counts[p_name]["confusion_as_pred"] += 1
                sess_counts[session]["confusion"] += 1
                confusion_mat[(g_name, p_name)] += 1
                hard_buckets[(g_name, "confusion")].append(
                    (p["conf"], ip, gts, preds, f"{g_name}->{p_name} ({p['conf']:.2f})")
                )

        # Unmatched predictions -> FP
        for pi, p in enumerate(preds):
            if pi in matched_pred:
                continue
            p_name = CLASSES[p["cid"]]
            cls_counts[p_name]["FP"] += 1
            sess_counts[session]["FP"] += 1
            hard_buckets[(p_name, "FP")].append((p["conf"], ip, gts, preds, f"FP {p_name} ({p['conf']:.2f})"))

        # Unmatched GT -> FN
        for gi, g in enumerate(gts):
            g_name = CLASSES[g["cid"]]
            cls_counts[g_name]["GT"] += 1
            sess_counts[session]["GT"] += 1
            if gi not in matched_gt:
                cls_counts[g_name]["FN"] += 1
                sess_counts[session]["FN"] += 1
                hard_buckets[(g_name, "FN")].append(
                    (g["area_ratio"], ip, gts, preds, f"FN {g_name} area={g['area_ratio']:.2f}")
                )

        frame_stats.append({
            "image_id": ip.stem,
            "session": session,
            "n_gt": len(gts),
            "n_pred": len(preds),
            "blur_laplacian": round(blur_var, 2),
            "brightness": round(brightness, 2),
            "max_gt_area": round(max((g["area_ratio"] for g in gts), default=0.0), 4),
            "min_gt_area": round(min((g["area_ratio"] for g in gts), default=0.0), 4),
        })

        if idx % 250 == 0 or idx == len(img_paths):
            print(f"  processed {idx}/{len(img_paths)}")

    # Save hard-case previews (worst first, deduplicated per image per bucket)
    saved_total = 0
    for (cname, kind), items in sorted(hard_buckets.items()):
        items.sort(key=lambda x: x[0], reverse=True)
        bucket_dir = out_dir / cname / kind
        bucket_dir.mkdir(parents=True, exist_ok=True)
        seen_imgs = set()
        saved = 0
        for score, ip, gts, preds, note in items:
            if ip.stem in seen_imgs:
                continue
            seen_imgs.add(ip.stem)
            canvas = draw_preview(ip, gts, preds)
            if canvas is not None:
                cv2.imwrite(str(bucket_dir / ip.name), canvas)
                saved += 1
                saved_total += 1
            if saved >= args.max_previews:
                break

    # Build per-class table
    cls_rows = []
    for c in CLASSES:
        cnt = cls_counts[c]
        tp, fp, fn = cnt["TP"], cnt["FP"], cnt["FN"]
        cg, cp = cnt["confusion_as_gt"], cnt["confusion_as_pred"]
        prec = tp / (tp + fp + cp) if (tp + fp + cp) > 0 else 0.0
        rec = tp / (tp + fn + cg) if (tp + fn + cg) > 0 else 0.0
        cls_rows.append({
            "class": c,
            "GT": cnt["GT"],
            "TP": tp,
            "FP": fp,
            "FN": fn,
            "conf_as_gt": cg,
            "conf_as_pred": cp,
            "precision": round(prec, 3),
            "recall": round(rec, 3),
        })
    df_cls = pd.DataFrame(cls_rows)
    df_cls.to_csv(csv_dir / "per_class_errors.csv", index=False)

    sess_rows = []
    for s in sorted(sess_counts):
        cnt = sess_counts[s]
        sess_rows.append({
            "session": s,
            "GT": cnt["GT"],
            "TP": cnt["TP"],
            "FP": cnt["FP"],
            "FN": cnt["FN"],
            "confusion": cnt["confusion"],
        })
    df_sess = pd.DataFrame(sess_rows)
    df_sess.to_csv(csv_dir / "per_session_errors.csv", index=False)

    df_frames = pd.DataFrame(frame_stats)
    df_frames.to_csv(csv_dir / "frame_stats.csv", index=False)

    print("\n=== Per-Class Error Counts ===")
    print(df_cls.to_string(index=False))

    print("\n=== Per-Session Error Counts ===")
    print(df_sess.to_string(index=False))

    if confusion_mat:
        print("\n=== Class Confusions (GT -> Pred) ===")
        for (g_n, p_n), n in confusion_mat.most_common():
            print(f"  {g_n} -> {p_n}: {n}")

    print(f"\nSaved {saved_total} hard-case previews in {out_dir}")
    print(f"Saved CSV tables in {csv_dir}")


if __name__ == "__main__":
    main()
