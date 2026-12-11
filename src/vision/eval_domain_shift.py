"""Evaluate domain shift from RDD2022-India test split to Bengaluru yolo_all.

Evaluates a trained YOLO model on both datasets at one or more image sizes,
computing per-class P, R, F1, mAP50, mAP50-95 (at conf=0.001) and recall at
conf=0.25, alongside ground-truth box counts and the domain-shift drop
(Bengaluru minus RDD). Logs to MLflow experiment road-intelligence-domain-shift
and saves docs/domain_shift_baseline.csv.

Run from repo root:
    python src/vision/eval_domain_shift.py
"""
import argparse
import os
import sys
from collections import Counter
from pathlib import Path

os.environ.setdefault("YOLO_CONFIG_DIR", str(Path("runs/.ultralytics").resolve()))

import mlflow
import pandas as pd
import yaml
from ultralytics import YOLO, settings

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from naming import run_name  # noqa: E402

PROJECT = str(Path("runs/vision").resolve())
CLASSES = ["longitudinal_crack", "transverse_crack", "alligator_crack", "pothole"]


def resolve_dataset_base(ds: dict, yaml_path: Path) -> Path:
    if "path" in ds and Path(ds["path"]).exists():
        return Path(ds["path"])
    return yaml_path.parent


def count_gt_boxes(yaml_path: Path, split: str):
    ds = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    base = resolve_dataset_base(ds, yaml_path)
    rel_img = ds[split]
    lbl_dir = base / rel_img.replace("images", "labels", 1)
    names = {int(k): v for k, v in ds["names"].items()}

    counts = Counter()
    total_frames = 0
    empty_frames = 0
    for lp in sorted(lbl_dir.glob("*.txt")):
        total_frames += 1
        lines = [ln.strip() for ln in lp.read_text(encoding="utf-8").splitlines() if ln.strip()]
        if not lines:
            empty_frames += 1
            continue
        for ln in lines:
            cid = int(ln.split()[0])
            counts[names[cid]] += 1
    counts["ALL"] = sum(counts[c] for c in CLASSES)
    return counts, total_frames, empty_frames


def ensure_ultralytics_yaml(yaml_path: Path) -> Path:
    ds = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    has_train = "train" in ds
    has_valid_path = "path" not in ds or Path(ds["path"]).exists()
    if has_train and has_valid_path:
        return yaml_path
    ds = dict(ds)
    if not has_train:
        ds["train"] = ds.get("val", ds.get("test", "images/all"))
    if not has_valid_path or "path" not in ds:
        ds["path"] = str(yaml_path.parent.resolve()).replace("\\", "/")
    tmp_dir = Path("runs/.tmp_yamls")
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp_path = tmp_dir / f"{yaml_path.parent.name}_{yaml_path.name}"
    tmp_path.write_text(yaml.safe_dump(ds, sort_keys=False), encoding="utf-8")
    return tmp_path


def eval_split(model: YOLO, data_yaml: Path, split: str, imgsz: int, batch: int,
               device: str, workers: int, conf: float, run_label: str):
    resolved_yaml = ensure_ultralytics_yaml(data_yaml)
    m = model.val(
        data=str(resolved_yaml.resolve()),
        split=split,
        imgsz=imgsz,
        batch=batch,
        device=device,
        workers=workers,
        conf=conf,
        plots=False,
        project=PROJECT,
        name=run_label,
        exist_ok=True,
        verbose=False,
    )
    box = m.box
    per_class = {}
    for k, ci in enumerate(box.ap_class_index):
        cname = m.names[int(ci)]
        p, r, ap50, ap = (float(v) for v in box.class_result(k))
        f1 = float(box.f1[k])
        per_class[cname] = {
            "precision": p,
            "recall": r,
            "f1": f1,
            "mAP50": ap50,
            "mAP50_95": ap,
        }
    for cname in CLASSES:
        if cname not in per_class:
            per_class[cname] = {
                "precision": 0.0,
                "recall": 0.0,
                "f1": 0.0,
                "mAP50": 0.0,
                "mAP50_95": 0.0,
            }
    per_class["ALL"] = {
        "precision": float(box.mp),
        "recall": float(box.mr),
        "f1": float(box.f1.mean()) if len(box.f1) else 0.0,
        "mAP50": float(box.map50),
        "mAP50_95": float(box.map),
    }
    return per_class, float(m.speed["inference"])


def evaluate_domain(model: YOLO, data_yaml: Path, split: str, imgsz: int,
                    batch: int, device: str, workers: int, prefix: str):
    gt_counts, total_frames, empty_frames = count_gt_boxes(data_yaml, split)
    res_map, inf_ms = eval_split(
        model, data_yaml, split, imgsz, batch, device, workers, 0.001,
        f"{prefix}_img{imgsz}_conf0001",
    )
    res_025, _ = eval_split(
        model, data_yaml, split, imgsz, batch, device, workers, 0.25,
        f"{prefix}_img{imgsz}_conf025",
    )
    for cname in CLASSES + ["ALL"]:
        res_map[cname]["recall_conf025"] = res_025[cname]["recall"]
        res_map[cname]["gt_boxes"] = gt_counts[cname]
    return res_map, inf_ms, total_frames, empty_frames


def print_caveats():
    print("\n--- Evaluation Caveats ---")
    print("1. IoU >= 0.50 for mAP50; single run per model (differences < ~0.03 mAP50 are within noise).")
    print("2. Transverse crack (D10: 7 RDD test boxes, 55 Bengaluru boxes) numbers are indicative only.")
    print("3. RDD2022 test split is the Kaggle re-uploader's split, not the official challenge test set.")
    print("4. Bengaluru clean-frame issue: only ~8% of frames are clean (vs 58% in RDD2022 India) and")
    print("   intermediate frames are missing, so precision is not directly comparable with RDD2022.")
    print("5. 54 Bengaluru frames with unmapped codes (Block crack, D01, D11, Repair) are excluded.")


def main():
    ap = argparse.ArgumentParser(description="Evaluate domain shift: RDD2022-India vs Bengaluru.")
    ap.add_argument("--weights", default="models/yolov8s_rdd_india_baseline.pt")
    ap.add_argument("--model-tag", default="yolov8s")
    ap.add_argument("--rdd-data", default="data/processed/rdd2022_india/dataset.yaml")
    ap.add_argument("--rdd-split", default="test")
    ap.add_argument("--blr-data", default="data/bengaluru/yolo_all/dataset.yaml")
    ap.add_argument("--blr-split", default="test")
    ap.add_argument("--imgsz", type=int, nargs="+", default=[640])
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--tag", default="domain-shift")
    ap.add_argument("--mlflow-db", default="mlflow.db")
    ap.add_argument("--out", default="docs/domain_shift_baseline.csv")
    args = ap.parse_args()

    try:
        settings.update({"mlflow": False})
    except Exception:
        pass
    mlflow.set_tracking_uri(f"sqlite:///{args.mlflow_db}")
    mlflow.set_experiment("road-intelligence-domain-shift")

    model = YOLO(args.weights)
    rdd_yaml = Path(args.rdd_data)
    blr_yaml = Path(args.blr_data)
    all_rows = []

    for sz in args.imgsz:
        rname = run_name(args.model_tag, "rdd-vs-blr", args.seed, sz, args.tag)
        with mlflow.start_run(run_name=rname):
            mlflow.log_params({
                "weights": args.weights,
                "model_tag": args.model_tag,
                "rdd_data": args.rdd_data,
                "rdd_split": args.rdd_split,
                "blr_data": args.blr_data,
                "blr_split": args.blr_split,
                "imgsz": sz,
                "batch": args.batch,
                "device": args.device,
                "seed": args.seed,
            })
            mlflow.set_tags({
                "task": "domain-shift",
                "tag": args.tag,
                "hardware": args.device,
                "clean_frame_caveat": "Bengaluru ~8% clean vs RDD 58%; precision not comparable",
            })

            rdd_res, rdd_ms, rdd_n, rdd_clean = evaluate_domain(
                model, rdd_yaml, args.rdd_split, sz, args.batch, args.device, args.workers, "rdd"
            )
            blr_res, blr_ms, blr_n, blr_clean = evaluate_domain(
                model, blr_yaml, args.blr_split, sz, args.batch, args.device, args.workers, "blr"
            )

            mlflow.log_metrics({
                "rdd_inference_ms": rdd_ms,
                "blr_inference_ms": blr_ms,
                "rdd_frames": rdd_n,
                "rdd_clean_frames": rdd_clean,
                "blr_frames": blr_n,
                "blr_clean_frames": blr_clean,
            })

            print(f"\n=== Domain Shift @ imgsz={sz} | device={args.device} ===")
            print(f"RDD ({args.rdd_split}): {rdd_n} frames ({rdd_clean} clean), {rdd_ms:.1f} ms/img")
            print(f"BLR ({args.blr_split}): {blr_n} frames ({blr_clean} clean), {blr_ms:.1f} ms/img")
            header = (
                f"{'class':<20}{'rdd_gt':>7}{'blr_gt':>7}"
                f"{'rdd_m50':>9}{'blr_m50':>9}{'drop_m50':>10}"
                f"{'rdd_R25':>9}{'blr_R25':>9}{'drop_R25':>10}"
            )
            print(header)

            for c in CLASSES + ["ALL"]:
                r_m, b_m = rdd_res[c], blr_res[c]
                row = {
                    "imgsz": sz,
                    "class": c,
                    "rdd_gt_boxes": r_m["gt_boxes"],
                    "blr_gt_boxes": b_m["gt_boxes"],
                    "rdd_precision": round(r_m["precision"], 4),
                    "rdd_recall": round(r_m["recall"], 4),
                    "rdd_f1": round(r_m["f1"], 4),
                    "rdd_mAP50": round(r_m["mAP50"], 4),
                    "rdd_mAP50_95": round(r_m["mAP50_95"], 4),
                    "rdd_recall_conf025": round(r_m["recall_conf025"], 4),
                    "blr_precision": round(b_m["precision"], 4),
                    "blr_recall": round(b_m["recall"], 4),
                    "blr_f1": round(b_m["f1"], 4),
                    "blr_mAP50": round(b_m["mAP50"], 4),
                    "blr_mAP50_95": round(b_m["mAP50_95"], 4),
                    "blr_recall_conf025": round(b_m["recall_conf025"], 4),
                    "drop_precision": round(b_m["precision"] - r_m["precision"], 4),
                    "drop_recall": round(b_m["recall"] - r_m["recall"], 4),
                    "drop_f1": round(b_m["f1"] - r_m["f1"], 4),
                    "drop_mAP50": round(b_m["mAP50"] - r_m["mAP50"], 4),
                    "drop_mAP50_95": round(b_m["mAP50_95"] - r_m["mAP50_95"], 4),
                    "drop_recall_conf025": round(b_m["recall_conf025"] - r_m["recall_conf025"], 4),
                    "rdd_inference_ms": round(rdd_ms, 2),
                    "blr_inference_ms": round(blr_ms, 2),
                    "device": args.device,
                }
                all_rows.append(row)

                mlflow.log_metrics({
                    f"rdd_{c}_mAP50": r_m["mAP50"],
                    f"blr_{c}_mAP50": b_m["mAP50"],
                    f"drop_{c}_mAP50": b_m["mAP50"] - r_m["mAP50"],
                    f"rdd_{c}_mAP50_95": r_m["mAP50_95"],
                    f"blr_{c}_mAP50_95": b_m["mAP50_95"],
                    f"drop_{c}_mAP50_95": b_m["mAP50_95"] - r_m["mAP50_95"],
                    f"rdd_{c}_precision": r_m["precision"],
                    f"blr_{c}_precision": b_m["precision"],
                    f"rdd_{c}_recall": r_m["recall"],
                    f"blr_{c}_recall": b_m["recall"],
                    f"rdd_{c}_f1": r_m["f1"],
                    f"blr_{c}_f1": b_m["f1"],
                    f"rdd_{c}_recall_conf025": r_m["recall_conf025"],
                    f"blr_{c}_recall_conf025": b_m["recall_conf025"],
                    f"drop_{c}_recall_conf025": b_m["recall_conf025"] - r_m["recall_conf025"],
                })

                note = " (indicative)" if c == "transverse_crack" else ""
                print(
                    f"{c + note:<20}{r_m['gt_boxes']:>7}{b_m['gt_boxes']:>7}"
                    f"{r_m['mAP50']:>9.3f}{b_m['mAP50']:>9.3f}{b_m['mAP50'] - r_m['mAP50']:>+10.3f}"
                    f"{r_m['recall_conf025']:>9.3f}{b_m['recall_conf025']:>9.3f}"
                    f"{b_m['recall_conf025'] - r_m['recall_conf025']:>+10.3f}"
                )

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(all_rows).to_csv(out_path, index=False)
    print(f"\nSaved domain-shift table to {out_path}")
    print_caveats()


if __name__ == "__main__":
    main()
