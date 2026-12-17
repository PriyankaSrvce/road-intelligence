# Model v2 Experiment (Oversampled + `freeze=0` + `imgsz=736`, 50 Epochs)

Safe experiment on branch `feature/model-v2`. Keeps `models/yolov8s_blr_rdd_ft.pt` (v1) untouched on `main` until `v2` proves better on `yolo_split/test` without hurting `rdd2022_india/test`.

## Kaggle Notebook Cells (GPU T4 x2, Internet ON, Save Version -> Save and Run All)

Attach your private datasets:
- `jshhehenene/road-intelligence-code` (updated with `kaggle_code/code.zip`)
- `jshhehenene/rdd2022-india-yolo`
- your private `bengaluru-yolo-all` dataset
- your weights (containing `yolov8s_rdd_india_baseline.pt` and `yolov8s_blr_rdd_ft.pt`)

### Cell 1 — Install exact versions
```python
!pip install -q ultralytics==8.4.190 mlflow
```

### Cell 2 — Copy data & code, then build `yolo_split` and `rdd2022_oversampled`
```python
!mkdir -p /kaggle/working/data/processed/rdd2022_india /kaggle/working/data/bengaluru/yolo_all /kaggle/working/models
!cp -r /kaggle/input/road-intelligence-code/* /kaggle/working/
!cp -r /kaggle/input/rdd2022-india-yolo/* /kaggle/working/data/processed/rdd2022_india/
!cp -r /kaggle/input/bengaluru-yolo-all/* /kaggle/working/data/bengaluru/yolo_all/
# Adjust weights path if needed:
# !cp /kaggle/input/<weights-dataset>/*.pt /kaggle/working/models/
%cd /kaggle/working

!python src/vision/split_bengaluru.py --build --force
!python src/vision/prepare_weak_classes.py --mode build-oversampled --d10-mult 5 --d00-mult 2
```

### Cell 3 — Train `v2` and compare `v2` vs `v1` (`yolov8s_blr_rdd_ft.pt`)
```python
!python src/vision/train.py \
  --model models/yolov8s_rdd_india_baseline.pt \
  --data data/processed/rdd2022_oversampled/dataset.yaml \
  --dataset-tag blr-plus-rdd-oversampled \
  --epochs 50 \
  --imgsz 736 \
  --batch 16 \
  --seed 42 \
  --device 0 \
  --lr0 0.001 \
  --freeze 0 \
  --mlflow-db mlflow_v2.db \
  --tag v2

!cp runs/vision/yolov8s_rdd_india_baseline_blr-plus-rdd-oversampled_seed42_img736_v2/weights/best.pt models/yolov8s_blr_rdd_v2.pt

!python src/vision/compare_finetune.py \
  --baseline models/yolov8s_blr_rdd_ft.pt \
  --finetuned models/yolov8s_blr_rdd_v2.pt \
  --imgsz 736 \
  --device 0 \
  --mlflow-db mlflow_v2.db \
  --out docs/v2_comparison.csv
```

### Cell 4 — Zip outputs for download
```python
!zip -r model_v2_results.zip docs/v2_comparison.csv mlflow_v2.db models/yolov8s_blr_rdd_v2.pt
```
