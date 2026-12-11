# Streamlit Dashboard (Task 9 / E5–E7)

## 1. How to Run Locally
```powershell
.\.venv\Scripts\streamlit.exe run dashboard/app.py
```

## 2. Pages Included (Dummy Data in Shared Schema 1.0)
- **Map Overview:** Bengaluru road segments (`RS_001`–`RS_012`) colored by the 4 condition score bands (`0-25 Good`, `26-50 Fair`, `51-75 Poor`, `76-100 Very Poor`).
- **Segment Inspector:** Renders synthetic road preview images with bounding boxes drawn directly from Schema 1.0 `detections` JSON.
- **Temporal Trend:** Weekly condition score history and 14-day forecast per segment.
- **Risk Ranking:** Segments ranked by predicted 30-day deterioration score.

## 3. Privacy & Integration Notes
- `dashboard/dummy_data.py` uses synthetic placeholder images only (no real Bengaluru street-level frames).
- Keep the dashboard local; do not deploy publicly.
- Wire `dashboard/app.py` to `src/api` / PostGIS only after the Database and API teammates' endpoints are merged.
