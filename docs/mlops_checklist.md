# MLOps Checklist (Task 8 / Role E)

## 1. GitHub UI Checklist (for Priyanka)
- **Branch protection on `main`:**
  1. Go to **Settings -> Branches -> Add branch protection rule**.
  2. Branch name pattern: `main`.
  3. Enable **Require a pull request before merging** (require at least 1 approval).
  4. Enable **Require status checks to pass before merging** and select `lint-and-test` (from `.github/workflows/ci.yml`).
  5. Do not allow force pushes or branch deletion on `main`.
- **GitHub Issue Board / Projects:**
  1. Open **Projects -> New project (Board)** linked to `PriyankaSrvce/road-intelligence`.
  2. Columns: `Backlog`, `In Progress`, `In Review`, `Done`.
  3. Track remaining Role A/E items (`E5–E11`) and teammate integration tasks (`Role B/C/D`).
- **Meeting notes (`docs/meeting_notes/`):**
  1. Add a dated markdown note after each mentor review with Dr. Vinay Hegde (decisions, blockers, action items).

## 2. Reproducible Commands
- **Merge MLflow SQLite databases** (keeps all original `.db` files untouched):
  ```powershell
  .\.venv\Scripts\python.exe src/common/merge_mlflow_dbs.py --overwrite
  .\.venv\Scripts\mlflow.exe ui --backend-store-uri sqlite:///mlflow_merged.db
  ```
- **Build monitoring baseline and check batch drift:**
  ```powershell
  .\.venv\Scripts\python.exe src/vision/monitor_drift.py --build-baseline --source data/bengaluru/yolo_split/images/val --weights models/yolov8s_blr_rdd_ft.pt --conf 0.143
  .\.venv\Scripts\python.exe src/vision/monitor_drift.py --source data/bengaluru/yolo_split/images/test --weights models/yolov8s_blr_rdd_ft.pt --conf 0.143 --limit 25
  ```
- **Docker Compose (once teammates' `src/api` and `src/db` are merged):**
  ```powershell
  docker compose up --build
  ```
