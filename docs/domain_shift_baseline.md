# Domain-Shift Evaluation: RDD2022-India vs Bengaluru (`yolo_all`)

## 1. How to Re-run
Smoke test on tiny subsets (CPU):
```powershell
.\.venv\Scripts\python.exe src/vision/eval_domain_shift.py `
  --rdd-data data/processed/rdd2022_tiny/dataset.yaml `
  --blr-data data/bengaluru/yolo_tiny/dataset.yaml `
  --imgsz 640 --mlflow-db mlflow_smoketest.db `
  --out data/bengaluru/reports/domain_shift_smoke.csv --tag smoke
```

Full `imgsz=640` evaluation on CPU (logs to `sqlite:///mlflow.db`, experiment `road-intelligence-domain-shift`):
```powershell
.\.venv\Scripts\python.exe src/vision/eval_domain_shift.py --imgsz 640 --batch 16 --workers 0 --device cpu --out docs/domain_shift_baseline.csv
```

Larger image sizes (`1280`, `1920`) on Kaggle GPU (only after approving a private dataset upload):
```bash
python src/vision/eval_domain_shift.py --imgsz 640 1280 1920 --batch 16 --device 0 --mlflow-db mlflow_domain_shift.db --out docs/domain_shift_kaggle.csv
```

## 2. Results (`imgsz=640`, CPU, `yolov8s_rdd_india_baseline.pt`)
- **RDD2022-India (`test`):** 1,166 frames (711 clean), 967 GT boxes, 1228.7 ms/img on CPU (AMD Ryzen 5).
- **Bengaluru (`yolo_all`):** 1,590 frames (130 clean), 1,843 GT boxes, 272.0 ms/img on CPU (AMD Ryzen 5).
- Full per-class table (P, R, F1, mAP50, mAP50-95 at `conf=0.001`, plus `recall_conf025`): [domain_shift_baseline.csv](domain_shift_baseline.csv).

Summary (`mAP50` and `R@0.25`, `drop = Bengaluru - RDD`):
- `longitudinal_crack` (229 RDD / 150 BLR): mAP50 `0.280 -> 0.004` (`-0.276`), R@0.25 `0.258 -> 0.013` (`-0.245`)
- `transverse_crack` *(indicative only)* (7 RDD / 55 BLR): mAP50 `0.002 -> 0.004` (`+0.002`), R@0.25 `0.000 -> 0.000`
- `alligator_crack` (286 RDD / 379 BLR): mAP50 `0.633 -> 0.003` (`-0.630`), R@0.25 `0.612 -> 0.016` (`-0.596`)
- `pothole` (445 RDD / 1,259 BLR): mAP50 `0.422 -> 0.011` (`-0.411`), R@0.25 `0.420 -> 0.021` (`-0.399`)
- `ALL` (967 RDD / 1,843 BLR): mAP50 `0.334 -> 0.006` (`-0.329`), R@0.25 `0.323 -> 0.013` (`-0.310`)

## 3. Interpretation & Caveats
- The RDD2022-trained YOLOv8s baseline suffers a near-complete zero-shot collapse on Bengaluru at `imgsz=640` (`mAP50` drops from `0.334` to `0.006`; `R@0.25` drops from `0.323` to `0.013`).
- Possible causes to inspect in Task 3 (error analysis): portrait aspect ratio (`2160x3840` vs square `720x720`), large GT box sizes (median 9% of image area, 104 boxes > 40%), camera viewpoint/lighting differences, and annotation style.
- **Caveats:**
  1. IoU >= 0.50; single run per model (differences under ~0.03 mAP50 are within noise).
  2. `transverse_crack` (`D10`: 7 RDD test boxes, 55 Bengaluru boxes) is indicative only.
  3. RDD2022 test split is the Kaggle re-uploader's split, not the official challenge test set.
  4. Bengaluru clean-frame issue: only ~8% of frames are clean (vs 58% in RDD2022 India) and intermediate frames are missing, so precision is not directly comparable with RDD2022.
  5. 54 Bengaluru frames containing unmapped codes (`Block crack`, `D01`, `D11`, `Repair`) are excluded from `yolo_all`.
