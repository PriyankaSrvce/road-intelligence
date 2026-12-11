"""Tune confidence threshold on validation data using F1-confidence curves.

Never tunes on the test set. Evaluates the frozen weights on --data --split val
at conf=0.001, extracts the Ultralytics F1-Confidence curve per class and overall,
reports the optimal confidence thresholds, and saves docs/threshold_tuning.csv.

Run from repo root:
    python src/vision/tune_threshold.py
"""
import argparse
import os
from pathlib import Path

os.environ.setdefault("YOLO_CONFIG_DIR", str(Path("runs/.ultralytics").resolve()))

import numpy as np
import pandas as pd
import yaml
from ultralytics import YOLO

PROJECT = str(Path("runs/vision").resolve())


def resolve_yaml(yaml_path: Path) -> Path:
    ds = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    if "path" in ds and Path(ds["path"]).exists():
        return yaml_path
    ds = dict(ds)
    ds["path"] = str(yaml_path.parent.resolve()).replace("\\", "/")
    tmp_dir = Path("runs/.tmp_yamls")
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp_path = tmp_dir / f"tune_{yaml_path.parent.name}.yaml"
    tmp_path.write_text(yaml.safe_dump(ds, sort_keys=False), encoding="utf-8")
    return tmp_path


def main():
    ap = argparse.ArgumentParser(description="Tune confidence threshold on validation split.")
    ap.add_argument("--weights", default="models/yolov8s_blr_rdd_ft.pt")
    ap.add_argument("--data", default="data/bengaluru/yolo_split/dataset.yaml")
    ap.add_argument("--split", default="val")
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--workers", type=int, default=0)
    ap.add_argument("--out", default="docs/threshold_tuning.csv")
    args = ap.parse_args()

    model = YOLO(args.weights)
    yp = resolve_yaml(Path(args.data))
    m = model.val(
        data=str(yp.resolve()),
        split=args.split,
        imgsz=args.imgsz,
        batch=args.batch,
        device=args.device,
        workers=args.workers,
        conf=0.001,
        plots=False,
        project=PROJECT,
        name="tune_threshold_val",
        exist_ok=True,
        verbose=False,
    )

    # curves_results[1] is F1-Confidence: (x_conf_1d, y_f1_per_class_2d, xlabel, ylabel)
    x_conf, y_f1, _, _ = m.box.curves_results[1]
    x_conf = np.asarray(x_conf, dtype=float)
    y_f1 = np.asarray(y_f1, dtype=float)

    rows = []
    for k, ci in enumerate(m.box.ap_class_index):
        cname = m.names[int(ci)]
        curve = y_f1[k]
        best_idx = int(np.argmax(curve))
        rows.append({
            "class": cname,
            "best_conf": round(float(x_conf[best_idx]), 3),
            "best_f1": round(float(curve[best_idx]), 4),
            "f1_at_025": round(float(curve[int(np.argmin(np.abs(x_conf - 0.25)))]), 4),
        })

    mean_f1 = y_f1.mean(axis=0)
    best_all = int(np.argmax(mean_f1))
    idx_025 = int(np.argmin(np.abs(x_conf - 0.25)))
    rows.append({
        "class": "ALL_MEAN",
        "best_conf": round(float(x_conf[best_all]), 3),
        "best_f1": round(float(mean_f1[best_all]), 4),
        "f1_at_025": round(float(mean_f1[idx_025]), 4),
    })

    df = pd.DataFrame(rows)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(out_path, index=False)

    print(f"\n=== Threshold Tuning on {args.data} ({args.split}) ===")
    print(df.to_string(index=False))
    print(f"\nSaved to {out_path}")


if __name__ == "__main__":
    main()
