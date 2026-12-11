# Fine-Tuning YOLOv8s on Bengaluru + RDD2022 (Task 5 / A9 part 2)

## 1. Local Smoke Test
```powershell
.\.venv\Scripts\python.exe src/vision/train.py `
  --model models/yolov8s_rdd_india_baseline.pt `
  --data data/processed/rdd2022_tiny/dataset.yaml data/processed/rdd2022_tiny/dataset.yaml `
  --dataset-tag smoke-mix --epochs 1 --imgsz 320 --batch 8 --workers 0 `
  --lr0 0.001 --freeze 10 --mlflow-db mlflow_smoketest.db --tag smoke
```

## 2. Kaggle GPU Fine-Tuning (Requires Private Dataset Upload Approval)
Upload `kaggle_upload/bengaluru_yolo_split.zip` as a **PRIVATE** Kaggle dataset (e.g., `bengaluru-yolo-split`), and update `jshhehenene/road-intelligence-code` with `kaggle_code/code.zip`.

Run in a Kaggle Notebook (`GPU T4 x2`, `Internet: ON`, `Save Version -> Save and Run All`):

```bash
# Seed 42 (and optionally seed 123 if GPU quota allows)
python src/vision/train.py \
  --model models/yolov8s_rdd_india_baseline.pt \
  --data data/bengaluru/yolo_split/dataset.yaml data/processed/rdd2022_india/dataset.yaml \
  --dataset-tag blr-plus-rdd \
  --epochs 30 \
  --imgsz 640 \
  --batch 16 \
  --seed 42 \
  --device 0 \
  --lr0 0.001 \
  --freeze 10 \
  --mlflow-db mlflow_finetune.db \
  --tag ft
```

This logs per-class metrics (`P`, `R`, `F1`, `mAP50`, `mAP50-95`) for both `yolo_split` (`val` and `test` = held-out corridor) and `rdd2022_india` (`val` and `test` = forgetting check) into `mlflow_finetune.db`.
