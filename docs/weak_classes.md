# Weak-Class Experiments (Task 6 / A11)

Target weak classes: `transverse_crack` (`D10`: 50 India train boxes, 7 India test boxes, 47 Bengaluru train boxes, 6 Bengaluru test boxes) and `longitudinal_crack` (`D00`: 28.0% mAP50 on India test, 9.2% mAP50 on Bengaluru held-out).

## 1. Local Preparation Scripts
1. **Generate Japan & Czech raw-ID check images** (`data/processed/rdd2022_countries_check/`):
   ```powershell
   .\.venv\Scripts\python.exe src/vision/prepare_weak_classes.py --mode check-countries
   ```
   - **Japan** (`7,432` train files): `raw_0`: 2,781 boxes (1,928 frames), `raw_1`: 2,847 (1,608 frames), `raw_2`: 4,395 (3,360 frames), `raw_3`: 5,871 (3,943 frames), `raw_4`: 1,636 (1,004 frames).
   - **Czech** (`1,962` train files): `raw_0`: 682 boxes (529 frames), `raw_1`: 275 (203 frames), `raw_2`: 126 (101 frames), `raw_4`: 133 (102 frames).
   - **Important:** Visually verify `data/processed/rdd2022_countries_check/<Country>/raw_<id>/` by eye before mapping to `{0: D00, 1: D10, 2: D20, 4: D40}` (drop `3`), because another country's raw ID order may differ from India.

2. **Build oversampled training manifest** (`data/processed/rdd2022_oversampled/`):
   ```powershell
   .\.venv\Scripts\python.exe src/vision/prepare_weak_classes.py --mode build-oversampled
   ```
   - Produces `7,849` training entries (`44` RDD + `45` BLR `D10` frames repeated 5x; `766` RDD + `123` BLR `D00` frames repeated 2x).

## 2. Single-Variable Experiments (Kaggle GPU T4, `device=0`)
Each experiment changes **one variable** from the Task 5 fine-tuned run (`blr-plus-rdd`, `imgsz=640`, `epochs=30`, `lr0=0.001`, `freeze=10`, `seed=42`) and is evaluated on both `yolo_split` (`test`) and `rdd2022_india` (`test`):

- **(a) Larger `imgsz` (`736`, nearest stride-32 multiple to native RDD `720x720`):**
  ```bash
  python src/vision/train.py --model models/yolov8s_rdd_india_baseline.pt \
    --data data/bengaluru/yolo_split/dataset.yaml data/processed/rdd2022_india/dataset.yaml \
    --dataset-tag blr-plus-rdd --epochs 30 --imgsz 736 --batch 16 --seed 42 --device 0 \
    --lr0 0.001 --freeze 10 --mlflow-db mlflow_weak_classes.db --tag exp-a-img736
  ```
- **(b) Add Japan + Czech (after visual verification of raw IDs):** build a remapped Japan+Czech YOLO folder and pass it as a third YAML in `--data`.
- **(c) Oversampling `D10` (5x) and `D00` (2x):**
  ```bash
  python src/vision/train.py --model models/yolov8s_rdd_india_baseline.pt \
    --data data/processed/rdd2022_oversampled/dataset.yaml \
    --dataset-tag blr-plus-rdd-oversampled --epochs 30 --imgsz 640 --batch 16 --seed 42 --device 0 \
    --lr0 0.001 --freeze 10 --mlflow-db mlflow_weak_classes.db --tag exp-c-oversample
  ```

## 3. Status
- Local preparation scripts and manifests are complete.
- Kaggle GPU training runs for (a), (b), and (c) are pending GPU quota / visual check of Japan & Czech raw IDs; until those runs complete, no performance gain is claimed for (a)–(c).
