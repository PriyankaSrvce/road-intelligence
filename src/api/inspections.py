"""Road Inspection upload, processing, and results endpoints for UrbanRoadAI.

Supports:
  - Creating inspection sessions with corridor/date/optional GPS metadata
  - Streaming multi-file uploads (images: JPG/JPEG/PNG, videos: MP4/MOV/AVI, optional GPX)
  - Background OpenCV frame extraction (preserving timestamps) + GPX interpolation
  - Road-segment matching via src.gis.matcher.match_to_segment
  - Defect detection strictly via src.vision.inference.run_inference (Schema 1.0,
    models/yolov8s_blr_rdd_ft.pt, conf=0.143)
  - Annotated frame generation and persistent SQLite/PostgreSQL storage
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import shutil
import sqlite3
import uuid
from collections import Counter
from pathlib import Path
from typing import Any
from urllib.parse import quote

import cv2
import numpy as np
from fastapi import (
    APIRouter,
    BackgroundTasks,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
)
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from src.db.db import get_db, is_postgres
from src.gis.matcher import GpsPoint, match_to_segment, parse_gpx
from src.vision.inference import (
    DEFAULT_CONF,
    DEFAULT_MODEL_VERSION,
    DEFAULT_WEIGHTS,
    run_inference,
    to_db_rows,
)

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data"
INSPECTIONS_DIR = DATA_DIR / "inspections"
REAL_DB_PATH = DATA_DIR / "roads_real.db"

IMAGE_EXTS = {".jpg", ".jpeg", ".png"}
VIDEO_EXTS = {".mp4", ".mov", ".avi"}
GPX_EXTS = {".gpx"}

MAX_IMAGE_BYTES = 25 * 1024 * 1024       # 25 MB
MAX_VIDEO_BYTES = 1024 * 1024 * 1024     # 1 GB
MAX_GPX_BYTES = 20 * 1024 * 1024         # 20 MB
CHUNK_SIZE = 1024 * 1024                 # 1 MB streaming chunks

# BGR colors matching UrbanRoad Precision GIS palette
CLASS_BGR = {
    0: (235, 99, 37),    # longitudinal_crack (#2563EB)
    1: (6, 119, 217),    # transverse_crack (#D97706)
    2: (178, 145, 8),    # alligator_crack (#0891B2)
    3: (38, 38, 220),    # pothole (#DC2626)
}

router = APIRouter(prefix="/inspections", tags=["Road Inspections"])


# ---------------------------------------------------------------------------
# Helpers & Schema Setup
# ---------------------------------------------------------------------------

def _now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _ph() -> str:
    return "%s" if is_postgres() else "?"


def _safe_filename(name: str | None, fallback: str = "upload.bin") -> str:
    base = Path(name or fallback).name
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("._")
    return cleaned or fallback


def _ensure_inspection_tables(db) -> None:
    """Create dedicated inspection workflow tables if they do not exist."""
    stmts = [
        """CREATE TABLE IF NOT EXISTS inspections (
            inspection_id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            corridor_id TEXT,
            inspection_date TEXT NOT NULL,
            status TEXT NOT NULL,
            progress_pct INTEGER NOT NULL DEFAULT 0,
            status_message TEXT,
            error_message TEXT,
            has_gpx INTEGER NOT NULL DEFAULT 0,
            gpx_path TEXT,
            manual_lat REAL,
            manual_lon REAL,
            gps_note TEXT,
            total_files INTEGER NOT NULL DEFAULT 0,
            total_frames INTEGER NOT NULL DEFAULT 0,
            processed_frames INTEGER NOT NULL DEFAULT 0,
            total_detections INTEGER NOT NULL DEFAULT 0,
            geotagged_detections INTEGER NOT NULL DEFAULT 0,
            ungeotagged_detections INTEGER NOT NULL DEFAULT 0,
            survey_id INTEGER,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            completed_at TEXT
        )""",
        """CREATE TABLE IF NOT EXISTS inspection_files (
            file_id TEXT PRIMARY KEY,
            inspection_id TEXT NOT NULL,
            original_filename TEXT NOT NULL,
            safe_filename TEXT NOT NULL,
            file_kind TEXT NOT NULL,
            content_type TEXT,
            size_bytes INTEGER NOT NULL,
            storage_path TEXT NOT NULL,
            created_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS inspection_frames (
            frame_id TEXT PRIMARY KEY,
            inspection_id TEXT NOT NULL,
            file_id TEXT NOT NULL,
            frame_index INTEGER NOT NULL,
            t_s REAL,
            captured_at TEXT,
            image_width INTEGER,
            image_height INTEGER,
            gps_tagged INTEGER NOT NULL DEFAULT 0,
            gps_source TEXT NOT NULL,
            lat REAL,
            lon REAL,
            segment_id TEXT,
            segment_distance_m REAL,
            segment_confidence TEXT,
            original_path TEXT NOT NULL,
            annotated_path TEXT,
            inference_ms REAL,
            num_detections INTEGER NOT NULL DEFAULT 0,
            schema_json TEXT
        )""",
        """CREATE TABLE IF NOT EXISTS inspection_detections (
            detection_id TEXT PRIMARY KEY,
            inspection_id TEXT NOT NULL,
            frame_id TEXT NOT NULL,
            class_id INTEGER NOT NULL,
            class_code TEXT NOT NULL,
            class_name TEXT NOT NULL,
            confidence REAL NOT NULL,
            x_min REAL NOT NULL,
            y_min REAL NOT NULL,
            x_max REAL NOT NULL,
            y_max REAL NOT NULL,
            area_ratio REAL NOT NULL,
            model_version TEXT NOT NULL,
            gps_tagged INTEGER NOT NULL DEFAULT 0,
            lat REAL,
            lon REAL,
            segment_id TEXT
        )""",
    ]
    for sql in stmts:
        db.execute(sql)


def _to_storage_ref(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(ROOT.resolve()))
    except ValueError:
        return str(path.resolve())


def _from_storage_ref(ref: str) -> Path:
    p = Path(ref)
    return p if p.is_absolute() else (ROOT / p)


def _media_url(rel_path: str | None) -> str | None:
    if not rel_path:
        return None
    return "/api/inspections/media?path=" + quote(rel_path, safe="")


def _classify_upload(filename: str | None, content_type: str | None) -> tuple[str, str]:
    ext = Path(filename or "").suffix.lower()
    if ext in IMAGE_EXTS:
        if content_type and not (
            content_type.startswith("image/") or content_type == "application/octet-stream"
        ):
            raise HTTPException(400, f"Invalid content type '{content_type}' for image '{filename}'.")
        return "image", ext
    if ext in VIDEO_EXTS:
        if content_type and not (
            content_type.startswith("video/") or content_type == "application/octet-stream"
        ):
            raise HTTPException(400, f"Invalid content type '{content_type}' for video '{filename}'.")
        return "video", ext
    if ext in GPX_EXTS:
        return "gpx", ext
    raise HTTPException(
        400,
        f"Unsupported file type '{ext or 'unknown'}' for '{filename}'. "
        "Allowed: images (.jpg, .jpeg, .png), videos (.mp4, .mov, .avi), GPX (.gpx).",
    )


async def _stream_upload_to_disk(upload: UploadFile, dest: Path, max_bytes: int) -> int:
    dest.parent.mkdir(parents=True, exist_ok=True)
    total = 0
    try:
        with dest.open("wb") as out:
            while True:
                chunk = await upload.read(CHUNK_SIZE)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise HTTPException(
                        413,
                        f"File '{upload.filename}' exceeds maximum allowed size "
                        f"({max_bytes // (1024 * 1024)} MB).",
                    )
                out.write(chunk)
    except HTTPException:
        dest.unlink(missing_ok=True)
        raise
    except Exception as exc:
        dest.unlink(missing_ok=True)
        raise HTTPException(500, f"Failed writing '{upload.filename}': {exc}")

    if total == 0:
        dest.unlink(missing_ok=True)
        raise HTTPException(400, f"Uploaded file '{upload.filename}' is empty.")
    return total


def _extract_exif_gps(image_path: Path) -> tuple[float, float] | None:
    """Return (lat, lon) from JPEG EXIF GPSInfo if present, else None."""
    try:
        from PIL import ExifTags, Image

        with Image.open(image_path) as im:
            exif = im.getexif()
            if not exif:
                return None
            gps_ifd = None
            for tag_id, val in exif.items():
                if ExifTags.TAGS.get(tag_id) == "GPSInfo":
                    gps_ifd = exif.get_ifd(tag_id)
                    break
            if not gps_ifd:
                return None
            gps = {ExifTags.GPSTAGS.get(k, k): v for k, v in gps_ifd.items()}
            if not all(k in gps for k in ("GPSLatitude", "GPSLatitudeRef", "GPSLongitude", "GPSLongitudeRef")):
                return None

            def _to_deg(dms) -> float:
                return float(dms[0]) + float(dms[1]) / 60.0 + float(dms[2]) / 3600.0

            lat = _to_deg(gps["GPSLatitude"])
            if str(gps["GPSLatitudeRef"]).upper() == "S":
                lat = -lat
            lon = _to_deg(gps["GPSLongitude"])
            if str(gps["GPSLongitudeRef"]).upper() == "W":
                lon = -lon
            if -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0:
                return round(lat, 7), round(lon, 7)
    except Exception:
        return None
    return None


def _draw_annotated_image(src_path: Path, dst_path: Path, detections: list[dict[str, Any]]) -> None:
    img = cv2.imread(str(src_path))
    if img is None:
        raise ValueError(f"OpenCV could not read image: {src_path}")
    for d in detections:
        cid = int(d["class_id"])
        color = CLASS_BGR.get(cid, (255, 255, 255))
        x1, y1, x2, y2 = int(d["x_min"]), int(d["y_min"]), int(d["x_max"]), int(d["y_max"])
        cv2.rectangle(img, (x1, y1), (x2, y2), color, 2)
        label = f"{d['class_code']} {d['class_name']} {d['confidence']:.2f}"
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 2)
        top = max(0, y1 - th - 8)
        cv2.rectangle(img, (x1, top), (x1 + tw + 8, max(top + th + 6, y1)), color, -1)
        cv2.putText(
            img,
            label,
            (x1 + 4, max(th + 3, y1 - 4)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            (255, 255, 255),
            2,
            cv2.LINE_AA,
        )
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(dst_path), img, [cv2.IMWRITE_JPEG_QUALITY, 92])


def _load_segments_for_matching(db, corridor_id: str | None) -> list[dict[str, Any]]:
    if is_postgres():
        rows = db.fetch_all(
            "SELECT segment_id, corridor_id, ST_AsText(geom) AS geom_wkt FROM road_segments"
        )
    else:
        rows = db.fetch_all(
            "SELECT segment_id, corridor_id, geom_wkt FROM road_segments"
        )
    if rows:
        if corridor_id:
            filtered = [r for r in rows if r.get("corridor_id") == corridor_id]
            if filtered:
                return filtered
        return rows

    # Read-only fallback to roads_real.db segments if active DB has none seeded
    if REAL_DB_PATH.exists():
        con = sqlite3.connect(str(REAL_DB_PATH))
        con.row_factory = sqlite3.Row
        try:
            real_rows = [
                dict(r)
                for r in con.execute(
                    "SELECT segment_id, corridor_id, geom_wkt FROM road_segments"
                ).fetchall()
            ]
            if corridor_id:
                filtered = [r for r in real_rows if r.get("corridor_id") == corridor_id]
                if filtered:
                    return filtered
            return real_rows
        finally:
            con.close()
    return []


def _interpolate_gpx(
    gpx_points: list[GpsPoint],
    t_s: float | None,
) -> tuple[float | None, float | None, str | None]:
    """Interpolate (lat, lon, captured_at_iso) along GPX points for timestamp offset t_s.

    Returns (None, None, None) if interpolation is not possible without fabrication.
    """
    if not gpx_points:
        return None, None, None

    if len(gpx_points) == 1:
        pt = gpx_points[0]
        ts = pt.timestamp.strftime("%Y-%m-%dT%H:%M:%SZ") if pt.timestamp else None
        return round(pt.lat, 7), round(pt.lon, 7), ts

    timed = [p for p in gpx_points if p.timestamp is not None]
    if len(timed) < 2 or t_s is None:
        return None, None, None

    t0 = timed[0].timestamp.timestamp()
    target = t0 + t_s
    times = np.array([p.timestamp.timestamp() for p in timed], dtype=float)
    if target < times[0] or target > times[-1]:
        return None, None, None

    lats = np.array([p.lat for p in timed], dtype=float)
    lons = np.array([p.lon for p in timed], dtype=float)
    lat = float(np.interp(target, times, lats))
    lon = float(np.interp(target, times, lons))
    cap_iso = dt.datetime.fromtimestamp(target, tz=dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return round(lat, 7), round(lon, 7), cap_iso


def _extract_video_frames(
    video_path: Path,
    frames_dir: Path,
    file_id: str,
    sample_interval_s: float = 1.0,
) -> list[tuple[Path, float]]:
    """Extract frames from video using OpenCV, preserving timestamps (in seconds)."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError(f"Could not open video file '{video_path.name}' with OpenCV.")

    extracted: list[tuple[Path, float]] = []
    try:
        fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
        next_sec = 0.0
        raw_idx = 0
        out_idx = 0

        while True:
            ok, frame = cap.read()
            if not ok:
                break
            pos_msec = cap.get(cv2.CAP_PROP_POS_MSEC)
            pos_s = (pos_msec / 1000.0) if pos_msec > 0 else (raw_idx / fps if fps > 0 else 0.0)
            raw_idx += 1

            if out_idx == 0 or pos_s >= next_sec:
                out_path = frames_dir / f"{file_id}_f{out_idx:04d}.jpg"
                cv2.imwrite(str(out_path), frame, [cv2.IMWRITE_JPEG_QUALITY, 90])
                extracted.append((out_path, round(float(pos_s), 2)))
                out_idx += 1
                next_sec = pos_s + sample_interval_s
    finally:
        cap.release()

    if not extracted:
        raise ValueError(f"No readable video frames found in '{video_path.name}'.")
    return extracted


# ---------------------------------------------------------------------------
# Request / Response Models
# ---------------------------------------------------------------------------

class CreateInspectionRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    corridor_id: str | None = Field(default=None, max_length=80)
    inspection_date: str = Field(
        default_factory=lambda: dt.date.today().isoformat(),
        pattern=r"^\d{4}-\d{2}-\d{2}$",
    )
    manual_lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    manual_lon: float | None = Field(default=None, ge=-180.0, le=180.0)
    gps_note: str | None = Field(default=None, max_length=300)


# ---------------------------------------------------------------------------
# Background Processing Pipeline
# ---------------------------------------------------------------------------

def _update_status(
    db,
    inspection_id: str,
    *,
    status: str,
    progress_pct: int,
    message: str,
    error_message: str | None = None,
    **extra: Any,
) -> None:
    p = _ph()
    fields = {
        "status": status,
        "progress_pct": progress_pct,
        "status_message": message,
        "error_message": error_message,
        "updated_at": _now_iso(),
        **extra,
    }
    assigns = ", ".join(f"{k} = {p}" for k in fields.keys())
    vals = list(fields.values()) + [inspection_id]
    db.execute(f"UPDATE inspections SET {assigns} WHERE inspection_id = {p}", tuple(vals))


def _process_inspection(inspection_id: str) -> None:
    """Execute frame extraction, GPS matching, YOLOv8 inference, and DB persistence."""
    db = get_db()
    p = _ph()
    try:
        _ensure_inspection_tables(db)
        insp = db.fetch_one(
            f"SELECT * FROM inspections WHERE inspection_id = {p}", (inspection_id,)
        )
        if not insp:
            return

        _update_status(
            db,
            inspection_id,
            status="processing",
            progress_pct=5,
            message="Preparing uploaded media and GPX track...",
        )

        files = db.fetch_all(
            f"SELECT * FROM inspection_files WHERE inspection_id = {p} ORDER BY created_at",
            (inspection_id,),
        )
        media_files = [f for f in files if f["file_kind"] in ("image", "video")]
        if not media_files:
            raise ValueError("No image or video files uploaded for this inspection.")

        gpx_points: list[GpsPoint] = []
        if insp.get("gpx_path"):
            gpx_file = _from_storage_ref(insp["gpx_path"])
            if gpx_file.exists():
                gpx_points = parse_gpx(gpx_file)

        insp_dir = INSPECTIONS_DIR / inspection_id
        frames_dir = insp_dir / "frames"
        annotated_dir = insp_dir / "annotated"
        frames_dir.mkdir(parents=True, exist_ok=True)
        annotated_dir.mkdir(parents=True, exist_ok=True)

        # Clear prior outputs if re-run
        db.execute(f"DELETE FROM inspection_detections WHERE inspection_id = {p}", (inspection_id,))
        db.execute(f"DELETE FROM inspection_frames WHERE inspection_id = {p}", (inspection_id,))

        # Stage 1: Collect frames (videos -> OpenCV frame extraction; images -> copy/reference)
        work_items: list[dict[str, Any]] = []
        for idx, mf in enumerate(media_files):
            src_path = _from_storage_ref(mf["storage_path"])
            if mf["file_kind"] == "video":
                _update_status(
                    db,
                    inspection_id,
                    status="processing",
                    progress_pct=min(25, 8 + idx * 5),
                    message=f"Extracting frames from video {mf['original_filename']}...",
                )
                vid_frames = _extract_video_frames(src_path, frames_dir, mf["file_id"])
                for f_idx, (f_path, t_s) in enumerate(vid_frames):
                    work_items.append({
                        "file_id": mf["file_id"],
                        "frame_index": f_idx,
                        "t_s": t_s,
                        "frame_path": f_path,
                        "is_video": True,
                    })
            else:
                frame_copy = frames_dir / f"{mf['file_id']}_img{src_path.suffix.lower()}"
                shutil.copy2(src_path, frame_copy)
                work_items.append({
                    "file_id": mf["file_id"],
                    "frame_index": 0,
                    "t_s": None,
                    "frame_path": frame_copy,
                    "is_video": False,
                })

        total_frames = len(work_items)
        _update_status(
            db,
            inspection_id,
            status="processing",
            progress_pct=30,
            message=f"Running YOLOv8s inference across {total_frames} frame(s)...",
            total_frames=total_frames,
            processed_frames=0,
        )

        segments = _load_segments_for_matching(db, insp.get("corridor_id"))
        manual_lat = insp.get("manual_lat")
        manual_lon = insp.get("manual_lon")

        # Prepare core survey row for geotagged frames (only inserted when >=1 geotagged frame exists)
        core_survey_id: int | None = None
        total_dets = 0
        geo_dets = 0
        ungeo_dets = 0

        for step_idx, item in enumerate(work_items, start=1):
            frame_path: Path = item["frame_path"]
            frame_id = f"{inspection_id}_{item['file_id']}_{item['frame_index']:04d}"
            t_s = item["t_s"]

            # Determine real GPS without fabrication
            lat: float | None = None
            lon: float | None = None
            captured_at: str | None = None
            gps_source = "none"

            if item["is_video"] and gpx_points:
                lat, lon, captured_at = _interpolate_gpx(gpx_points, t_s)
                if lat is not None and lon is not None:
                    gps_source = "gpx_interpolated"
            elif not item["is_video"]:
                exif_coords = _extract_exif_gps(frame_path)
                if exif_coords is not None:
                    lat, lon = exif_coords
                    gps_source = "exif_gps"
                elif len(gpx_points) == 1:
                    lat = round(gpx_points[0].lat, 7)
                    lon = round(gpx_points[0].lon, 7)
                    if gpx_points[0].timestamp:
                        captured_at = gpx_points[0].timestamp.strftime("%Y-%m-%dT%H:%M:%SZ")
                    gps_source = "gpx_point"

            if lat is None and lon is None and manual_lat is not None and manual_lon is not None:
                lat = round(float(manual_lat), 7)
                lon = round(float(manual_lon), 7)
                gps_source = "manual_metadata"

            if captured_at is None:
                if t_s is not None:
                    base_dt = dt.datetime.strptime(insp["inspection_date"], "%Y-%m-%d").replace(
                        tzinfo=dt.timezone.utc
                    )
                    captured_at = (base_dt + dt.timedelta(seconds=float(t_s))).strftime(
                        "%Y-%m-%dT%H:%M:%SZ"
                    )
                else:
                    captured_at = f"{insp['inspection_date']}T00:00:00Z"

            gps_tagged = 1 if (lat is not None and lon is not None) else 0

            # Match nearest road segment if geotagged
            seg_id: str | None = None
            seg_dist: float | None = None
            seg_conf: str | None = None
            if gps_tagged and segments:
                m = match_to_segment(lat, lon, segments, max_distance_m=50.0)
                if m.segment_id != "UNMATCHED":
                    seg_id = m.segment_id
                    seg_dist = m.distance_m
                    seg_conf = m.confidence

            # Run existing YOLOv8s Schema 1.0 inference
            result = run_inference(
                str(frame_path),
                image_id=frame_id,
                conf_threshold=DEFAULT_CONF,
                weights=DEFAULT_WEIGHTS,
                model_version=DEFAULT_MODEL_VERSION,
                device="cpu",
            )

            ann_path = annotated_dir / f"{frame_id}_annotated.jpg"
            _draw_annotated_image(frame_path, ann_path, result["detections"])

            orig_rel = _to_storage_ref(frame_path)
            ann_rel = _to_storage_ref(ann_path)

            db.execute(
                f"""INSERT INTO inspection_frames (
                    frame_id, inspection_id, file_id, frame_index, t_s, captured_at,
                    image_width, image_height, gps_tagged, gps_source, lat, lon,
                    segment_id, segment_distance_m, segment_confidence,
                    original_path, annotated_path, inference_ms, num_detections, schema_json
                ) VALUES ({', '.join([p] * 20)})""",
                (
                    frame_id,
                    inspection_id,
                    item["file_id"],
                    item["frame_index"],
                    t_s,
                    captured_at,
                    result["image_width"],
                    result["image_height"],
                    gps_tagged,
                    gps_source,
                    lat,
                    lon,
                    seg_id,
                    seg_dist,
                    seg_conf,
                    orig_rel,
                    ann_rel,
                    result["inference_ms"],
                    result["num_detections"],
                    json.dumps(result),
                ),
            )

            # Save detections in inspection_detections
            for det_idx, d in enumerate(result["detections"], start=1):
                det_id = f"{frame_id}_D{det_idx:03d}"
                db.execute(
                    f"""INSERT INTO inspection_detections (
                        detection_id, inspection_id, frame_id, class_id, class_code,
                        class_name, confidence, x_min, y_min, x_max, y_max, area_ratio,
                        model_version, gps_tagged, lat, lon, segment_id
                    ) VALUES ({', '.join([p] * 17)})""",
                    (
                        det_id,
                        inspection_id,
                        frame_id,
                        d["class_id"],
                        d["class_code"],
                        d["class_name"],
                        d["confidence"],
                        d["x_min"],
                        d["y_min"],
                        d["x_max"],
                        d["y_max"],
                        d["area_ratio"],
                        d["model_version"],
                        gps_tagged,
                        lat,
                        lon,
                        seg_id,
                    ),
                )

            n_frame_dets = result["num_detections"]
            total_dets += n_frame_dets
            if gps_tagged:
                geo_dets += n_frame_dets
            else:
                ungeo_dets += n_frame_dets

            # Persist geotagged frames + detections into core images/damage_detections tables
            if gps_tagged and lat is not None and lon is not None:
                if core_survey_id is None:
                    cid = insp.get("corridor_id") or "UPLOAD_CORRIDOR"
                    existing_corridor = db.fetch_one(
                        f"SELECT corridor_id FROM corridors WHERE corridor_id = {p}", (cid,)
                    )
                    if not existing_corridor:
                        db.execute(
                            f"INSERT INTO corridors (corridor_id, name, notes, data_source) VALUES ({p}, {p}, {p}, 'real')",
                            (cid, f"Uploaded Inspection Corridor ({cid})", "Created by Road Inspection upload"),
                        )
                    video_label = f"{inspection_id} ({insp['name']})"
                    db.execute(
                        f"""INSERT INTO surveys (corridor_id, survey_date, video_file, notes, data_source)
                            VALUES ({p}, {p}, {p}, {p}, 'real')""",
                        (cid, insp["inspection_date"], video_label, insp.get("gps_note") or "Uploaded inspection"),
                    )
                    srv_row = db.fetch_one(
                        f"SELECT survey_id FROM surveys WHERE corridor_id = {p} AND video_file = {p} ORDER BY survey_id DESC LIMIT 1",
                        (cid, video_label),
                    )
                    core_survey_id = srv_row["survey_id"] if srv_row else None

                if core_survey_id is not None:
                    # Only attach segment_id if that segment_id exists in the active DB's road_segments table
                    db_seg = None
                    if seg_id:
                        found_seg = db.fetch_one(
                            f"SELECT segment_id FROM road_segments WHERE segment_id = {p}", (seg_id,)
                        )
                        if found_seg:
                            db_seg = seg_id

                    if is_postgres():
                        db.execute(
                            """INSERT INTO images (image_id, survey_id, segment_id, captured_at, lat, lon, geom, file_path)
                               VALUES (%s, %s, %s, %s, %s, %s, ST_SetSRID(ST_MakePoint(%s, %s), 4326), %s)
                               ON CONFLICT (image_id) DO NOTHING""",
                            (frame_id, core_survey_id, db_seg, captured_at, lat, lon, lon, lat, orig_rel),
                        )
                    else:
                        db.execute(
                            """INSERT OR IGNORE INTO images (
                                   image_id, survey_id, segment_id, captured_at, lat, lon, file_path, data_source
                               ) VALUES (?, ?, ?, ?, ?, ?, ?, 'real')""",
                            (frame_id, core_survey_id, db_seg, captured_at, lat, lon, orig_rel),
                        )

                    for row in to_db_rows(result):
                        db.execute(
                            f"""INSERT INTO damage_detections (
                                    image_id, class_id, confidence, x_min, y_min, x_max, y_max,
                                    area_ratio, model_version, data_source
                                ) VALUES ({', '.join([p] * 9)}, 'real')""",
                            (
                                row["image_id"],
                                row["class_id"],
                                row["confidence"],
                                row["x_min"],
                                row["y_min"],
                                row["x_max"],
                                row["y_max"],
                                row["area_ratio"],
                                row["model_version"],
                            ),
                        )

            pct = 30 + int((step_idx / max(total_frames, 1)) * 65)
            _update_status(
                db,
                inspection_id,
                status="processing",
                progress_pct=min(95, pct),
                message=f"Processed frame {step_idx} of {total_frames}...",
                processed_frames=step_idx,
                total_detections=total_dets,
                geotagged_detections=geo_dets,
                ungeotagged_detections=ungeo_dets,
                survey_id=core_survey_id,
            )

        _update_status(
            db,
            inspection_id,
            status="completed",
            progress_pct=100,
            message=f"Completed: {total_frames} frame(s), {total_dets} detection(s).",
            processed_frames=total_frames,
            total_detections=total_dets,
            geotagged_detections=geo_dets,
            ungeotagged_detections=ungeo_dets,
            survey_id=core_survey_id,
            completed_at=_now_iso(),
        )
    except Exception as exc:
        try:
            _update_status(
                db,
                inspection_id,
                status="failed",
                progress_pct=100,
                message="Inspection processing failed.",
                error_message=str(exc),
            )
        except Exception:
            pass
    finally:
        db.close()


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.get("/corridors")
def list_available_corridors():
    """Return available corridors from active DB and roads_real.db for upload selection."""
    db = get_db()
    try:
        rows = db.fetch_all("SELECT corridor_id, name FROM corridors ORDER BY corridor_id")
    finally:
        db.close()

    seen = {r["corridor_id"]: r for r in rows}
    if REAL_DB_PATH.exists():
        con = sqlite3.connect(str(REAL_DB_PATH))
        con.row_factory = sqlite3.Row
        try:
            for r in con.execute("SELECT corridor_id, name FROM corridors").fetchall():
                if r["corridor_id"] not in seen:
                    seen[r["corridor_id"]] = dict(r)
        finally:
            con.close()
    return {"items": list(seen.values())}


@router.get("")
def list_inspections():
    """List created and completed inspections ordered newest first."""
    db = get_db()
    try:
        _ensure_inspection_tables(db)
        rows = db.fetch_all(
            "SELECT * FROM inspections ORDER BY created_at DESC LIMIT 50"
        )
        return {"items": rows}
    finally:
        db.close()


@router.post("", status_code=201)
def create_inspection(payload: CreateInspectionRequest):
    """Create a new road inspection record."""
    if (payload.manual_lat is None) != (payload.manual_lon is None):
        raise HTTPException(
            400,
            "Provide both manual_lat and manual_lon together, or leave both empty.",
        )

    inspection_id = f"INSP-{dt.datetime.now(dt.timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
    now = _now_iso()
    p = _ph()

    db = get_db()
    try:
        _ensure_inspection_tables(db)
        db.execute(
            f"""INSERT INTO inspections (
                inspection_id, name, corridor_id, inspection_date, status,
                progress_pct, status_message, manual_lat, manual_lon, gps_note,
                created_at, updated_at
            ) VALUES ({', '.join([p] * 12)})""",
            (
                inspection_id,
                payload.name.strip(),
                (payload.corridor_id or "").strip() or None,
                payload.inspection_date,
                "created",
                0,
                "Inspection created. Upload road images, videos, and optional GPX.",
                payload.manual_lat,
                payload.manual_lon,
                payload.gps_note,
                now,
                now,
            ),
        )
        return db.fetch_one(
            f"SELECT * FROM inspections WHERE inspection_id = {p}", (inspection_id,)
        )
    finally:
        db.close()


@router.post("/{inspection_id}/files")
async def upload_inspection_files(
    inspection_id: str,
    files: list[UploadFile] = File(default=[]),
    gpx_file: UploadFile | None = File(default=None),
):
    """Upload media files (images/videos) and optional GPX file via streaming to disk."""
    if not files and gpx_file is None:
        raise HTTPException(400, "No files provided for upload.")

    p = _ph()
    db = get_db()
    try:
        _ensure_inspection_tables(db)
        insp = db.fetch_one(
            f"SELECT * FROM inspections WHERE inspection_id = {p}", (inspection_id,)
        )
        if not insp:
            raise HTTPException(404, f"Inspection '{inspection_id}' not found.")
        if insp["status"] in ("queued", "processing"):
            raise HTTPException(409, "Cannot upload files while inspection is processing.")

        insp_dir = INSPECTIONS_DIR / inspection_id
        uploads_dir = insp_dir / "uploads"
        gpx_dir = insp_dir / "gpx"

        uploaded_records = []
        gpx_rel_path: str | None = insp.get("gpx_path")
        has_gpx = bool(insp.get("has_gpx"))

        if gpx_file is not None:
            kind, ext = _classify_upload(gpx_file.filename, gpx_file.content_type)
            if kind != "gpx":
                raise HTTPException(400, "gpx_file must have a .gpx extension.")
            file_id = f"F-{uuid.uuid4().hex[:8].upper()}"
            safe_name = f"{file_id}_{_safe_filename(gpx_file.filename, 'track.gpx')}"
            dest = gpx_dir / safe_name
            size_bytes = await _stream_upload_to_disk(gpx_file, dest, MAX_GPX_BYTES)
            try:
                pts = parse_gpx(dest)
                if not pts:
                    raise ValueError("GPX file contains 0 trackpoints.")
            except Exception as exc:
                dest.unlink(missing_ok=True)
                raise HTTPException(400, f"Invalid GPX track file: {exc}")

            gpx_rel_path = _to_storage_ref(dest)
            has_gpx = True
            now = _now_iso()
            db.execute(
                f"""INSERT INTO inspection_files (
                    file_id, inspection_id, original_filename, safe_filename,
                    file_kind, content_type, size_bytes, storage_path, created_at
                ) VALUES ({', '.join([p] * 9)})""",
                (
                    file_id,
                    inspection_id,
                    gpx_file.filename or safe_name,
                    safe_name,
                    "gpx",
                    gpx_file.content_type,
                    size_bytes,
                    gpx_rel_path,
                    now,
                ),
            )
            uploaded_records.append({
                "file_id": file_id,
                "original_filename": gpx_file.filename or safe_name,
                "file_kind": "gpx",
                "size_bytes": size_bytes,
                "url": None,
            })

        for uf in files:
            kind, ext = _classify_upload(uf.filename, uf.content_type)
            file_id = f"F-{uuid.uuid4().hex[:8].upper()}"
            safe_name = f"{file_id}_{_safe_filename(uf.filename, f'file{ext}')}"
            if kind == "gpx":
                dest = gpx_dir / safe_name
                size_bytes = await _stream_upload_to_disk(uf, dest, MAX_GPX_BYTES)
                try:
                    pts = parse_gpx(dest)
                    if not pts:
                        raise ValueError("GPX file contains 0 trackpoints.")
                except Exception as exc:
                    dest.unlink(missing_ok=True)
                    raise HTTPException(400, f"Invalid GPX track file: {exc}")
                gpx_rel_path = _to_storage_ref(dest)
                has_gpx = True
            else:
                max_sz = MAX_VIDEO_BYTES if kind == "video" else MAX_IMAGE_BYTES
                dest = uploads_dir / safe_name
                size_bytes = await _stream_upload_to_disk(uf, dest, max_sz)

            rel_path = _to_storage_ref(dest)
            now = _now_iso()
            db.execute(
                f"""INSERT INTO inspection_files (
                    file_id, inspection_id, original_filename, safe_filename,
                    file_kind, content_type, size_bytes, storage_path, created_at
                ) VALUES ({', '.join([p] * 9)})""",
                (
                    file_id,
                    inspection_id,
                    uf.filename or safe_name,
                    safe_name,
                    kind,
                    uf.content_type,
                    size_bytes,
                    rel_path,
                    now,
                ),
            )
            uploaded_records.append({
                "file_id": file_id,
                "original_filename": uf.filename or safe_name,
                "file_kind": kind,
                "size_bytes": size_bytes,
                "url": _media_url(rel_path) if kind == "image" else None,
            })

        count_row = db.fetch_one(
            f"SELECT COUNT(*) AS n FROM inspection_files WHERE inspection_id = {p} AND file_kind IN ('image', 'video')",
            (inspection_id,),
        )
        total_media = count_row["n"] if count_row else 0
        db.execute(
            f"""UPDATE inspections
                SET total_files = {p}, has_gpx = {p}, gpx_path = {p}, updated_at = {p}
                WHERE inspection_id = {p}""",
            (total_media, 1 if has_gpx else 0, gpx_rel_path, _now_iso(), inspection_id),
        )

        return {
            "inspection_id": inspection_id,
            "uploaded": uploaded_records,
            "total_files": total_media,
            "has_gpx": has_gpx,
        }
    finally:
        db.close()


@router.delete("/{inspection_id}/files/{file_id}")
def delete_inspection_file(inspection_id: str, file_id: str):
    """Remove a staged file before processing starts."""
    p = _ph()
    db = get_db()
    try:
        _ensure_inspection_tables(db)
        insp = db.fetch_one(
            f"SELECT * FROM inspections WHERE inspection_id = {p}", (inspection_id,)
        )
        if not insp:
            raise HTTPException(404, "Inspection not found.")
        if insp["status"] in ("queued", "processing"):
            raise HTTPException(409, "Cannot remove files while inspection is processing.")

        f_row = db.fetch_one(
            f"SELECT * FROM inspection_files WHERE inspection_id = {p} AND file_id = {p}",
            (inspection_id, file_id),
        )
        if not f_row:
            raise HTTPException(404, "File not found.")

        target = _from_storage_ref(f_row["storage_path"]).resolve()
        try:
            target.relative_to(INSPECTIONS_DIR.resolve())
            target.unlink(missing_ok=True)
        except ValueError:
            pass

        db.execute(f"DELETE FROM inspection_files WHERE file_id = {p}", (file_id,))
        count_row = db.fetch_one(
            f"SELECT COUNT(*) AS n FROM inspection_files WHERE inspection_id = {p} AND file_kind IN ('image', 'video')",
            (inspection_id,),
        )
        total_media = count_row["n"] if count_row else 0
        if f_row["file_kind"] == "gpx":
            db.execute(
                f"UPDATE inspections SET total_files = {p}, has_gpx = 0, gpx_path = NULL, updated_at = {p} WHERE inspection_id = {p}",
                (total_media, _now_iso(), inspection_id),
            )
        else:
            db.execute(
                f"UPDATE inspections SET total_files = {p}, updated_at = {p} WHERE inspection_id = {p}",
                (total_media, _now_iso(), inspection_id),
            )
        return {"deleted": file_id, "total_files": total_media}
    finally:
        db.close()


@router.post("/{inspection_id}/start")
def start_inspection(inspection_id: str, background_tasks: BackgroundTasks):
    """Queue and execute frame extraction, GPS matching, and YOLOv8s inference."""
    p = _ph()
    db = get_db()
    try:
        _ensure_inspection_tables(db)
        insp = db.fetch_one(
            f"SELECT * FROM inspections WHERE inspection_id = {p}", (inspection_id,)
        )
        if not insp:
            raise HTTPException(404, f"Inspection '{inspection_id}' not found.")
        if insp["status"] in ("queued", "processing"):
            return {"inspection_id": inspection_id, "status": insp["status"]}

        media_count_row = db.fetch_one(
            f"SELECT COUNT(*) AS n FROM inspection_files WHERE inspection_id = {p} AND file_kind IN ('image', 'video')",
            (inspection_id,),
        )
        if not media_count_row or media_count_row["n"] == 0:
            raise HTTPException(400, "Upload at least one image or video before starting inspection.")

        if not Path(DEFAULT_WEIGHTS).exists():
            raise HTTPException(
                503,
                f"Model weights not found at {DEFAULT_WEIGHTS}. "
                "Run 'dvc pull models/yolov8s_blr_rdd_ft.pt.dvc'.",
            )

        _update_status(
            db,
            inspection_id,
            status="queued",
            progress_pct=1,
            message="Queued for frame extraction and YOLOv8s inference...",
            error_message=None,
        )
    finally:
        db.close()

    background_tasks.add_task(_process_inspection, inspection_id)
    return {"inspection_id": inspection_id, "status": "queued"}


@router.get("/media")
def serve_inspection_media(path: str = Query(...)):
    """Serve stored inspection original or annotated images safely."""
    candidate = _from_storage_ref(path).resolve()
    try:
        candidate.relative_to(INSPECTIONS_DIR.resolve())
    except ValueError:
        raise HTTPException(403, "Access outside inspections directory denied.")

    if candidate.suffix.lower() not in IMAGE_EXTS:
        raise HTTPException(400, "Unsupported media format.")
    if not candidate.is_file():
        raise HTTPException(404, "Media file not found.")
    return FileResponse(candidate)


@router.get("/{inspection_id}/status")
def inspection_status(inspection_id: str):
    """Return current processing status and progress counts."""
    p = _ph()
    db = get_db()
    try:
        _ensure_inspection_tables(db)
        row = db.fetch_one(
            f"""SELECT inspection_id, name, corridor_id, inspection_date, status,
                       progress_pct, status_message, error_message, has_gpx,
                       manual_lat, manual_lon, total_files, total_frames,
                       processed_frames, total_detections, geotagged_detections,
                       ungeotagged_detections, survey_id, created_at, updated_at, completed_at
                FROM inspections WHERE inspection_id = {p}""",
            (inspection_id,),
        )
        if not row:
            raise HTTPException(404, f"Inspection '{inspection_id}' not found.")
        return row
    finally:
        db.close()


@router.get("/{inspection_id}/results")
def inspection_results(inspection_id: str):
    """Return full inspection results, frames, Schema 1.0 detections, and summaries."""
    p = _ph()
    db = get_db()
    try:
        _ensure_inspection_tables(db)
        insp = db.fetch_one(
            f"SELECT * FROM inspections WHERE inspection_id = {p}", (inspection_id,)
        )
        if not insp:
            raise HTTPException(404, f"Inspection '{inspection_id}' not found.")

        files = db.fetch_all(
            f"SELECT * FROM inspection_files WHERE inspection_id = {p} ORDER BY created_at",
            (inspection_id,),
        )
        frames_raw = db.fetch_all(
            f"SELECT * FROM inspection_frames WHERE inspection_id = {p} ORDER BY frame_id",
            (inspection_id,),
        )
        dets_raw = db.fetch_all(
            f"SELECT * FROM inspection_detections WHERE inspection_id = {p} ORDER BY confidence DESC",
            (inspection_id,),
        )

        # Build frame lookup for attaching clip/original/annotated URLs onto detections
        frame_map: dict[str, dict[str, Any]] = {}
        frames = []
        segment_counts: Counter[str] = Counter()

        for fr in frames_raw:
            schema = json.loads(fr["schema_json"]) if fr.get("schema_json") else None
            item = {
                "frame_id": fr["frame_id"],
                "file_id": fr["file_id"],
                "frame_index": fr["frame_index"],
                "t_s": fr["t_s"],
                "captured_at": fr["captured_at"],
                "image_width": fr["image_width"],
                "image_height": fr["image_height"],
                "gps_tagged": bool(fr["gps_tagged"]),
                "gps_source": fr["gps_source"],
                "lat": fr["lat"],
                "lon": fr["lon"],
                "segment_id": fr["segment_id"],
                "segment_distance_m": fr["segment_distance_m"],
                "segment_confidence": fr["segment_confidence"],
                "original_url": _media_url(fr["original_path"]),
                "annotated_url": _media_url(fr["annotated_path"]),
                "inference_ms": fr["inference_ms"],
                "num_detections": fr["num_detections"],
                "schema_1_0": schema,
            }
            frames.append(item)
            frame_map[fr["frame_id"]] = item
            if fr["segment_id"]:
                segment_counts[fr["segment_id"]] += fr["num_detections"]

        cls_counts: Counter[str] = Counter()
        cls_confs: dict[str, list[float]] = {}
        detections = []
        for d in dets_raw:
            fr = frame_map.get(d["frame_id"], {})
            cls_counts[d["class_name"]] += 1
            cls_confs.setdefault(d["class_name"], []).append(d["confidence"])
            detections.append({
                "detection_id": d["detection_id"],
                "frame_id": d["frame_id"],
                "class_id": d["class_id"],
                "class_code": d["class_code"],
                "class_name": d["class_name"],
                "confidence": d["confidence"],
                "x_min": d["x_min"],
                "y_min": d["y_min"],
                "x_max": d["x_max"],
                "y_max": d["y_max"],
                "area_ratio": d["area_ratio"],
                "model_version": d["model_version"],
                "gps_tagged": bool(d["gps_tagged"]),
                "gps_source": fr.get("gps_source", "none"),
                "lat": d["lat"],
                "lon": d["lon"],
                "segment_id": d["segment_id"],
                "t_s": fr.get("t_s"),
                "captured_at": fr.get("captured_at"),
                "image_width": fr.get("image_width"),
                "image_height": fr.get("image_height"),
                "original_url": fr.get("original_url"),
                "annotated_url": fr.get("annotated_url"),
            })

        total_dets = len(detections)
        class_distribution = [
            {
                "class_name": cname,
                "count": cnt,
                "pct": round((cnt / total_dets) * 100.0, 1) if total_dets else 0.0,
                "mean_conf": round(sum(cls_confs[cname]) / len(cls_confs[cname]), 4),
            }
            for cname, cnt in cls_counts.most_common()
        ]

        return {
            "inspection": {
                **insp,
                "has_gpx": bool(insp["has_gpx"]),
            },
            "model": {
                "weights": "models/yolov8s_blr_rdd_ft.pt",
                "model_version": DEFAULT_MODEL_VERSION,
                "conf_threshold": DEFAULT_CONF,
                "schema_version": "1.0",
            },
            "summary": {
                "total_files": insp["total_files"],
                "total_frames": insp["total_frames"],
                "processed_frames": insp["processed_frames"],
                "total_detections": total_dets,
                "geotagged_detections": insp["geotagged_detections"],
                "ungeotagged_detections": insp["ungeotagged_detections"],
                "geotagged_frames": sum(1 for f in frames if f["gps_tagged"]),
                "ungeotagged_frames": sum(1 for f in frames if not f["gps_tagged"]),
                "matched_segments": [
                    {"segment_id": sid, "detections": cnt}
                    for sid, cnt in segment_counts.most_common()
                ],
            },
            "class_distribution": class_distribution,
            "files": [
                {
                    "file_id": f["file_id"],
                    "original_filename": f["original_filename"],
                    "file_kind": f["file_kind"],
                    "size_bytes": f["size_bytes"],
                    "url": _media_url(f["storage_path"]) if f["file_kind"] == "image" else None,
                }
                for f in files
            ],
            "frames": frames,
            "detections": detections,
        }
    finally:
        db.close()
