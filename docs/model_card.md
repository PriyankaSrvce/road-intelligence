# Model Card: Team 11 Road Damage Detector (`blr-plus-rdd_seed42_img640_ft`)

## 1. Model Overview
- **Model:** YOLOv8s (`ultralytics==8.4.190`), fine-tuned from `models/yolov8s_rdd_india_baseline.pt`.
- **Frozen Weights:** `models/yolov8s_blr_rdd_ft.pt` (DVC-tracked via `models/yolov8s_blr_rdd_ft.pt.dvc`).
- **MLflow Run / Model Version:** `blr-plus-rdd_seed42_img640_ft` (registered as `road-damage-detector` in `mlflow_finetune.db`).
- **Tuned Confidence Threshold:** `0.143` (tuned on Bengaluru `yolo_split` `val` F1-confidence curve; never tuned on `test`).
- **Classes (`configs/classes.yaml`):** `0: longitudinal_crack (D00)`, `1: transverse_crack (D10)`, `2: alligator_crack (D20)`, `3: pothole (D40)`.

## 2. Training Data
- **RDD2022-India (`data/processed/rdd2022_india`):** `5,368` train / `1,172` val / `1,166` test images (`720x720`). Raw ID 3 (`other corruption`) dropped; raw ID 4 remapped to `3` (`pothole`).
- **Bengaluru (`data/bengaluru/yolo_split`):** `1,236` train / `113` val / `241` test frames (`1080x1920` resized from `2160x3840`), split by `30 m` spatial clusters (`0.00%` spatial leakage). `54` frames with unmapped codes (`Block crack`, `D01`, `D11`, `Repair`) are excluded.
- **Fine-tuning setup:** `30` epochs, `imgsz=640`, `batch=16`, `lr0=0.001`, `freeze=10`, `seed=42`, mixed `yolo_split/train` + `rdd2022_india/train` (`39.16 min` on Kaggle Tesla T4 `device=0`).

## 3. Evaluation Metrics (`imgsz=640`, `conf=0.001`, AMD Ryzen 5 CPU)
### Bengaluru Held-Out Corridor (`241` frames, `74` clean, `224` GT boxes)
| Class | GT | Baseline mAP50 | Final mAP50 | Diff | Final P | Final R |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `longitudinal_crack` | 9 | 0.038 | 0.092 | +0.055 | 1.000 | 0.000 |
| `transverse_crack` *(indicative)* | 6 | 0.012 | 0.177 | +0.165 | 0.387 | 0.167 |
| `alligator_crack` | 37 | 0.009 | 0.051 | +0.042 | 0.196 | 0.027 |
| `pothole` | 172 | 0.026 | 0.193 | +0.167 | 0.280 | 0.279 |
| **ALL** | **224** | **0.021** | **0.129** | **+0.107** | **0.466** | **0.118** |

### RDD2022-India `test` (`1,166` frames, `711` clean, `967` GT boxes)
| Class | GT | Baseline mAP50 | Final mAP50 | Diff |
| --- | ---: | ---: | ---: | ---: |
| `longitudinal_crack` | 229 | 0.280 | 0.273 | -0.007 |
| `transverse_crack` *(indicative)* | 7 | 0.002 | 0.000 | -0.002 |
| `alligator_crack` | 286 | 0.633 | 0.612 | -0.021 |
| `pothole` | 445 | 0.422 | 0.402 | -0.020 |
| **ALL** | **967** | **0.334** | **0.322** | **-0.013** |

## 4. Hardware & Environment
- **Training:** Kaggle Tesla T4 (`device=0`), Python 3.13, PyTorch 2.11, `ultralytics==8.4.190`.
- **Local Inference / Eval:** AMD Ryzen 5 7520U CPU (~`134.9 ms/img` on Bengaluru, `255.7 ms/img` on RDD2022 test), Python 3.10.1, `torch==2.14.1+cpu`.

## 5. Intended Use, Failure Modes, and Caveats
- **Intended use:** Automated road-damage detection on Bengaluru street-level survey frames feeding the Team 11 GIS + condition-score pipeline (`src/vision/inference.py`, Schema 1.0).
- **Known failure modes:**
  - `transverse_crack` (`D10`) has very few training/test examples and is indicative only.
  - Thin/small cracks and motion-blurred frames have lower recall.
  - Very large close-up annotations (> 40% frame area) are harder to match at `IoU >= 0.50`.
  - Single-seed training (`seed=42`); differences under ~`0.03` mAP50 are within run-to-run noise.
  - Bengaluru clean-frame rate (~8% overall) is not comparable to RDD2022 India (58%).
- **Privacy:** Bengaluru street-level frames contain faces and license plates; keep raw/processed Bengaluru frames local on the laptop and never commit or upload them to public remotes.
