"""Train or fine-tune a YOLO detector and log everything to MLflow (SQLite backend).

Supports single or multiple training data YAMLs (e.g. mixing Bengaluru + RDD2022),
plus --lr0, --freeze, and --mlflow-db for fine-tuning experiments.

Run from the repo root, e.g.:
    python src/vision/train.py --model yolov8s.pt --epochs 50 --device 0
    python src/vision/train.py --model models/yolov8s_rdd_india_baseline.pt ^
        --data data/bengaluru/yolo_split/dataset.yaml data/processed/rdd2022_india/dataset.yaml ^
        --dataset-tag blr-plus-rdd --epochs 30 --imgsz 640 --lr0 0.001 --freeze 10 --device 0
"""
import argparse
import os
import sys
import time
from pathlib import Path

os.environ.setdefault("YOLO_CONFIG_DIR", str(Path("runs/.ultralytics").resolve()))

import mlflow
import pandas as pd
import yaml
from ultralytics import YOLO, settings

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from naming import run_name  # noqa: E402

PROJECT = str(Path("runs/vision").resolve())


def resolve_base(ds: dict, yaml_path: Path) -> Path:
    if "path" in ds and Path(ds["path"]).exists():
        return Path(ds["path"])
    return yaml_path.parent


def resolve_single_yaml(yaml_path: Path) -> Path:
    ds = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    has_train = "train" in ds
    has_valid_path = "path" not in ds or Path(ds["path"]).exists()
    if has_train and has_valid_path:
        return yaml_path
    ds = dict(ds)
    if not has_train:
        ds["train"] = ds.get("val", ds.get("test", "images/all"))
    ds["path"] = str(resolve_base(ds, yaml_path).resolve()).replace("\\", "/")
    tmp_dir = Path("runs/.tmp_yamls")
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp_path = tmp_dir / f"{yaml_path.parent.name}_{yaml_path.name}"
    tmp_path.write_text(yaml.safe_dump(ds, sort_keys=False), encoding="utf-8")
    return tmp_path


def build_train_yaml(yaml_paths: list[Path]) -> Path:
    if len(yaml_paths) == 1:
        return resolve_single_yaml(yaml_paths[0])

    train_dirs = []
    primary_val = None
    primary_names = None
    for idx, yp in enumerate(yaml_paths):
        ds = yaml.safe_load(yp.read_text(encoding="utf-8"))
        base = resolve_base(ds, yp)
        train_entry = ds.get("train", ds.get("val", "images/train"))
        if isinstance(train_entry, list):
            for entry in train_entry:
                train_dirs.append(str((base / entry).resolve()).replace("\\", "/"))
        else:
            train_dirs.append(str((base / train_entry).resolve()).replace("\\", "/"))
        if idx == 0:
            val_entry = ds.get("val", "images/val")
            primary_val = str((base / val_entry).resolve()).replace("\\", "/")
            primary_names = ds["names"]

    tmp_dir = Path("runs/.tmp_yamls")
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tag = "_".join(yp.parent.name for yp in yaml_paths)
    combined_path = tmp_dir / f"combined_{tag}.yaml"
    combined = {
        "train": train_dirs,
        "val": primary_val,
        "names": primary_names,
    }
    combined_path.write_text(yaml.safe_dump(combined, sort_keys=False), encoding="utf-8")
    return combined_path


def log_eval(model, split, data, args, name, metric_prefix=None):
    prefix = metric_prefix or split
    m = model.val(
        data=data,
        split=split,
        imgsz=args.imgsz,
        batch=args.batch,
        device=args.device,
        workers=args.workers,
        plots=False,
        project=PROJECT,
        name=f"{name}_{prefix}",
        exist_ok=True,
        verbose=False,
    )
    box = m.box
    metrics = {
        f"{prefix}_precision": float(box.mp),
        f"{prefix}_recall": float(box.mr),
        f"{prefix}_f1": float(box.f1.mean()) if len(box.f1) else 0.0,
        f"{prefix}_mAP50": float(box.map50),
        f"{prefix}_mAP50_95": float(box.map),
        f"{prefix}_inference_ms": float(m.speed["inference"]),
    }
    print(f"\n=== {prefix.upper()} (inference {m.speed['inference']:.1f} ms/img) ===")
    print(f"{'class':<20}{'P':>8}{'R':>8}{'F1':>8}{'mAP50':>8}{'mAP50-95':>10}")
    seen = set()
    for k, ci in enumerate(box.ap_class_index):
        ci = int(ci)
        seen.add(ci)
        cname = m.names[ci]
        p, r, ap50, ap = (float(v) for v in box.class_result(k))
        f1 = float(box.f1[k])
        metrics.update({
            f"{prefix}_{cname}_precision": p,
            f"{prefix}_{cname}_recall": r,
            f"{prefix}_{cname}_f1": f1,
            f"{prefix}_{cname}_mAP50": ap50,
            f"{prefix}_{cname}_mAP50_95": ap,
        })
        print(f"{cname:<20}{p:>8.3f}{r:>8.3f}{f1:>8.3f}{ap50:>8.3f}{ap:>10.3f}")
    for ci, cname in m.names.items():
        if ci not in seen:
            print(f"{cname:<20} no instances in this split")
    print(
        f"{'ALL':<20}{box.mp:>8.3f}{box.mr:>8.3f}{metrics[f'{prefix}_f1']:>8.3f}"
        f"{box.map50:>8.3f}{box.map:>10.3f}"
    )
    mlflow.log_metrics(metrics)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="yolov8s.pt")
    ap.add_argument(
        "--data",
        nargs="+",
        default=["data/processed/rdd2022_india/dataset.yaml"],
        help="One or more dataset.yaml paths; multiple paths are mixed for training.",
    )
    ap.add_argument("--dataset-tag", default="rdd-india")
    ap.add_argument("--epochs", type=int, default=50)
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--lr0", type=float, default=None, help="Initial learning rate override.")
    ap.add_argument("--freeze", type=int, default=None, help="Number of leading layers to freeze.")
    ap.add_argument("--mlflow-db", default="mlflow.db", help="SQLite MLflow database file.")
    ap.add_argument("--tag", default="")
    ap.add_argument("--plots", action="store_true")
    args = ap.parse_args()

    try:
        settings.update({"mlflow": False})  # we log to MLflow ourselves
    except Exception:
        pass
    mlflow.set_tracking_uri(f"sqlite:///{args.mlflow_db}")
    mlflow.set_experiment("road-intelligence-vision")

    yaml_paths = [Path(p) for p in args.data]
    train_data = str(build_train_yaml(yaml_paths).resolve())
    name = run_name(Path(args.model).stem, args.dataset_tag, args.seed, args.imgsz, args.tag)

    with mlflow.start_run(run_name=name):
        params = {
            "model": args.model,
            "dataset": args.dataset_tag,
            "data_yamls": ",".join(args.data),
            "epochs": args.epochs,
            "imgsz": args.imgsz,
            "batch": args.batch,
            "seed": args.seed,
            "device": args.device,
        }
        if args.lr0 is not None:
            params["lr0"] = args.lr0
        if args.freeze is not None:
            params["freeze"] = args.freeze
        mlflow.log_params(params)

        model = YOLO(args.model)
        train_kwargs = {
            "data": train_data,
            "epochs": args.epochs,
            "imgsz": args.imgsz,
            "batch": args.batch,
            "seed": args.seed,
            "device": args.device,
            "workers": args.workers,
            "project": PROJECT,
            "name": name,
            "exist_ok": True,
            "plots": args.plots,
        }
        if args.lr0 is not None:
            train_kwargs["lr0"] = args.lr0
        if args.freeze is not None:
            train_kwargs["freeze"] = args.freeze

        t0 = time.time()
        model.train(**train_kwargs)
        mlflow.log_metric("train_minutes", (time.time() - t0) / 60)

        save_dir = Path(model.trainer.save_dir)
        results_csv = save_dir / "results.csv"
        if results_csv.exists():
            res = pd.read_csv(results_csv)
            res.columns = [c.strip() for c in res.columns]
            for _, row in res.iterrows():
                step = int(row["epoch"])
                mlflow.log_metrics(
                    {
                        k.replace("(B)", "").replace("/", "_"): float(v)
                        for k, v in row.items()
                        if k != "epoch" and pd.notna(v)
                    },
                    step=step,
                )
            mlflow.log_artifact(str(results_csv))

        best = save_dir / "weights" / "best.pt"
        if not best.exists():
            best = save_dir / "weights" / "last.pt"
        mlflow.log_artifact(str(best))

        final = YOLO(str(best))
        if len(yaml_paths) == 1:
            resolved = str(resolve_single_yaml(yaml_paths[0]).resolve())
            for split in ("val", "test"):
                log_eval(final, split, resolved, args, name)
        else:
            for yp in yaml_paths:
                ds_label = yp.parent.name
                resolved = str(resolve_single_yaml(yp).resolve())
                for split in ("val", "test"):
                    log_eval(final, split, resolved, args, name, metric_prefix=f"{ds_label}_{split}")

        print(f"\nRun name : {name}")
        print(f"Weights  : {best}")


if __name__ == "__main__":
    main()
