# Kaggle GPU Domain-Shift Evaluation (`imgsz` 640, 1280, 1920)

Hardware: Kaggle Tesla T4 (`device=0`), `yolov8s_rdd_india_baseline.pt`.
Full per-class table: [domain_shift_kaggle.csv](domain_shift_kaggle.csv).
MLflow run database (local only, git-ignored): `mlflow_domain_shift.db`.

## Overall Summary (`ALL` classes: 967 RDD GT boxes, 1,843 BLR GT boxes)
| `imgsz` | RDD mAP50 | BLR mAP50 | Drop (mAP50) | RDD R@0.25 | BLR R@0.25 | RDD T4 ms/img | BLR T4 ms/img |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 640 | 0.335 | 0.006 | -0.329 | 0.323 | 0.013 | 13.62 | 7.89 |
| 1280 | 0.204 | 0.001 | -0.203 | 0.229 | 0.004 | 62.13 | 35.42 |
| 1920 | 0.047 | 0.0003 | -0.046 | 0.077 | 0.0006 | 136.59 | 79.44 |

## Key Takeaway
- Scaling inference up to `1280` or `1920` **hurts** both RDD2022 (`0.335 -> 0.204 -> 0.047`) and Bengaluru (`0.006 -> 0.001 -> 0.0003`), because the baseline was trained at `640` and Bengaluru's ground-truth boxes are already very large in frame area.
- **Decision for Task 5 (fine-tuning):** Fine-tune at `imgsz=640` rather than `1280` or `1920`.
- All section 5 and clean-frame caveats apply (`transverse_crack` indicative only; Bengaluru ~8% clean vs RDD 58%; 54 unmapped-code frames excluded).
