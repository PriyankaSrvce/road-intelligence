"""Compare baseline vs fine-tuned YOLO model on Bengaluru held-out corridor and RDD2022 test.

Evaluates both models per class (P, R, F1, mAP50, mAP50-95) with GT box counts,
logs metrics to MLflow (SQLite), and saves docs/finetune_comparison.csv.

Run from repo root:
    python src/vision/compare_finetune.py
"""
import argparse
import os
from collections import Counter
from pathlib import Path

os.environ.setdefault("YOLO_CONFIG_DIR", str(Path("runs/.ultralytics").resolve()))

import mlflow
import pandas as pd
import yaml
from ultralytics import YOLO, settings

PROJECT = str(Path("runs/vision").resolve())
CLASSES = ["longitudinal_crack", "transverse_crack", "alligator_crack", "pothole"]


def count_gt(yaml_path: Path, split: str):
    ds = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    base = Path(ds["path"]) if "path" in ds and Path(ds["path"]).exists() else yaml_path.parent
    lbl_dir = base / ds[split].replace("images", "labels", 1)
    names = {int(k): v for k, v in ds["names"].items()}
    counts = Counter()
    frames = 0
    clean = 0
    for lp in sorted(lbl_dir.glob("*.txt")):
        frames += 1
        lines = [ln.strip() for ln in lp.read_text(encoding="utf-8").splitlines() if ln.strip()]
        if not lines:
            clean += 1
        for ln in lines:
            counts[names[int(ln.split()[0])]] += 1
    counts["ALL"] = sum(counts[c] for c in CLASSES)
    return counts, frames, clean


def eval_model(weights: str, yaml_path: Path, split: str, imgsz: int, batch: int,
               device: str, workers: int, label: str):
    model = YOLO(weights)
    m = model.val(
        data=str(yaml_path.resolve()),
        split=split,
        imgsz=imgsz,
        batch=batch,
        device=device,
        workers=workers,
        conf=0.001,
        plots=False,
        project=PROJECT,
        name=label,
        exist_ok=True,
        verbose=False,
    )
    box = m.box
    res = {}
    for k, ci in enumerate(box.ap_class_index):
        cname = m.names[int(ci)]
        p, r, ap50, ap = (float(v) for v in box.class_result(k))
        res[cname] = {
            "precision": p,
            "recall": r,
            "f1": float(box.f1[k]),
            "mAP50": ap50,
            "mAP50_95": ap,
        }
    for cname in CLASSES:
        if cname not in res:
            res[cname] = {"precision": 0.0, "recall": 0.0, "f1": 0.0, "mAP50": 0.0, "mAP50_95": 0.0}
    res["ALL"] = {
        "precision": float(box.mp),
        "recall": float(box.mr),
        "f1": float(box.f1.mean()) if len(box.f1) else 0.0,
        "mAP50": float(box.map50),
        "mAP50_95": float(box.map),
    }
    return res, float(m.speed["inference"])


def main():
    ap = argparse.ArgumentParser(description="Compare baseline vs fine-tuned model.")
    ap.add_argument("--baseline", default="models/yolov8s_rdd_india_baseline.pt")
    ap.add_argument("--finetuned", default="models/yolov8s_blr_rdd_ft.pt")
    ap.add_argument("--blr-data", default="data/bengaluru/yolo_split/dataset.yaml")
    ap.add_argument("--rdd-data", default="data/processed/rdd2022_india/dataset.yaml")
    ap.add_argument("--split", default="test")
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--workers", type=int, default=0)
    ap.add_argument("--mlflow-db", default="mlflow_finetune.db")
    ap.add_argument("--out", default="docs/finetune_comparison.csv")
    args = ap.parse_args()

    try:
        settings.update({"mlflow": False})
    except Exception:
        pass
    mlflow.set_tracking_uri(f"sqlite:///{args.mlflow_db}")
    mlflow.set_experiment("road-intelligence-vision")

    blr_yaml = Path(args.blr_data)
    rdd_yaml = Path(args.rdd_data)

    domains = [
        ("blr_heldout", blr_yaml),
        ("rdd_test", rdd_yaml),
    ]

    rows = []
    with mlflow.start_run(run_name="yolov8s_blr-plus-rdd_seed42_img640_compare"):
        mlflow.log_params({
            "baseline": args.baseline,
            "finetuned": args.finetuned,
            "imgsz": args.imgsz,
            "device": args.device,
            "split": args.split,
        })

        for dname, yp in domains:
            gt_counts, n_frames, n_clean = count_gt(yp, args.split)
            base_res, base_ms = eval_model(
                args.baseline, yp, args.split, args.imgsz, args.batch, args.device, args.workers,
                f"cmp_base_{dname}",
            )
            ft_res, ft_ms = eval_model(
                args.finetuned, yp, args.split, args.imgsz, args.batch, args.device, args.workers,
                f"cmp_ft_{dname}",
            )
            mlflow.log_metrics({
                f"{dname}_base_ms": base_ms,
                f"{dname}_ft_ms": ft_ms,
            })

            print(f"\n=== {dname.upper()} ({n_frames} frames, {n_clean} clean) | {args.device} ===")
            print(f"{'class':<20}{'gt':>6}{'base_m50':>10}{'ft_m50':>10}{'diff':>9}{'base_R':>9}{'ft_R':>9}{'base_P':>9}{'ft_P':>9}")
            for c in CLASSES + ["ALL"]:
                b, f = base_res[c], ft_res[c]
                diff_m50 = f["mAP50"] - b["mAP50"]
                rows.append({
                    "domain": dname,
                    "class": c,
                    "gt_boxes": gt_counts[c],
                    "base_precision": round(b["precision"], 4),
                    "ft_precision": round(f["precision"], 4),
                    "base_recall": round(b["recall"], 4),
                    "ft_recall": round(f["recall"], 4),
                    "base_f1": round(b["f1"], 4),
                    "ft_f1": round(f["f1"], 4),
                    "base_mAP50": round(b["mAP50"], 4),
                    "ft_mAP50": round(f["mAP50"], 4),
                    "diff_mAP50": round(diff_m50, 4),
                    "base_mAP50_95": round(b["mAP50_95"], 4),
                    "ft_mAP50_95": round(f["mAP50_95"], 4),
                    "diff_mAP50_95": round(f["mAP50_95"] - b["mAP50_95"], 4),
                    "base_ms": round(base_ms, 2),
                    "ft_ms": round(ft_ms, 2),
                    "device": args.device,
                })
                mlflow.log_metrics({
                    f"{dname}_{c}_base_mAP50": b["mAP50"],
                    f"{dname}_{c}_ft_mAP50": f["mAP50"],
                    f"{dname}_{c}_diff_mAP50": diff_m50,
                    f"{dname}_{c}_ft_precision": f["precision"],
                    f"{dname}_{c}_ft_recall": f["recall"],
                    f"{dname}_{c}_ft_f1": f["f1"],
                })
                note = " (ind.)" if c == "transverse_crack" else ""
                print(
                    f"{c + note:<20}{gt_counts[c]:>6}"
                    f"{b['mAP50']:>10.3f}{f['mAP50']:>10.3f}{diff_m50:>+9.3f}"
                    f"{b['recall']:>9.3f}{f['recall']:>9.3f}"
                    f"{b['precision']:>9.3f}{f['precision']:>9.3f}"
                )

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(rows).to_csv(out_path, index=False)
    print(f"\nSaved comparison to {out_path}")


if __name__ == "__main__":
    main()
