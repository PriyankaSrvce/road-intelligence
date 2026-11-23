#!/usr/bin/env python3
"""Stages 6-7: load the REAL survey into a database.

  GPX route -> 100 m route segments -> frames matched to segments (src.gis.matcher)
  -> images + detections written with data_source='real'.

Run from the repo root:  python scripts/ingest_real.py
Reads:   data/gps/*.gpx, data/frames_geotagged.csv, data/detections.csv
Writes:  data/roads_real.db   (rebuilt from scratch each run; the demo DB is untouched)
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import sqlite3
import sys
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from src.gis.matcher import haversine, match_to_segment  # noqa: E402

FMT = "%Y-%m-%dT%H:%M:%SZ"
EPOCH = dt.datetime(1970, 1, 1)
SCHEMA = ROOT / "src" / "db" / "schema_sqlite.sql"
CORRIDOR = "RT_20261015_AM"
CLASS_ID = {"longitudinal_crack": 0, "transverse_crack": 1, "alligator_crack": 2, "pothole": 3}


def epoch(s: str) -> float:
    return (dt.datetime.strptime(s, FMT) - EPOCH).total_seconds()


def load_gpx(path: Path):
    t, lat, lon = [], [], []
    for el in ET.parse(path).getroot().iter():
        if el.tag.endswith("trkpt"):
            tm = None
            for ch in el:
                if ch.tag.endswith("time"):
                    tm = epoch(ch.text.strip())
            if tm is not None:
                t.append(tm)
                lat.append(float(el.get("lat")))
                lon.append(float(el.get("lon")))
    return np.array(t), np.array(lat), np.array(lon)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gpx", default=str(next((ROOT / "data" / "gps").glob("*.gpx"))))
    ap.add_argument("--db", default=str(ROOT / "data" / "roads_real.db"))
    ap.add_argument("--chunk-m", type=float, default=100.0)
    ap.add_argument("--survey-date", default="2026-10-15")
    ap.add_argument("--model-version", default="yolov8s_rdd_india_baseline conf0.15")
    a = ap.parse_args()

    # ---- 1. route -> segments ----------------------------------------------------------
    gt, glat, glon = load_gpx(Path(a.gpx))
    cum = np.concatenate([[0], np.cumsum([haversine(glat[i], glon[i], glat[i + 1], glon[i + 1])
                                          for i in range(len(gt) - 1)])])
    chunk = (cum // a.chunk_m).astype(int)
    segments = []
    for c in range(chunk.max() + 1):
        idx = np.where(chunk == c)[0]
        if len(idx) == 0:
            continue
        if idx[-1] + 1 < len(gt):
            idx = np.append(idx, idx[-1] + 1)  # share the boundary point with the next chunk
        if len(idx) < 2:
            continue
        wkt = "LINESTRING(" + ", ".join(f"{glon[i]:.7f} {glat[i]:.7f}" for i in idx) + ")"
        segments.append({"segment_id": f"RT_{c:03d}", "geom_wkt": wkt,
                         "length_m": round(float(cum[idx[-1]] - cum[idx[0]]), 1)})
    print(f"route {cum[-1] / 1000:.2f} km -> {len(segments)} segments of ~{a.chunk_m:.0f} m")

    # ---- 2. fresh database --------------------------------------------------------------
    dbp = Path(a.db)
    if dbp.exists():
        dbp.unlink()
    con = sqlite3.connect(dbp)
    con.executescript(SCHEMA.read_text())
    con.execute("INSERT INTO corridors (corridor_id, name, notes, data_source) VALUES (?,?,?,'real')",
                (CORRIDOR, "Morning drive, Jnana Ganga Nagar to RVCE (15 Oct 2026)",
                 "Segments are 100 m chunks of the logged GPS track (not OSM ways)."))
    for s in segments:
        con.execute("INSERT INTO road_segments (segment_id, corridor_id, road_name, road_type, length_m, geom_wkt, data_source)"
                    " VALUES (?,?,?,?,?,?, 'real')",
                    (s["segment_id"], CORRIDOR, None, "gps_track_chunk", s["length_m"], s["geom_wkt"]))
    cur = con.execute("INSERT INTO surveys (corridor_id, survey_date, video_file, notes, data_source) VALUES (?,?,?,?, 'real')",
                      (CORRIDOR, a.survey_date, "clips_manifest.csv (5 clips)",
                       "GPS Map Camera clips synced to a 1 Hz GPX log by filename time; "
                       "overlay-vs-GPX check residual ~3 s (~17 m)."))
    survey_id = cur.lastrowid

    # ---- 3. frames -> segments (stage 6) -> images --------------------------------------
    frames = [r for r in csv.DictReader(open(ROOT / "data" / "frames_geotagged.csv")) if r["status"] == "kept"]
    conf_count, seg_of = Counter(), {}
    for r in frames:
        m = match_to_segment(float(r["lat"]), float(r["lon"]), segments, max_distance_m=50.0)
        conf_count[m.confidence] += 1
        image_id = Path(r["path"]).stem
        sid = None if m.segment_id == "UNMATCHED" else m.segment_id
        seg_of[r["path"]] = (image_id, sid)
        con.execute("INSERT INTO images (image_id, survey_id, segment_id, captured_at, lat, lon, blur_score, file_path, data_source)"
                    " VALUES (?,?,?,?,?,?,?,?, 'real')",
                    (image_id, survey_id, sid, r["utc_time"], float(r["lat"]), float(r["lon"]),
                     float(r["blur_var"]) if r["blur_var"] else None, r["path"]))

    # ---- 4. detections -----------------------------------------------------------------
    n_det = 0
    for d in csv.DictReader(open(ROOT / "data" / "detections.csv")):
        if d["path"] not in seg_of:
            continue
        image_id, _ = seg_of[d["path"]]
        con.execute("INSERT INTO damage_detections (image_id, class_id, confidence, x_min, y_min, x_max, y_max, area_ratio,"
                    " severity, model_version, data_source) VALUES (?,?,?,?,?,?,?,?,NULL,?, 'real')",
                    (image_id, CLASS_ID[d["class_name"]], float(d["conf"]), float(d["x1"]), float(d["y1"]),
                     float(d["x2"]), float(d["y2"]), min(max(float(d["area_ratio"]), 0.0), 1.0), a.model_version))
        n_det += 1
    con.commit()

    # ---- 5. summary (all counted from the database) -------------------------------------
    q = lambda sql: con.execute(sql).fetchone()[0]
    print("\n=== INGESTED (real) ===")
    print("segments:", q("SELECT COUNT(*) FROM road_segments"))
    print("images:", q("SELECT COUNT(*) FROM images"), "| match confidence:", dict(conf_count))
    print("detections:", q("SELECT COUNT(*) FROM damage_detections"))
    print("segments with >=1 image:", q("SELECT COUNT(DISTINCT segment_id) FROM images WHERE segment_id IS NOT NULL"))
    print("segments with no frames (not filmed):", q("SELECT COUNT(*) FROM road_segments WHERE segment_id NOT IN "
                                                    "(SELECT DISTINCT segment_id FROM images WHERE segment_id IS NOT NULL)"))
    print("wrote", dbp.relative_to(ROOT))
    con.close()


if __name__ == "__main__":
    main()
