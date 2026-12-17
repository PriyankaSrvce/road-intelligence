"""Shared test fixtures for UrbanRoadAI test suite."""
from __future__ import annotations

import os
import sqlite3
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SCHEMA_SQL = ROOT / "src" / "db" / "schema_sqlite.sql"


@pytest.fixture()
def tmp_db(tmp_path):
    """Create a temporary SQLite database with schema and seed data."""
    db_path = tmp_path / "test_roads.db"
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")

    # Apply schema
    conn.executescript(SCHEMA_SQL.read_text())
    conn.commit()

    # Seed minimal data
    conn.execute(
        "INSERT INTO corridors (corridor_id, name, notes) VALUES (?, ?, ?)",
        ("C01", "Test Corridor", "Unit test data"),
    )

    for seg in [
        ("RS_001", "C01", 100, "Test Road A", "tertiary", 300.0,
         "LINESTRING(77.5946 12.9716, 77.5960 12.9720)"),
        ("RS_002", "C01", 101, "Test Road B", "secondary", 250.0,
         "LINESTRING(77.5960 12.9720, 77.5975 12.9728)"),
    ]:
        conn.execute(
            """INSERT INTO road_segments
               (segment_id, corridor_id, osm_way_id, road_name, road_type,
                length_m, geom_wkt) VALUES (?,?,?,?,?,?,?)""",
            seg,
        )

    conn.execute(
        """INSERT INTO surveys (corridor_id, survey_date, video_file, notes)
           VALUES (?, ?, ?, ?)""",
        ("C01", "2026-10-15", "test.mp4", "Test survey"),
    )
    survey_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]

    for img in [
        ("IMG_001", survey_id, "RS_001", "2026-10-15T09:00:00+05:30",
         12.9716, 77.5946, 85.0, "data/test/img001.jpg"),
        ("IMG_002", survey_id, "RS_001", "2026-10-15T09:00:05+05:30",
         12.9718, 77.5950, 90.0, "data/test/img002.jpg"),
    ]:
        conn.execute(
            """INSERT INTO images
               (image_id, survey_id, segment_id, captured_at, lat, lon,
                blur_score, file_path) VALUES (?,?,?,?,?,?,?,?)""",
            img,
        )

    for det in [
        ("IMG_001", 3, 0.85, 100, 200, 300, 400, 0.03, "moderate", "yolov8s_test"),
        ("IMG_001", 2, 0.72, 50, 100, 200, 250, 0.015, "moderate", "yolov8s_test"),
        ("IMG_002", 3, 0.91, 150, 250, 350, 450, 0.05, "high", "yolov8s_test"),
    ]:
        conn.execute(
            """INSERT INTO damage_detections
               (image_id, class_id, confidence, x_min, y_min, x_max, y_max,
                area_ratio, severity, model_version) VALUES (?,?,?,?,?,?,?,?,?,?)""",
            det,
        )

    conn.execute(
        """INSERT INTO condition_history
           (segment_id, survey_id, survey_date, score, band, n_defects, defect_density)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        ("RS_001", survey_id, "2026-10-15", 45.0, "fair", 3, 1.0),
    )

    conn.execute(
        """INSERT INTO predictions
           (segment_id, horizon_days, risk_prob, model_version)
           VALUES (?, ?, ?, ?)""",
        ("RS_001", 180, 0.65, "rule_v1"),
    )

    conn.commit()
    conn.close()

    return db_path




@pytest.fixture()
def api_client(tmp_db, tmp_path, monkeypatch):
    """Test client with isolated demo and real-survey databases."""
    import csv
    import sqlite3

    import cv2
    import numpy as np

    import src.db.db as db_mod
    import src.api.field as field_mod
    import src.api.potholes as potholes_mod

    from starlette.testclient import TestClient
    from src.api.main import app

    monkeypatch.setenv("DATABASE_URL", "")
    monkeypatch.setattr(db_mod, "SQLITE_PATH", tmp_db)

    # Create an isolated real-survey database.
    real_db = tmp_path / "roads_real.db"
    conn = sqlite3.connect(real_db)
    conn.executescript(SCHEMA_SQL.read_text())

    conn.execute(
        "INSERT INTO corridors (corridor_id, name, data_source) VALUES (?, ?, ?)",
        ("TEST_CORRIDOR", "CI Test Corridor", "real"),
    )
    conn.execute(
        """INSERT INTO road_segments
        (segment_id, corridor_id, road_name, road_type, length_m, geom_wkt, data_source)
        VALUES (?, ?, ?, ?, ?, ?, ?)""",
        ("RT_000", "TEST_CORRIDOR", "CI Test Road", "tertiary",
         500.0, "LINESTRING(77.5946 12.9716, 77.5960 12.9720)", "real"),
    )
    conn.execute(
        """INSERT INTO surveys
        (corridor_id, survey_date, video_file, data_source)
        VALUES (?, ?, ?, ?)""",
        ("TEST_CORRIDOR", "2026-10-15", "ci-test.mp4", "real"),
    )
    survey_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]

    # Use one tracked pothole CSV row.
    with field_mod.DETECTIONS_CSV.open(newline="") as f:
        rows = list(csv.DictReader(f))

    pothole = next(
        row for row in rows
        if (row.get("class_name") or "").lower() == "pothole"
    )
    image_rel_path = pothole["path"]

    # Generate a temporary test image at the CSV's referenced path.
    image_path = tmp_path / image_rel_path
    image_path.parent.mkdir(parents=True, exist_ok=True)
    assert cv2.imwrite(
        str(image_path),
        np.full((720, 1280, 3), 180, dtype=np.uint8),
    )

    conn.execute(
        """INSERT INTO images
        (image_id, survey_id, segment_id, captured_at, lat, lon, file_path, data_source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        ("CI_IMG_001", survey_id, "RT_000",
         "2026-10-15T09:00:00+05:30", 12.9716, 77.5946,
         image_rel_path, "real"),
    )
    conn.execute(
        """INSERT INTO damage_detections
        (image_id, class_id, confidence, area_ratio, severity, model_version, data_source)
        VALUES (?, ?, ?, ?, ?, ?, ?)""",
        ("CI_IMG_001", 3, 0.90, 0.05, "high", "ci-test", "real"),
    )
    conn.execute(
        """INSERT INTO condition_history
        (segment_id, survey_id, survey_date, score, band, n_defects,
         defect_density, data_source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        ("RT_000", survey_id, "2026-10-15", 45.0, "fair", 1, 2.0, "real"),
    )

    conn.commit()
    conn.close()
    import shutil

    gps_source = field_mod.GPS_FILE
    gps_test_file = tmp_path / "data" / "gps" / gps_source.name
    gps_test_file.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(gps_source, gps_test_file)

    monkeypatch.setattr(field_mod, "GPS_FILE", gps_test_file)
    # Redirect both API modules to isolated test assets.
    monkeypatch.setattr(field_mod, "REAL_DB_PATH", real_db)
    monkeypatch.setattr(potholes_mod, "REAL_DB_PATH", real_db)
    monkeypatch.setattr(field_mod, "ROOT", tmp_path)
    monkeypatch.setattr(potholes_mod, "ROOT", tmp_path)

    lookup = lambda: {image_rel_path: "RT_000"}
    monkeypatch.setattr(field_mod, "_build_frame_segment_lookup", lookup)
    monkeypatch.setattr(potholes_mod, "_build_frame_segment_lookup", lookup)

    def fake_depth_estimation(**kwargs):
        return {
            "model_id": "ci-test-model",
            "model_name": "CI Test Depth Model",
            "status": "experimental",
            "rel_depth_min": 0.1,
            "rel_depth_max": 0.9,
            "rel_depth_mean": 0.5,
            "bbox_rel_depression": 0.3,
            "limitations": "CI test only; not metric calibrated.",
            "heatmap_saved": False,
        }

    monkeypatch.setattr(
        potholes_mod,
        "estimate_experimental_relative_depth",
        fake_depth_estimation,
    )

    with TestClient(app) as client:
        yield client
