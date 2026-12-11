# Bengaluru Dataset: Label Check and YOLO Conversion

## 1. Visual Label Check
Draw up to 5 sample frames per raw code (`D00`, `D10`, `D20`, `D40`, `Clean`, `Block crack`, `D01`, `D11`, `Repair`) into `data/bengaluru/reports/check/<code>/`:

```powershell
.\.venv\Scripts\python.exe src/vision/check_bengaluru_labels.py
```

Inspect those previews before deciding whether any unmapped code should be mapped to our 4 frozen classes in `configs/classes.yaml`.

## 2. Build `data/bengaluru/yolo_all`
Convert the raw Pascal-VOC XMLs and images into YOLO format (`1920` px long side, boxes clipped to image bounds):

```powershell
.\.venv\Scripts\python.exe src/vision/build_bengaluru_yolo.py --force
```

Default behavior:
- Maps `D00 -> 0`, `D10 -> 1`, `D20 -> 2`, `D40 -> 3`
- Converts `Clean` frames into empty `.txt` label files
- Drops unmapped codes (`Block crack`, `D01`, `D11`, `Repair`) and excludes frames containing them (`54` frames excluded, `1,590` frames written, `1,843` boxes written)
- Writes `data/bengaluru/yolo_all/dataset.yaml` and `data/bengaluru/yolo_all/frames_meta.csv`

To smoke-test on a tiny subset first:

```powershell
.\.venv\Scripts\python.exe src/vision/build_bengaluru_yolo.py --limit 20 --out data/bengaluru/yolo_tiny --force
```

## 3. Open Questions for the Data Collector
1. What `D01`, `D11`, `Block crack`, and `Repair` mean, and whether any map to our four classes.
2. What the `Clean` placeholder box covers.
3. What the 67 extra `sample_road` frames (missing from `sync_audit_log.csv`) are.
4. Why frames between the logged ones are missing.
5. Annotation rules (one box per crack vs per patch) and whether boxes were reviewed.
6. Whether `status` in `sync_audit_log.csv` equals the number of boxes.
