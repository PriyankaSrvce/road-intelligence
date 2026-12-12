"""Prepare Task 6 (weak classes) checks and oversampled training manifests.

1) check-countries: draws sample frames per raw class ID (0..4) for Japan and
   Czech from data/raw/rdd2022_kaggle.zip into
   data/processed/rdd2022_countries_check/<Country>/raw_<id>/
   so raw class IDs can be verified by eye before mapping.

2) build-oversampled: builds a train_list.txt (no image duplication) that
   oversamples frames containing transverse_crack (class 1) and
   longitudinal_crack (class 0) from rdd2022_india + yolo_split.

Run from repo root:
    python src/vision/prepare_weak_classes.py --mode check-countries
    python src/vision/prepare_weak_classes.py --mode build-oversampled
"""
import argparse
import random
import zipfile
from collections import defaultdict
from pathlib import Path

import cv2
import numpy as np
import yaml

COLORS = {
    0: (255, 100, 0),
    1: (0, 200, 0),
    2: (0, 200, 255),
    3: (200, 0, 200),
    4: (0, 0, 255),
}


def check_countries(zip_path: Path, countries, out_dir: Path, per_id: int, seed: int):
    rng = random.Random(seed)
    with zipfile.ZipFile(zip_path) as zf:
        lbl_names = [
            n for n in zf.namelist()
            if n.startswith("RDD_SPLIT/train/labels/") and n.endswith(".txt")
        ]
        for country in countries:
            prefix = f"RDD_SPLIT/train/labels/{country}_"
            by_id = defaultdict(list)
            for ln_name in lbl_names:
                if not ln_name.startswith(prefix):
                    continue
                txt = zf.read(ln_name).decode("utf-8", errors="ignore")
                ids_here = {int(float(ln.split()[0])) for ln in txt.splitlines() if len(ln.split()) == 5}
                for raw_id in ids_here:
                    by_id[raw_id].append((ln_name, txt))

            print(f"\nCountry: {country}")
            for raw_id in sorted(by_id):
                items = list(by_id[raw_id])
                rng.shuffle(items)
                dest = out_dir / country / f"raw_{raw_id}"
                dest.mkdir(parents=True, exist_ok=True)
                saved = 0
                for ln_name, txt in items[:per_id]:
                    stem = Path(ln_name).stem
                    img_entry = f"RDD_SPLIT/train/images/{stem}.jpg"
                    if img_entry not in zf.namelist():
                        continue
                    buf = np.frombuffer(zf.read(img_entry), dtype=np.uint8)
                    img = cv2.imdecode(buf, cv2.IMREAD_COLOR)
                    if img is None:
                        continue
                    h, w = img.shape[:2]
                    for line in txt.splitlines():
                        parts = line.split()
                        if len(parts) != 5:
                            continue
                        cid = int(float(parts[0]))
                        cx, cy, bw, bh = (float(x) for x in parts[1:])
                        x1 = int((cx - bw / 2.0) * w)
                        y1 = int((cy - bh / 2.0) * h)
                        x2 = int((cx + bw / 2.0) * w)
                        y2 = int((cy + bh / 2.0) * h)
                        col = COLORS.get(cid, (255, 255, 255))
                        cv2.rectangle(img, (x1, y1), (x2, y2), col, 2)
                        cv2.putText(img, f"raw:{cid}", (x1, max(20, y1 - 6)),
                                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, col, 2)
                    cv2.imwrite(str(dest / f"{stem}.jpg"), img)
                    saved += 1
                print(f"  raw_id {raw_id}: {len(items):4d} frames -> saved {saved} previews in {dest}")


def build_oversampled(rdd_dir: Path, blr_dir: Path, out_dir: Path, d10_mult: int, d00_mult: int):
    out_dir.mkdir(parents=True, exist_ok=True)
    lines = []
    counts = defaultdict(int)

    for tag, ds_dir in [("rdd", rdd_dir), ("blr", blr_dir)]:
        lbl_dir = ds_dir / "labels" / "train"
        img_dir = ds_dir / "images" / "train"
        for lp in sorted(lbl_dir.glob("*.txt")):
            ip = img_dir / f"{lp.stem}.jpg"
            if not ip.exists():
                continue
            cids = {int(float(ln.split()[0])) for ln in lp.read_text(encoding="utf-8").splitlines() if ln.strip()}
            mult = 1
            if 1 in cids:
                mult = max(mult, d10_mult)
                counts[f"{tag}_d10_frames"] += 1
            elif 0 in cids:
                mult = max(mult, d00_mult)
                counts[f"{tag}_d00_frames"] += 1
            else:
                counts[f"{tag}_other_frames"] += 1
            abs_img = str(ip.resolve()).replace("\\", "/")
            for _ in range(mult):
                lines.append(abs_img)

    train_txt = out_dir / "train_oversampled.txt"
    train_txt.write_text("\n".join(lines) + "\n", encoding="utf-8")

    names = yaml.safe_load((rdd_dir / "dataset.yaml").read_text(encoding="utf-8"))["names"]
    ds_yaml = {
        "train": str(train_txt.resolve()).replace("\\", "/"),
        "val": str((blr_dir / "images" / "val").resolve()).replace("\\", "/"),
        "test": str((blr_dir / "images" / "test").resolve()).replace("\\", "/"),
        "names": names,
    }
    (out_dir / "dataset.yaml").write_text(yaml.safe_dump(ds_yaml, sort_keys=False), encoding="utf-8")

    print(f"Wrote {len(lines)} training entries to {train_txt}")
    for k in sorted(counts):
        print(f"  {k}: {counts[k]}")


def main():
    ap = argparse.ArgumentParser(description="Prepare weak-class checks and oversampled manifests.")
    ap.add_argument("--mode", choices=["check-countries", "build-oversampled"], required=True)
    ap.add_argument("--zip", default="data/raw/rdd2022_kaggle.zip")
    ap.add_argument("--countries", nargs="+", default=["Japan", "Czech"])
    ap.add_argument("--check-out", default="data/processed/rdd2022_countries_check")
    ap.add_argument("--per-id", type=int, default=5)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--rdd-dir", default="data/processed/rdd2022_india")
    ap.add_argument("--blr-dir", default="data/bengaluru/yolo_split")
    ap.add_argument("--oversample-out", default="data/processed/rdd2022_oversampled")
    ap.add_argument("--d10-mult", type=int, default=5)
    ap.add_argument("--d00-mult", type=int, default=2)
    args = ap.parse_args()

    if args.mode == "check-countries":
        check_countries(Path(args.zip), args.countries, Path(args.check_out), args.per_id, args.seed)
    else:
        build_oversampled(
            Path(args.rdd_dir), Path(args.blr_dir), Path(args.oversample_out),
            args.d10_mult, args.d00_mult,
        )


if __name__ == "__main__":
    main()
