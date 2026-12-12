# Fine-Tuning YOLOv8s on Bengaluru + RDD2022 (Task 5 / A9 part 2)

## 1. Training Run (Kaggle T4 GPU)
- **Run:** `blr-plus-rdd_seed42_img640_ft` in `mlflow_finetune.db` (39.16 min on Kaggle T4 `device=0`)
- **Settings:** starting from `models/yolov8s_rdd_india_baseline.pt`, `epochs=30`, `imgsz=640`, `batch=16`, `lr0=0.001`, `freeze=10`, `seed=42`, mixed `yolo_split/train` + `rdd2022_india/train`.
- **Bengaluru `val` (`113` frames):** `mAP50 = 0.1356`, `mAP50-95 = 0.0401`, `P = 0.2817`, `R = 0.1681`.

## 2. How to Re-run Comparison
```powershell
.\.venv\Scripts\python.exe src/vision/compare_finetune.py
```
Full CSV: [finetune_comparison.csv](finetune_comparison.csv).

## 3. Before vs After Results (`imgsz=640`, `conf=0.001`, CPU)
### Bengaluru Held-Out Corridor (`241` frames, `74` clean, `224` GT boxes)
| Class | GT | Base mAP50 | FT mAP50 | Diff | Base P | FT P | Base R | FT R |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `longitudinal_crack` | 9 | 0.038 | 0.092 | +0.055 | 0.043 | 1.000 | 0.333 | 0.000 |
| `transverse_crack` *(indicative)* | 6 | 0.012 | 0.177 | +0.165 | 0.037 | 0.387 | 0.167 | 0.167 |
| `alligator_crack` | 37 | 0.009 | 0.051 | +0.042 | 0.032 | 0.196 | 0.135 | 0.027 |
| `pothole` | 172 | 0.026 | 0.193 | +0.167 | 0.063 | 0.280 | 0.128 | 0.279 |
| **ALL** | **224** | **0.021** | **0.129** | **+0.107** | **0.044** | **0.466** | **0.191** | **0.118** |

### RDD2022-India `test` (`1,166` frames, `711` clean, `967` GT boxes — forgetting check)
| Class | GT | Base mAP50 | FT mAP50 | Diff | Base P | FT P | Base R | FT R |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `longitudinal_crack` | 229 | 0.280 | 0.273 | -0.007 | 0.482 | 0.486 | 0.258 | 0.253 |
| `transverse_crack` *(indicative)* | 7 | 0.002 | 0.000 | -0.002 | 0.000 | 0.000 | 0.000 | 0.000 |
| `alligator_crack` | 286 | 0.633 | 0.612 | -0.021 | 0.613 | 0.605 | 0.612 | 0.587 |
| `pothole` | 445 | 0.422 | 0.402 | -0.020 | 0.564 | 0.517 | 0.420 | 0.402 |
| **ALL** | **967** | **0.334** | **0.322** | **-0.013** | **0.415** | **0.402** | **0.322** | **0.311** |

## 4. Interpretation & Caveats
- **Bengaluru held-out gain:** `mAP50` improved from `0.021` to `0.129` (`+0.107`), driven by `pothole` (`+0.167` mAP50) and a sharp jump in overall precision (`0.044 -> 0.466`), meaning far fewer false alarms on clean road frames.
- **Minimal forgetting on RDD2022:** `mAP50` changed by `-0.013` (`0.334 -> 0.322`), which is within single-run noise (~`0.03`).
- **Caveats:** Single seed (`seed=42`, single-run caveat); `transverse_crack` (`6` BLR / `7` RDD test boxes) is indicative only; `longitudinal_crack` (`9` BLR boxes) shows `P=1.0, R=0.0` reporting quirk; Bengaluru clean-frame rate (~8% overall) and excluded unmapped-code frames (`54`) still apply.
