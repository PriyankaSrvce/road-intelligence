# Team 11 Road Intelligence — Demo Script & Video Outline (Task 10 / E9–E11)

> **Privacy Rule (Mandatory):** Never record or share raw Bengaluru street-level frames showing identifiable faces or number plates without blurring them first. Use synthetic previews in `dashboard/app.py` (`dummy_data.py`) or blurred frames for any recorded video.

## 1. End-to-End Smoke Test Command
```powershell
.\.venv\Scripts\python.exe src/common/e2e_smoke.py --weights models/yolov8s_blr_rdd_ft.pt --conf 0.143 --limit 5
```
Produces Schema 1.0 `detections.json`, flat `db_rows.json`, and `segments_map.geojson` in `runs/e2e_smoke/` (git-ignored).

## 2. Live Demo Script (5 Minutes)
1. **0:00–0:45 | Problem & Architecture (SDG 11 Bengaluru):**
   - Show `docs/shared_decisions.md` (4 frozen classes `D00/D10/D20/D40`, Schema 1.0, 4 score bands).
   - Explain the pipeline: frames -> YOLO detection -> GIS `road_segment_id` -> PostGIS -> condition score -> dashboard.
2. **0:45–2:00 | Domain Shift & Fine-Tuning Results:**
   - Show `docs/domain_shift_baseline.csv` & `docs/domain_shift_kaggle.csv` (zero-shot collapse at `640/1280/1920`).
   - Show `docs/location_split.md` (`30 m` spatial clustering, `0.00%` spatial leakage).
   - Show `docs/finetune_comparison.csv` (`+0.107` mAP50 gain on Bengaluru held-out corridor, `-0.013` on RDD2022).
   - Show `docs/model_card.md` and `docs/threshold_tuning.csv` (`conf=0.143` doubles val F1 from `0.0895` to `0.2032`).
3. **2:00–3:15 | MLOps Layer:**
   - Launch MLflow UI on the merged SQLite DB:
     ```powershell
     .\.venv\Scripts\mlflow.exe ui --backend-store-uri sqlite:///mlflow_merged.db
     ```
   - Show `dvc status`, `.github/workflows/ci.yml`, `docker-compose.yml`, and run `monitor_drift.py` on a 25-frame batch.
4. **3:15–4:30 | End-to-End Smoke & Streamlit Dashboard:**
   - Run `src/common/e2e_smoke.py` on 5 frames and show `segments_map.geojson` output.
   - Launch Streamlit locally:
     ```powershell
     .\.venv\Scripts\streamlit.exe run dashboard/app.py
     ```
   - Walk through **Map Overview**, **Segment Inspector** (synthetic Schema 1.0 preview), **Temporal Trend**, and **Risk Ranking**.
5. **4:30–5:00 | Limitations & Next Integration Steps:**
   - State caveats (`transverse_crack` indicative only, single-seed fine-tuning, ~8% clean-frame bias).
   - Note remaining teammate integration (`E6`: wiring dashboard to teammates' FastAPI + PostGIS endpoints).

## 3. Role A & Role E Checklist Status
- **Role A (Vision):**
  - `A1–A6`: Done (mapping, RDD2022 dataset, box check, YOLOv8s baseline, YOLO11s comparison, MLflow eval).
  - `A7`: Done (`eval_domain_shift.py`, CPU 640 + Kaggle T4 640/1280/1920).
  - `A8`: Done (`error_analysis.py` on Bengaluru `yolo_all` and RDD2022 `val`).
  - `A9`: Done (`split_bengaluru.py` 30 m split + fine-tuning on Kaggle + before/after comparison).
  - `A10`: Done (Schema 1.0 `inference.py` + `tests/test_inference.py`).
  - `A11`: Partly done (`prepare_weak_classes.py` + oversampled manifest + Japan/Czech check images ready; 3 GPU training runs pending quota/visual check).
  - `A12–A13`: Done (`yolov8s_blr_rdd_ft.pt` frozen, DVC-pushed to DagsHub, `conf=0.143` tuned, `model_card.md`, MLflow registered as `road-damage-detector` v1).
- **Role E (MLOps & Dashboard):**
  - `E1`: Checklist ready in `docs/mlops_checklist.md` (GitHub branch protection/board UI actions by Priyanka).
  - `E2–E4`: Done (DVC remote, pinned `requirements.txt`, CI, `merge_mlflow_dbs.py` -> `mlflow_merged.db`).
  - `E5, E7`: Done (`dashboard/app.py` + `dashboard/dummy_data.py` with map, segment viewer, trend, risk ranking).
  - `E6`: Blocked on Database and API teammates merging `src/api` and `src/db` into `main`.
  - `E8`: Done (`docker-compose.yml` skeleton ready for teammate services).
  - `E9–E11`: Done (`src/common/e2e_smoke.py`, `src/vision/monitor_drift.py`, `docs/demo_script.md`).
