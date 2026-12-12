# Error Analysis: Baseline YOLOv8s on Bengaluru (`yolo_all`) and RDD2022 (`val`)

Settings: `models/yolov8s_rdd_india_baseline.pt`, `imgsz=640`, `conf=0.25`, `IoU >= 0.50`, CPU.

## 1. How to Re-run
Bengaluru `yolo_all`:
```powershell
.\.venv\Scripts\python.exe src/vision/error_analysis.py --data data/bengaluru/yolo_all/dataset.yaml --split test --out data/bengaluru/reports/hard_cases --csv-dir data/bengaluru/reports/error_analysis/blr
```

RDD2022-India `val`:
```powershell
.\.venv\Scripts\python.exe src/vision/error_analysis.py --data data/processed/rdd2022_india/dataset.yaml --split val --out data/bengaluru/reports/hard_cases_rdd_val --csv-dir data/bengaluru/reports/error_analysis/rdd_val
```

## 2. Per-Class Counts
### Bengaluru `yolo_all` (1,590 images, 1,843 GT boxes)
| Class | GT | TP | FP | FN | Conf (as GT) | Conf (as Pred) | Precision | Recall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `longitudinal_crack` | 150 | 3 | 100 | 141 | 6 | 1 | 0.029 | 0.020 |
| `transverse_crack` *(indicative)* | 55 | 1 | 18 | 53 | 1 | 0 | 0.053 | 0.018 |
| `alligator_crack` | 379 | 4 | 176 | 374 | 1 | 10 | 0.021 | 0.011 |
| `pothole` | 1259 | 34 | 492 | 1219 | 6 | 3 | 0.064 | 0.027 |

Confusions (14 total): `longitudinal_crack -> alligator_crack` (5), `pothole -> alligator_crack` (5), `longitudinal_crack -> pothole` (1), `transverse_crack -> pothole` (1), `alligator_crack -> pothole` (1), `pothole -> longitudinal_crack` (1).

### RDD2022-India `val` (1,172 images, 1,047 GT boxes)
| Class | GT | TP | FP | FN | Conf (as GT) | Conf (as Pred) | Precision | Recall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `longitudinal_crack` | 223 | 56 | 71 | 160 | 7 | 0 | 0.441 | 0.251 |
| `transverse_crack` *(indicative)* | 11 | 1 | 2 | 10 | 0 | 0 | 0.333 | 0.091 |
| `alligator_crack` | 307 | 198 | 151 | 107 | 2 | 8 | 0.555 | 0.645 |
| `pothole` | 506 | 200 | 179 | 303 | 3 | 4 | 0.522 | 0.395 |

Confusions (12 total): `longitudinal_crack -> alligator_crack` (5), `pothole -> alligator_crack` (3), `longitudinal_crack -> pothole` (2), `alligator_crack -> pothole` (2).

## 3. Bengaluru Per-Session Counts
`P2`, `P3`, `P4`, `P5`, `P7` account for the majority of GT boxes and FNs (`P5`: 328 GT / 326 FN; `P4`: 290 GT / 283 FN; `P2`: 273 GT / 263 FN; `P7`: 194 GT / 179 FN; `P3`: 150 GT / 145 FN). `road2` (clean-heavy, 12 GT) had 0 TP and 34 FP.

## 4. Key Findings & Example Hard Cases
1. **Huge GT boxes in Bengaluru vs small/medium boxes in RDD2022:**
   - Bengaluru has `96` frames with a GT box > 40% of image area (max `72.1%`, mean `max_gt_area = 0.148`), vs only `5` frames > 40% in RDD2022 `val` (mean `0.037`). The RDD-trained baseline misses large close-up potholes and patches (`K1_frame_000059.jpg`, `K1_frame_000118.jpg`, `P2_frame_005723.jpg`).
2. **Thin/small cracks missed in RDD2022 `val` and Bengaluru:**
   - RDD2022 `val` has `181` frames with GT boxes < 1% of image area (`India_001085.jpg`, `India_001192.jpg`, `India_001201.jpg`); Bengaluru has `25` frames < 1% (`P2_frame_003304.jpg`, `K2_frame_005841.jpg`).
3. **Motion blur:**
   - Bengaluru frames have lower sharpness (median Laplacian variance `324.7`, 25th pct `154.1`) than RDD2022 `val` (median `422.0`, 25th pct `248.6`), contributing to missed detections.
4. **Class confusion pattern (`longitudinal_crack` / `pothole` -> `alligator_crack`):**
   - Repeated in both datasets (`5` each in Bengaluru: `P2_frame_000885.jpg`, `P2_frame_004130.jpg`; `5` and `3` in RDD `val`: `India_000104.jpg`, `India_002685.jpg`).
5. **High false positives on clean/background texture in Bengaluru:**
   - `786` FP across `1,590` frames (e.g., `road2_frame_000000.jpg`, `P3_frame_007965.jpg`, `P4_frame_011092.jpg`).

Previews are saved locally (git-ignored) under `data/bengaluru/reports/hard_cases/` and `data/bengaluru/reports/hard_cases_rdd_val/`.
