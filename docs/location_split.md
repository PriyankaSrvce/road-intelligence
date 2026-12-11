# Bengaluru Location-Based Split (`yolo_split`)

## 1. How to Re-run
Dry-run (prints 30 m spatial clusters, split counts, and leakage check):
```powershell
.\.venv\Scripts\python.exe src/vision/split_bengaluru.py
```

Build `data/bengaluru/yolo_split` and `docs/split_manifest.csv`:
```powershell
.\.venv\Scripts\python.exe src/vision/split_bengaluru.py --build --force
```

## 2. Clustering & Split Design
- All `1,590` frames from `data/bengaluru/yolo_all/frames_meta.csv` are connected if their GPS Haversine distance is `<= 30.0 m` (`67` connected components).
- **Cluster `11`** (`189` frames) connects `K3`, `K4`, `P7`, `P8`, and `road1` within `30 m`, so it is kept intact in `train`.
- **`test` (held-out corridor):** `road2` (cluster `49`, clean-heavy), `P7` isolated clusters (`32–42`), `road3` (`50–54`) -> `241` frames (`74` clean), `224` boxes.
- **`val`:** `P1` (`14`), `P8` isolated clusters (`43–48`), `road6` (`55–59`) -> `113` frames (`0` clean), `135` boxes.
- **`train`:** all remaining clusters -> `1,236` frames (`56` clean), `1,484` boxes.

## 3. Spatial Leakage Check
- `test -> train` (`n=241`): min distance `30.49 m`, median `141.78 m`, under `30 m`: `0 (0.00%)`
- `val -> train` (`n=113`): min distance `31.28 m`, median `243.02 m`, under `30 m`: `0 (0.00%)`
- `test -> val` (`n=241`): min distance `41.25 m`, median `335.53 m`, under `30 m`: `0 (0.00%)`

## 4. Privacy Note
- `docs/split_manifest.csv` contains only metadata and class counts (no images).
- `data/bengaluru/yolo_split` is tracked locally with `data/bengaluru/yolo_split.dvc` and is never committed to Git. Do not push Bengaluru images to any public remote.
