"""Pothole Intelligence, 3D surface simulation, experimental monocular depth,
and maintenance recommendation endpoints for UrbanRoadAI.
"""
from __future__ import annotations

import datetime as dt
import json
import sqlite3
import uuid
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote

import cv2
from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from src.api.field import (
    DETECTIONS_CSV,
    REAL_DB_PATH,
    _build_frame_segment_lookup,
    number,
    read_csv,
)
from src.db.db import get_db, is_postgres
from src.prediction.maintenance import generate_maintenance_recommendation
from src.prediction.severity import assess_pothole_severity
from src.vision.calibration import (
    build_manual_calibration,
    calibrate_from_checkerboard,
    calibrate_from_reference_marker,
)
from src.vision.inference import DEFAULT_CONF, DEFAULT_MODEL_VERSION, DEFAULT_WEIGHTS, run_inference
from src.vision.monocular_depth import (
    estimate_experimental_relative_depth,
    get_monocular_depth_capabilities,
)
from src.vision.pothole_3d import SIMULATION_LABEL, simulate_pothole_surface
from src.vision.pothole_reconstruction import reconstruct_pothole_3d

ROOT = Path(__file__).resolve().parents[2]
DEPTH_MEDIA_DIR = ROOT / "data" / "pothole_depth"
CALIB_UPLOAD_DIR = ROOT / "data" / "calibrations"
POTHOLE_UPLOAD_DIR = ROOT / "data" / "pothole_uploads"

router = APIRouter(prefix="/potholes", tags=["Pothole Intelligence"])


def _now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _ph() -> str:
    return "%s" if is_postgres() else "?"


def _safe_rel(path: Path) -> str:
    """Return path relative to ROOT, falling back to repo root if ROOT is monkeypatched in tests."""
    for base in (ROOT, Path(__file__).resolve().parents[2]):
        try:
            return str(path.relative_to(base))
        except ValueError:
            continue
    return str(path)


def _ensure_pothole_tables(db) -> None:
    """Create pothole measurement, simulation, and depth tables if missing."""
    stmts = [
        """CREATE TABLE IF NOT EXISTS pothole_measurements (
            measurement_id     TEXT PRIMARY KEY,
            detection_id       TEXT NOT NULL,
            source_type        TEXT NOT NULL,
            image_id           TEXT,
            segment_id         TEXT,
            measurement_method TEXT NOT NULL,
            is_simulated       INTEGER NOT NULL DEFAULT 1,
            is_experimental    INTEGER NOT NULL DEFAULT 0,
            length_cm          REAL,
            width_cm           REAL,
            max_depth_cm       REAL,
            volume_cm3         REAL,
            volume_liters      REAL,
            volume_m3          REAL,
            model_version      TEXT,
            confidence         REAL,
            limitations        TEXT NOT NULL,
            created_at         TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS pothole_simulations (
            simulation_id    TEXT PRIMARY KEY,
            detection_id     TEXT,
            source_type      TEXT NOT NULL DEFAULT 'manual',
            length_cm        REAL NOT NULL,
            width_cm         REAL NOT NULL,
            max_depth_cm     REAL NOT NULL,
            surface_shape    TEXT NOT NULL,
            profile_type     TEXT NOT NULL,
            grid_resolution  INTEGER NOT NULL,
            volume_cm3       REAL NOT NULL,
            volume_liters    REAL NOT NULL,
            volume_m3        REAL NOT NULL,
            surface_area_cm2 REAL NOT NULL,
            mean_depth_cm    REAL NOT NULL,
            status_label     TEXT NOT NULL,
            params_json      TEXT,
            created_at       TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS depth_estimation_results (
            depth_id                TEXT PRIMARY KEY,
            detection_id            TEXT NOT NULL,
            source_type             TEXT NOT NULL,
            image_path              TEXT,
            model_id                TEXT NOT NULL,
            model_name              TEXT NOT NULL,
            status                  TEXT NOT NULL,
            is_experimental         INTEGER NOT NULL DEFAULT 1,
            metric_scale_calibrated INTEGER NOT NULL DEFAULT 0,
            rel_depth_min           REAL,
            rel_depth_max           REAL,
            rel_depth_mean          REAL,
            bbox_rel_depression     REAL,
            depth_map_path          TEXT,
            limitations             TEXT NOT NULL,
            created_at              TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS camera_calibrations (
            calibration_id         TEXT PRIMARY KEY,
            name                   TEXT NOT NULL,
            calibration_type       TEXT NOT NULL,
            status                 TEXT NOT NULL,
            metric_scale_validated INTEGER NOT NULL DEFAULT 0,
            depth_scale_validated  INTEGER NOT NULL DEFAULT 0,
            image_width            INTEGER,
            image_height           INTEGER,
            fx                     REAL,
            fy                     REAL,
            cx                     REAL,
            cy                     REAL,
            distortion_json        TEXT,
            reprojection_error_px  REAL,
            cm_per_px              REAL,
            depth_scale_cm         REAL,
            uncertainty_pct        REAL,
            notes                  TEXT,
            created_at             TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS pothole_reconstructions (
            reconstruction_id      TEXT PRIMARY KEY,
            detection_id           TEXT NOT NULL,
            source_type            TEXT NOT NULL,
            calibration_id         TEXT,
            depth_model_id         TEXT NOT NULL,
            reconstruction_status  TEXT NOT NULL,
            metric_calibrated      INTEGER NOT NULL DEFAULT 0,
            surface_area_px        INTEGER NOT NULL,
            max_rel_depth          REAL NOT NULL,
            mean_rel_depth         REAL NOT NULL,
            surface_irregularity   REAL NOT NULL,
            road_plane_fit_rms     REAL NOT NULL,
            length_cm              REAL,
            width_cm               REAL,
            surface_area_cm2       REAL,
            max_depth_cm           REAL,
            volume_cm3             REAL,
            volume_liters          REAL,
            volume_m3              REAL,
            measurement_confidence REAL NOT NULL,
            segmentation_json      TEXT,
            seg_overlay_path       TEXT,
            depth_map_path         TEXT,
            side_by_side_path      TEXT,
            created_at             TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS pothole_severity_assessments (
            severity_id            TEXT PRIMARY KEY,
            detection_id           TEXT NOT NULL,
            reconstruction_id      TEXT,
            severity_level         TEXT NOT NULL,
            severity_index         REAL,
            measurement_basis      TEXT NOT NULL,
            metric_calibrated      INTEGER NOT NULL DEFAULT 0,
            available_signals_json TEXT,
            missing_signals_json   TEXT,
            recommended_action     TEXT,
            rationale              TEXT,
            created_at             TEXT NOT NULL
        )""",
    ]
    for sql in stmts:
        db.execute(sql)


def _segment_info_map() -> dict[str, dict[str, Any]]:
    if not REAL_DB_PATH.exists():
        return {}
    con = sqlite3.connect(str(REAL_DB_PATH))
    con.row_factory = sqlite3.Row
    try:
        rows = con.execute(
            """SELECT r.segment_id, r.corridor_id, r.osm_way_id, r.road_name,
                      r.road_type, r.length_m,
                      c.score, c.band, c.n_defects, c.defect_density
               FROM road_segments r
               LEFT JOIN condition_history c ON r.segment_id = c.segment_id"""
        ).fetchall()
        return {r["segment_id"]: dict(r) for r in rows}
    finally:
        con.close()


def _image_dimensions(path: Path) -> tuple[int | None, int | None]:
    if not path.is_file():
        return None, None
    img = cv2.imread(str(path))
    if img is None:
        return None, None
    h, w = img.shape[:2]
    return int(w), int(h)


def _depth_media_url(rel_path: str | None) -> str | None:
    if not rel_path:
        return None
    return "/api/potholes/media?path=" + quote(rel_path, safe="")


def _load_all_detections(class_filter: str | None = "pothole") -> list[dict[str, Any]]:
    """Aggregate detections from data/detections.csv and uploaded inspections."""
    items: list[dict[str, Any]] = []
    seg_lookup = _build_frame_segment_lookup()

    if DETECTIONS_CSV.exists():
        rows = read_csv(DETECTIONS_CSV)
        for idx, r in enumerate(rows, start=1):
            cname = (r.get("class_name") or "").lower()
            if class_filter and class_filter != "all" and cname != class_filter.lower():
                continue
            did = f"DET-{idx:04d}"
            img_path = r.get("path", "")
            lat = number(r.get("lat"))
            lon = number(r.get("lon"))
            items.append({
                "detection_id": did,
                "source_type": "field_csv",
                "corridor_id": "RT_20261015_AM",
                "inspection_id": "BASELINE_JNANABHARATHI",
                "inspection_name": "Baseline Jnanabharathi Survey (15 Oct 2026)",
                "clip_file": r.get("clip_file") or "RT_20261015_AM",
                "frame_id": Path(img_path).stem if img_path else did,
                "image_path": img_path,
                "class_id": 3 if cname == "pothole" else 0,
                "class_name": cname,
                "confidence": number(r.get("conf")),
                "x_min": number(r.get("x1")),
                "y_min": number(r.get("y1")),
                "x_max": number(r.get("x2")),
                "y_max": number(r.get("y2")),
                "area_ratio": number(r.get("area_ratio")),
                "model_version": "yolov8s_rdd_india_baseline",
                "gps_tagged": lat is not None and lon is not None,
                "lat": lat,
                "lon": lon,
                "segment_id": seg_lookup.get(img_path),
                "captured_at": r.get("utc_time"),
                "t_s": number(r.get("t_s")),
                "image_width": 1280,
                "image_height": 720,
                "original_url": "/api/field/image?path=" + quote(img_path, safe="") if img_path else None,
                "annotated_url": "/api/field/annotated-image?detection_id=" + quote(did, safe="") if img_path else None,
            })

    db = get_db()
    try:
        try:
            rows = db.fetch_all(
                """SELECT d.detection_id, d.inspection_id, d.frame_id, d.class_id,
                          d.class_code, d.class_name, d.confidence,
                          d.x_min, d.y_min, d.x_max, d.y_max, d.area_ratio,
                          d.model_version, d.gps_tagged, d.lat, d.lon, d.segment_id,
                          f.original_path, f.annotated_path, f.image_width, f.image_height,
                          f.captured_at, f.t_s, i.name AS inspection_name, i.corridor_id
                   FROM inspection_detections d
                   JOIN inspection_frames f ON d.frame_id = f.frame_id
                   JOIN inspections i ON d.inspection_id = i.inspection_id
                   ORDER BY i.created_at DESC, d.confidence DESC"""
            )
        except Exception:
            rows = []

        for r in rows:
            cname = (r.get("class_name") or "").lower()
            if class_filter and class_filter != "all" and cname != class_filter.lower():
                continue
            orig_ref = r.get("original_path") or ""
            ann_ref = r.get("annotated_path") or ""
            items.append({
                "detection_id": r["detection_id"],
                "source_type": "inspection",
                "corridor_id": r.get("corridor_id") or "UNASSIGNED",
                "inspection_id": r.get("inspection_id"),
                "inspection_name": r.get("inspection_name"),
                "frame_id": r.get("frame_id"),
                "image_path": orig_ref,
                "class_id": r.get("class_id"),
                "class_name": cname,
                "confidence": r.get("confidence"),
                "x_min": r.get("x_min"),
                "y_min": r.get("y_min"),
                "x_max": r.get("x_max"),
                "y_max": r.get("y_max"),
                "area_ratio": r.get("area_ratio"),
                "model_version": r.get("model_version"),
                "gps_tagged": bool(r.get("gps_tagged")),
                "lat": r.get("lat"),
                "lon": r.get("lon"),
                "segment_id": r.get("segment_id"),
                "captured_at": r.get("captured_at"),
                "t_s": r.get("t_s"),
                "image_width": r.get("image_width"),
                "image_height": r.get("image_height"),
                "original_url": "/api/inspections/media?path=" + quote(orig_ref, safe="") if orig_ref else None,
                "annotated_url": "/api/inspections/media?path=" + quote(ann_ref, safe="") if ann_ref else None,
            })
    finally:
        db.close()

    return items


def _find_detection(detection_id: str) -> dict[str, Any] | None:
    all_dets = _load_all_detections(class_filter="all")
    return next((d for d in all_dets if d["detection_id"] == detection_id), None)


class SimulatePotholeRequest(BaseModel):
    detection_id: str | None = Field(default=None, max_length=80)
    source_type: Literal["field_csv", "inspection", "manual"] = "manual"
    length_cm: float = Field(ge=5.0, le=500.0)
    width_cm: float = Field(ge=5.0, le=500.0)
    max_depth_cm: float = Field(ge=0.5, le=100.0)
    surface_shape: Literal["elliptical", "circular", "irregular"] = "elliptical"
    profile_type: Literal["parabolic", "conical", "flat_bottom", "irregular_bowl"] = "parabolic"
    grid_resolution: int = Field(default=49, ge=15, le=121)
    save: bool = True


class EstimateDepthRequest(BaseModel):
    preferred_model: Literal["depth_anything_v2_small", "midas_small"] = "depth_anything_v2_small"


class ReconstructPotholeRequest(BaseModel):
    preferred_model: Literal["depth_anything_v2_small", "midas_small"] = "depth_anything_v2_small"
    calibration_id: str | None = Field(default=None, max_length=80)
    mesh_resolution: int = Field(default=45, ge=21, le=65)


class ReferenceMarkerCalibrationRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    ref_width_cm: float = Field(gt=0.0, le=500.0)
    ref_pixel_width: float = Field(gt=0.0, le=10000.0)
    ref_height_cm: float | None = Field(default=None, gt=0.0, le=500.0)
    ref_pixel_height: float | None = Field(default=None, gt=0.0, le=10000.0)
    depth_scale_cm: float | None = Field(default=None, gt=0.0, le=200.0)
    image_width: int = Field(default=1280, ge=64, le=8000)
    image_height: int = Field(default=720, ge=64, le=8000)
    fx: float | None = Field(default=None, gt=0.0)
    fy: float | None = Field(default=None, gt=0.0)
    cx: float | None = None
    cy: float | None = None


class ManualCalibrationRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    fx: float = Field(gt=0.0)
    fy: float = Field(gt=0.0)
    cx: float
    cy: float
    distortion_coeffs: list[float] | None = None
    cm_per_px: float | None = Field(default=None, gt=0.0, le=10.0)
    depth_scale_cm: float | None = Field(default=None, gt=0.0, le=200.0)
    image_width: int = Field(default=1280, ge=64, le=8000)
    image_height: int = Field(default=720, ge=64, le=8000)


def _format_calibration_row(r: dict[str, Any]) -> dict[str, Any]:
    dist = json.loads(r["distortion_json"]) if r.get("distortion_json") else [0.0, 0.0, 0.0, 0.0, 0.0]
    fx = r.get("fx") or 0.0
    fy = r.get("fy") or 0.0
    cx = r.get("cx") or 0.0
    cy = r.get("cy") or 0.0
    return {
        "calibration_id": r["calibration_id"],
        "name": r["name"],
        "calibration_type": r["calibration_type"],
        "status": r["status"],
        "metric_scale_validated": bool(r["metric_scale_validated"]),
        "depth_scale_validated": bool(r["depth_scale_validated"]),
        "image_width": r.get("image_width"),
        "image_height": r.get("image_height"),
        "intrinsic_matrix": [[fx, 0.0, cx], [0.0, fy, cy], [0.0, 0.0, 1.0]] if fx and fy else None,
        "fx": r.get("fx"),
        "fy": r.get("fy"),
        "cx": r.get("cx"),
        "cy": r.get("cy"),
        "distortion_coeffs": dist,
        "reprojection_error_px": r.get("reprojection_error_px"),
        "cm_per_px": r.get("cm_per_px"),
        "depth_scale_cm": r.get("depth_scale_cm"),
        "uncertainty_pct": r.get("uncertainty_pct"),
        "notes": r.get("notes"),
        "created_at": r["created_at"],
    }


def _save_calibration_record(db, name: str, data: dict[str, Any]) -> dict[str, Any]:
    cal_id = f"CAL-{uuid.uuid4().hex[:8].upper()}"
    created_at = _now_iso()
    p = _ph()
    _ensure_pothole_tables(db)
    db.execute(
        f"""INSERT INTO camera_calibrations (
            calibration_id, name, calibration_type, status,
            metric_scale_validated, depth_scale_validated,
            image_width, image_height, fx, fy, cx, cy,
            distortion_json, reprojection_error_px,
            cm_per_px, depth_scale_cm, uncertainty_pct, notes, created_at
        ) VALUES ({', '.join([p] * 19)})""",
        (
            cal_id,
            name.strip(),
            data["calibration_type"],
            data["status"],
            1 if data.get("metric_scale_validated") else 0,
            1 if data.get("depth_scale_validated") else 0,
            data.get("image_width"),
            data.get("image_height"),
            data.get("fx"),
            data.get("fy"),
            data.get("cx"),
            data.get("cy"),
            json.dumps(data.get("distortion_coeffs") or []),
            data.get("reprojection_error_px"),
            data.get("cm_per_px"),
            data.get("depth_scale_cm"),
            data.get("uncertainty_pct"),
            data.get("notes"),
            created_at,
        ),
    )
    row = db.fetch_one(f"SELECT * FROM camera_calibrations WHERE calibration_id = {p}", (cal_id,))
    return _format_calibration_row(row)


def _load_calibration(db, calibration_id: str | None) -> dict[str, Any] | None:
    if not calibration_id:
        return None
    p = _ph()
    _ensure_pothole_tables(db)
    row = db.fetch_one(
        f"SELECT * FROM camera_calibrations WHERE calibration_id = {p}", (calibration_id,)
    )
    if not row:
        raise HTTPException(404, f"Camera calibration '{calibration_id}' not found.")
    return _format_calibration_row(row)


@router.get("/capabilities")
def pothole_capabilities():
    """Return monocular depth capabilities and measurement disclaimers."""
    return {
        "simulation_mode": {
            "enabled": True,
            "label": SIMULATION_LABEL,
            "method": "2D composite trapezoidal numerical integration on parametric 3D grid",
        },
        "experimental_depth_mode": get_monocular_depth_capabilities(),
    }


@router.get("/catalog")
def pothole_catalog(
    class_name: str = Query("pothole"),
    corridor_id: str | None = None,
    inspection_id: str | None = None,
    search: str | None = None,
    limit: int = Query(200, ge=1, le=1000),
):
    """List pothole (or all defect) candidates filtered by area/corridor and survey/inspection."""
    items = _load_all_detections(class_filter=class_name)
    if corridor_id and corridor_id != "ALL":
        items = [d for d in items if d.get("corridor_id") == corridor_id]
    if inspection_id and inspection_id != "ALL":
        items = [d for d in items if d.get("inspection_id") == inspection_id]
    if search:
        q = search.strip().lower()
        items = [
            d for d in items
            if q in (d.get("detection_id") or "").lower()
            or q in (d.get("inspection_name") or "").lower()
            or q in (d.get("segment_id") or "").lower()
            or q in (d.get("class_name") or "").lower()
        ]
    return {
        "total": len(items),
        "items": items[:limit],
    }


@router.get("/calibrations")
def list_calibrations():
    """List saved OpenCV camera calibration and metric scale profiles."""
    db = get_db()
    try:
        _ensure_pothole_tables(db)
        rows = db.fetch_all("SELECT * FROM camera_calibrations ORDER BY created_at DESC LIMIT 50")
        return {"items": [_format_calibration_row(r) for r in rows]}
    finally:
        db.close()


@router.post("/calibrations/checkerboard", status_code=201)
async def create_checkerboard_calibration(
    name: str = Form("Checkerboard Calibration"),
    cols: int = Form(9),
    rows: int = Form(6),
    square_size_cm: float = Form(2.5),
    files: list[UploadFile] = File(...),
):
    """Run OpenCV checkerboard intrinsic + distortion calibration on uploaded images."""
    if not files:
        raise HTTPException(400, "Upload at least one checkerboard calibration image.")
    batch_dir = CALIB_UPLOAD_DIR / f"chk_{uuid.uuid4().hex[:8]}"
    batch_dir.mkdir(parents=True, exist_ok=True)
    saved_paths: list[Path] = []
    try:
        for idx, uf in enumerate(files):
            ext = Path(uf.filename or "board.jpg").suffix.lower() or ".jpg"
            dest = batch_dir / f"board_{idx:02d}{ext}"
            dest.write_bytes(await uf.read())
            saved_paths.append(dest)
        res = calibrate_from_checkerboard(saved_paths, cols=cols, rows=rows, square_size_cm=square_size_cm)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    finally:
        for p_item in saved_paths:
            p_item.unlink(missing_ok=True)
        try:
            batch_dir.rmdir()
        except OSError:
            pass

    db = get_db()
    try:
        return _save_calibration_record(db, name, res)
    finally:
        db.close()


@router.post("/calibrations/reference-marker", status_code=201)
def create_reference_marker_calibration(payload: ReferenceMarkerCalibrationRequest):
    """Calibrate planar metric scale (cm/px) from a known-size road reference marker."""
    try:
        res = calibrate_from_reference_marker(
            ref_width_cm=payload.ref_width_cm,
            ref_pixel_width=payload.ref_pixel_width,
            ref_height_cm=payload.ref_height_cm,
            ref_pixel_height=payload.ref_pixel_height,
            depth_scale_cm=payload.depth_scale_cm,
            image_width=payload.image_width,
            image_height=payload.image_height,
            fx=payload.fx,
            fy=payload.fy,
            cx=payload.cx,
            cy=payload.cy,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    db = get_db()
    try:
        return _save_calibration_record(db, payload.name, res)
    finally:
        db.close()


@router.post("/calibrations/manual", status_code=201)
def create_manual_calibration(payload: ManualCalibrationRequest):
    """Save explicit camera intrinsic matrix, distortion coefficients, and optional metric scale."""
    try:
        res = build_manual_calibration(
            fx=payload.fx,
            fy=payload.fy,
            cx=payload.cx,
            cy=payload.cy,
            distortion_coeffs=payload.distortion_coeffs,
            cm_per_px=payload.cm_per_px,
            depth_scale_cm=payload.depth_scale_cm,
            image_width=payload.image_width,
            image_height=payload.image_height,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    db = get_db()
    try:
        return _save_calibration_record(db, payload.name, res)
    finally:
        db.close()


@router.delete("/calibrations/{calibration_id}")
def delete_calibration(calibration_id: str):
    """Delete a saved camera calibration profile."""
    p = _ph()
    db = get_db()
    try:
        _ensure_pothole_tables(db)
        db.execute(f"DELETE FROM camera_calibrations WHERE calibration_id = {p}", (calibration_id,))
        return {"deleted": calibration_id}
    finally:
        db.close()


@router.post("/upload-analyze")
async def upload_and_analyze_pothole(
    image: UploadFile = File(...),
    preferred_model: Literal["depth_anything_v2_small", "midas_small"] = Form("depth_anything_v2_small"),
    calibration_id: str | None = Form(None),
    mesh_resolution: int = Form(45),
):
    """Upload a real road/pothole image -> run YOLOv8s -> segment pothole -> Depth Anything V2 -> 3D surface & severity."""
    ext = Path(image.filename or "").suffix.lower()
    if ext not in {".jpg", ".jpeg", ".png"}:
        raise HTTPException(400, "Upload a .jpg, .jpeg, or .png road image.")
    contents = await image.read()
    if not contents:
        raise HTTPException(400, "Uploaded image is empty.")
    if len(contents) > 25 * 1024 * 1024:
        raise HTTPException(413, "Image exceeds 25 MB limit.")

    POTHOLE_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    up_id = f"POT-{uuid.uuid4().hex[:8].upper()}"
    safe_img = POTHOLE_UPLOAD_DIR / f"{up_id}{ext}"
    safe_img.write_bytes(contents)

    if not Path(DEFAULT_WEIGHTS).exists():
        raise HTTPException(503, f"Model weights not found at {DEFAULT_WEIGHTS}.")

    yolo_res = run_inference(
        str(safe_img),
        image_id=up_id,
        conf_threshold=DEFAULT_CONF,
        weights=DEFAULT_WEIGHTS,
        model_version=DEFAULT_MODEL_VERSION,
        device="cpu",
    )

    dets = yolo_res["detections"]
    pothole_dets = [d for d in dets if d["class_name"] == "pothole"]
    chosen_det = pothole_dets[0] if pothole_dets else (dets[0] if dets else None)

    bbox = (
        {
            "x_min": chosen_det["x_min"],
            "y_min": chosen_det["y_min"],
            "x_max": chosen_det["x_max"],
            "y_max": chosen_det["y_max"],
        }
        if chosen_det
        else None
    )

    db = get_db()
    try:
        cal = _load_calibration(db, calibration_id)
    finally:
        db.close()

    recon_id = f"REC-{uuid.uuid4().hex[:10].upper()}"
    seg_path = DEPTH_MEDIA_DIR / f"{up_id}_{recon_id}_seg.jpg"
    depth_path = DEPTH_MEDIA_DIR / f"{up_id}_{recon_id}_depth.png"
    sbs_path = DEPTH_MEDIA_DIR / f"{up_id}_{recon_id}_sbs.jpg"

    recon = reconstruct_pothole_3d(
        safe_img,
        bbox,
        preferred_model=preferred_model,
        calibration=cal,
        out_seg_path=seg_path,
        out_depth_path=depth_path,
        out_sbs_path=sbs_path,
        mesh_resolution=mesh_resolution,
    )

    geom = recon["geometry"]
    sev = assess_pothole_severity(
        class_name=chosen_det["class_name"] if chosen_det else "pothole",
        detection_confidence=chosen_det["confidence"] if chosen_det else None,
        area_ratio=chosen_det["area_ratio"] if chosen_det else None,
        surface_area_cm2=geom["surface_area_cm2"],
        max_rel_depth=geom["max_rel_depth"],
        max_depth_cm=geom["max_depth_cm"],
        surface_irregularity=geom["surface_irregularity"],
        volume_cm3=geom["volume_cm3"],
        measurement_confidence=recon["measurement_confidence"],
        metric_calibrated=recon["metric_calibrated"],
    )

    return {
        "upload_id": up_id,
        "image_url": "/api/field/image?path=" + quote(_safe_rel(safe_img), safe=""),
        "yolo": yolo_res,
        "selected_detection": chosen_det,
        "reconstruction_id": recon_id,
        "seg_overlay_url": _depth_media_url(_safe_rel(seg_path)),
        "depth_map_url": _depth_media_url(_safe_rel(depth_path)),
        "side_by_side_url": _depth_media_url(_safe_rel(sbs_path)),
        "calibration": cal,
        "reconstruction": recon,
        "severity": sev,
    }


@router.get("/media")
def pothole_media(path: str = Query(...)):
    """Serve generated experimental depth map PNGs restricted to data/pothole_depth."""
    candidate = (ROOT / path).resolve()
    allowed_root = DEPTH_MEDIA_DIR.resolve()
    try:
        candidate.relative_to(allowed_root)
    except ValueError:
        raise HTTPException(403, "Access outside pothole depth media directory denied.")
    if candidate.suffix.lower() not in {".png", ".jpg", ".jpeg"}:
        raise HTTPException(400, "Unsupported image extension.")
    if not candidate.is_file():
        raise HTTPException(404, "Depth map media not found.")
    return FileResponse(candidate)


@router.post("/simulate")
def simulate_pothole(payload: SimulatePotholeRequest):
    """Generate 3D mesh, integrate volume numerically, optionally persist, and return triage."""
    det = _find_detection(payload.detection_id) if payload.detection_id else None
    if payload.detection_id and det is None:
        raise HTTPException(404, f"Detection '{payload.detection_id}' not found.")

    sim = simulate_pothole_surface(
        length_cm=payload.length_cm,
        width_cm=payload.width_cm,
        max_depth_cm=payload.max_depth_cm,
        surface_shape=payload.surface_shape,
        profile_type=payload.profile_type,
        grid_resolution=payload.grid_resolution,
    )

    sim_id = f"SIM-{uuid.uuid4().hex[:10].upper()}"
    meas_id = f"MEAS-{uuid.uuid4().hex[:10].upper()}"
    created_at = _now_iso()
    src_type = det["source_type"] if det else payload.source_type

    if payload.save:
        db = get_db()
        p = _ph()
        try:
            _ensure_pothole_tables(db)
            db.execute(
                f"""INSERT INTO pothole_simulations (
                    simulation_id, detection_id, source_type,
                    length_cm, width_cm, max_depth_cm, surface_shape, profile_type,
                    grid_resolution, volume_cm3, volume_liters, volume_m3,
                    surface_area_cm2, mean_depth_cm, status_label, params_json, created_at
                ) VALUES ({', '.join([p] * 17)})""",
                (
                    sim_id,
                    payload.detection_id,
                    src_type,
                    payload.length_cm,
                    payload.width_cm,
                    payload.max_depth_cm,
                    payload.surface_shape,
                    payload.profile_type,
                    payload.grid_resolution,
                    sim["metrics"]["volume_cm3"],
                    sim["metrics"]["volume_liters"],
                    sim["metrics"]["volume_m3"],
                    sim["metrics"]["surface_area_cm2"],
                    sim["metrics"]["mean_depth_cm"],
                    SIMULATION_LABEL,
                    json.dumps(sim["inputs"]),
                    created_at,
                ),
            )
            if payload.detection_id:
                db.execute(
                    f"""INSERT INTO pothole_measurements (
                        measurement_id, detection_id, source_type, image_id, segment_id,
                        measurement_method, is_simulated, is_experimental,
                        length_cm, width_cm, max_depth_cm,
                        volume_cm3, volume_liters, volume_m3,
                        model_version, confidence, limitations, created_at
                    ) VALUES ({', '.join([p] * 18)})""",
                    (
                        meas_id,
                        payload.detection_id,
                        src_type,
                        det.get("frame_id") if det else None,
                        det.get("segment_id") if det else None,
                        f"interactive_3d_{payload.surface_shape}_{payload.profile_type}",
                        1,
                        0,
                        payload.length_cm,
                        payload.width_cm,
                        payload.max_depth_cm,
                        sim["metrics"]["volume_cm3"],
                        sim["metrics"]["volume_liters"],
                        sim["metrics"]["volume_m3"],
                        det.get("model_version") if det else None,
                        det.get("confidence") if det else None,
                        sim["limitations"],
                        created_at,
                    ),
                )
        finally:
            db.close()

    seg_info = _segment_info_map().get(det.get("segment_id") or "", {}) if det else {}
    maintenance = generate_maintenance_recommendation(
        class_name=det["class_name"] if det else "pothole",
        confidence=det.get("confidence") if det else None,
        area_ratio=det.get("area_ratio") if det else None,
        segment_id=det.get("segment_id") if det else None,
        segment_band=seg_info.get("band"),
        segment_score=seg_info.get("score"),
        segment_n_defects=seg_info.get("n_defects"),
        gps_tagged=det.get("gps_tagged", False) if det else False,
        simulated_volume_liters=sim["metrics"]["volume_liters"],
        simulated_volume_cm3=sim["metrics"]["volume_cm3"],
    )

    return {
        "simulation_id": sim_id if payload.save else None,
        "measurement_id": meas_id if (payload.save and payload.detection_id) else None,
        "created_at": created_at,
        "detection_id": payload.detection_id,
        **sim,
        "maintenance": maintenance,
    }


@router.get("/{detection_id}/simulations")
def get_detection_simulations(detection_id: str):
    """Return saved simulation and measurement history for a detection."""
    db = get_db()
    p = _ph()
    try:
        _ensure_pothole_tables(db)
        sims = db.fetch_all(
            f"""SELECT * FROM pothole_simulations
                WHERE detection_id = {p}
                ORDER BY created_at DESC""",
            (detection_id,),
        )
        measurements = db.fetch_all(
            f"""SELECT * FROM pothole_measurements
                WHERE detection_id = {p}
                ORDER BY created_at DESC""",
            (detection_id,),
        )
        return {"detection_id": detection_id, "simulations": sims, "measurements": measurements}
    finally:
        db.close()


@router.post("/{detection_id}/estimate-depth")
def estimate_detection_depth(detection_id: str, payload: EstimateDepthRequest):
    """Run monocular depth analysis (Depth Anything V2 Small / MiDaS) + side-by-side image."""
    det = _find_detection(detection_id)
    if det is None:
        raise HTTPException(404, f"Detection '{detection_id}' not found.")

    rel_img = det.get("image_path")
    if not rel_img:
        raise HTTPException(400, "Detection does not have an associated image path.")
    abs_img = (ROOT / rel_img).resolve()
    try:
        abs_img.relative_to(ROOT.resolve())
    except ValueError:
        raise HTTPException(403, "Invalid image path.")
    if not abs_img.is_file():
        raise HTTPException(404, f"Source image file not found: {rel_img}")

    depth_id = f"DEP-{uuid.uuid4().hex[:10].upper()}"
    out_file = DEPTH_MEDIA_DIR / f"{detection_id}_{depth_id}.png"
    sbs_file = DEPTH_MEDIA_DIR / f"{detection_id}_{depth_id}_sbs.jpg"
    bbox = None
    if None not in (det.get("x_min"), det.get("y_min"), det.get("x_max"), det.get("y_max")):
        bbox = {
            "x_min": float(det["x_min"]),
            "y_min": float(det["y_min"]),
            "x_max": float(det["x_max"]),
            "y_max": float(det["y_max"]),
        }

    result = estimate_experimental_relative_depth(
        image_path=abs_img,
        bbox=bbox,
        out_heatmap_path=out_file,
        out_side_by_side_path=sbs_file,
        preferred_model=payload.preferred_model,
    )

    rel_map_path = (
        str(out_file.relative_to(ROOT))
        if result.get("heatmap_saved") and out_file.is_file()
        else None
    )
    rel_sbs_path = (
        str(sbs_file.relative_to(ROOT))
        if result.get("side_by_side_saved") and sbs_file.is_file()
        else None
    )
    created_at = _now_iso()

    db = get_db()
    p = _ph()
    try:
        _ensure_pothole_tables(db)
        db.execute(
            f"""INSERT INTO depth_estimation_results (
                depth_id, detection_id, source_type, image_path,
                model_id, model_name, status, is_experimental, metric_scale_calibrated,
                rel_depth_min, rel_depth_max, rel_depth_mean, bbox_rel_depression,
                depth_map_path, limitations, created_at
            ) VALUES ({', '.join([p] * 16)})""",
            (
                depth_id,
                detection_id,
                det["source_type"],
                rel_img,
                result["model_id"],
                result["model_name"],
                result["status"],
                1,
                0,
                result["rel_depth_min"],
                result["rel_depth_max"],
                result["rel_depth_mean"],
                result["bbox_rel_depression"],
                rel_map_path,
                result["limitations"],
                created_at,
            ),
        )
    finally:
        db.close()

    return {
        "depth_id": depth_id,
        "detection_id": detection_id,
        "created_at": created_at,
        "depth_map_url": _depth_media_url(rel_map_path),
        "side_by_side_url": _depth_media_url(rel_sbs_path),
        "is_experimental": True,
        "metric_scale_calibrated": False,
        "physical_depth_cm": None,
        "physical_volume_cm3": None,
        "physical_volume_liters": None,
        **result,
    }


@router.post("/{detection_id}/reconstruct")
def reconstruct_detection_pothole(detection_id: str, payload: ReconstructPotholeRequest):
    """Run segmentation + Depth Anything V2 + road-plane fit + 3D surface reconstruction + severity."""
    det = _find_detection(detection_id)
    if det is None:
        raise HTTPException(404, f"Detection '{detection_id}' not found.")

    rel_img = det.get("image_path")
    if not rel_img:
        raise HTTPException(400, "Detection does not have an associated image path.")
    abs_img = (ROOT / rel_img).resolve()
    try:
        abs_img.relative_to(ROOT.resolve())
    except ValueError:
        raise HTTPException(403, "Invalid image path.")
    if not abs_img.is_file():
        raise HTTPException(404, f"Source image file not found: {rel_img}")

    bbox = None
    if None not in (det.get("x_min"), det.get("y_min"), det.get("x_max"), det.get("y_max")):
        bbox = {
            "x_min": float(det["x_min"]),
            "y_min": float(det["y_min"]),
            "x_max": float(det["x_max"]),
            "y_max": float(det["y_max"]),
        }

    db = get_db()
    try:
        cal = _load_calibration(db, payload.calibration_id)
    finally:
        db.close()

    recon_id = f"REC-{uuid.uuid4().hex[:10].upper()}"
    sev_id = f"SEV-{uuid.uuid4().hex[:10].upper()}"
    seg_file = DEPTH_MEDIA_DIR / f"{detection_id}_{recon_id}_seg.jpg"
    depth_file = DEPTH_MEDIA_DIR / f"{detection_id}_{recon_id}_depth.png"
    sbs_file = DEPTH_MEDIA_DIR / f"{detection_id}_{recon_id}_sbs.jpg"

    recon = reconstruct_pothole_3d(
        abs_img,
        bbox,
        preferred_model=payload.preferred_model,
        calibration=cal,
        out_seg_path=seg_file,
        out_depth_path=depth_file,
        out_sbs_path=sbs_file,
        mesh_resolution=payload.mesh_resolution,
    )
    geom = recon["geometry"]
    sev = assess_pothole_severity(
        class_name=det["class_name"],
        detection_confidence=det.get("confidence"),
        area_ratio=det.get("area_ratio"),
        surface_area_cm2=geom["surface_area_cm2"],
        max_rel_depth=geom["max_rel_depth"],
        max_depth_cm=geom["max_depth_cm"],
        surface_irregularity=geom["surface_irregularity"],
        volume_cm3=geom["volume_cm3"],
        measurement_confidence=recon["measurement_confidence"],
        metric_calibrated=recon["metric_calibrated"],
    )

    created_at = _now_iso()
    seg_rel = _safe_rel(seg_file) if seg_file.is_file() else None
    depth_rel = _safe_rel(depth_file) if depth_file.is_file() else None
    sbs_rel = _safe_rel(sbs_file) if sbs_file.is_file() else None

    db = get_db()
    p = _ph()
    try:
        _ensure_pothole_tables(db)
        db.execute(
            f"""INSERT INTO pothole_reconstructions (
                reconstruction_id, detection_id, source_type, calibration_id, depth_model_id,
                reconstruction_status, metric_calibrated, surface_area_px,
                max_rel_depth, mean_rel_depth, surface_irregularity, road_plane_fit_rms,
                length_cm, width_cm, surface_area_cm2, max_depth_cm,
                volume_cm3, volume_liters, volume_m3, measurement_confidence,
                segmentation_json, seg_overlay_path, depth_map_path, side_by_side_path, created_at
            ) VALUES ({', '.join([p] * 25)})""",
            (
                recon_id,
                detection_id,
                det["source_type"],
                payload.calibration_id,
                recon["depth_model"]["model_id"],
                recon["reconstruction_status"],
                1 if recon["metric_calibrated"] else 0,
                geom["surface_area_px"],
                geom["max_rel_depth"],
                geom["mean_rel_depth"],
                geom["surface_irregularity"],
                geom["road_plane_fit_rms"],
                geom["length_cm"],
                geom["width_cm"],
                geom["surface_area_cm2"],
                geom["max_depth_cm"],
                geom["volume_cm3"],
                geom["volume_liters"],
                geom["volume_m3"],
                recon["measurement_confidence"],
                json.dumps(recon["segmentation"]),
                seg_rel,
                depth_rel,
                sbs_rel,
                created_at,
            ),
        )
        db.execute(
            f"""INSERT INTO pothole_severity_assessments (
                severity_id, detection_id, reconstruction_id, severity_level, severity_index,
                measurement_basis, metric_calibrated, available_signals_json, missing_signals_json,
                recommended_action, rationale, created_at
            ) VALUES ({', '.join([p] * 12)})""",
            (
                sev_id,
                detection_id,
                recon_id,
                sev["severity_level"],
                sev["severity_index"],
                sev["measurement_basis"],
                1 if sev["metric_calibrated"] else 0,
                json.dumps(sev["available_signals"]),
                json.dumps(sev["missing_signals"]),
                sev["recommended_action"],
                sev["rationale"],
                created_at,
            ),
        )
    finally:
        db.close()

    return {
        "reconstruction_id": recon_id,
        "severity_id": sev_id,
        "detection_id": detection_id,
        "created_at": created_at,
        "seg_overlay_url": _depth_media_url(seg_rel),
        "depth_map_url": _depth_media_url(depth_rel),
        "side_by_side_url": _depth_media_url(sbs_rel),
        "calibration": cal,
        "reconstruction": recon,
        "severity": sev,
    }


@router.get("/{detection_id}")
def get_pothole_detail(detection_id: str):
    """Return full detection metadata, segment context, saved simulations, depth runs, and triage."""
    det = _find_detection(detection_id)
    if det is None:
        raise HTTPException(404, f"Detection '{detection_id}' not found.")

    if (det.get("image_width") is None or det.get("image_height") is None) and det.get("image_path"):
        w, h = _image_dimensions(ROOT / det["image_path"])
        det["image_width"] = w or 1280
        det["image_height"] = h or 720

    seg_info = _segment_info_map().get(det.get("segment_id") or "", None)
    all_dets = _load_all_detections(class_filter="all")
    nearby_count = (
        sum(1 for d in all_dets if d.get("segment_id") == det.get("segment_id"))
        if det.get("segment_id")
        else 1
    )

    db = get_db()
    p = _ph()
    try:
        _ensure_pothole_tables(db)
        sims = db.fetch_all(
            f"SELECT * FROM pothole_simulations WHERE detection_id = {p} ORDER BY created_at DESC LIMIT 20",
            (detection_id,),
        )
        measurements = db.fetch_all(
            f"SELECT * FROM pothole_measurements WHERE detection_id = {p} ORDER BY created_at DESC LIMIT 20",
            (detection_id,),
        )
        depth_runs_raw = db.fetch_all(
            f"SELECT * FROM depth_estimation_results WHERE detection_id = {p} ORDER BY created_at DESC LIMIT 10",
            (detection_id,),
        )
        recons_raw = db.fetch_all(
            f"SELECT * FROM pothole_reconstructions WHERE detection_id = {p} ORDER BY created_at DESC LIMIT 10",
            (detection_id,),
        )
        sevs_raw = db.fetch_all(
            f"SELECT * FROM pothole_severity_assessments WHERE detection_id = {p} ORDER BY created_at DESC LIMIT 10",
            (detection_id,),
        )
        cal_rows = db.fetch_all(
            "SELECT * FROM camera_calibrations ORDER BY created_at DESC LIMIT 30"
        )
    finally:
        db.close()

    depth_runs = [
        {
            **r,
            "is_experimental": bool(r["is_experimental"]),
            "metric_scale_calibrated": bool(r["metric_scale_calibrated"]),
            "depth_map_url": _depth_media_url(r.get("depth_map_path")),
        }
        for r in depth_runs_raw
    ]
    reconstructions = [
        {
            **r,
            "metric_calibrated": bool(r["metric_calibrated"]),
            "segmentation": json.loads(r["segmentation_json"]) if r.get("segmentation_json") else None,
            "seg_overlay_url": _depth_media_url(r.get("seg_overlay_path")),
            "depth_map_url": _depth_media_url(r.get("depth_map_path")),
            "side_by_side_url": _depth_media_url(r.get("side_by_side_path")),
        }
        for r in recons_raw
    ]
    severity_assessments = [
        {
            **r,
            "metric_calibrated": bool(r["metric_calibrated"]),
            "available_signals": json.loads(r["available_signals_json"]) if r.get("available_signals_json") else {},
            "missing_signals": json.loads(r["missing_signals_json"]) if r.get("missing_signals_json") else [],
        }
        for r in sevs_raw
    ]
    calibrations = [_format_calibration_row(c) for c in cal_rows]

    latest_sim = sims[0] if sims else None
    maintenance = generate_maintenance_recommendation(
        class_name=det["class_name"],
        confidence=det.get("confidence"),
        area_ratio=det.get("area_ratio"),
        segment_id=det.get("segment_id"),
        segment_band=seg_info.get("band") if seg_info else None,
        segment_score=seg_info.get("score") if seg_info else None,
        segment_n_defects=seg_info.get("n_defects") if seg_info else nearby_count,
        nearby_defects_count=nearby_count,
        gps_tagged=bool(det.get("gps_tagged")),
        simulated_volume_liters=latest_sim["volume_liters"] if latest_sim else None,
        simulated_volume_cm3=latest_sim["volume_cm3"] if latest_sim else None,
    )

    return {
        "detection": det,
        "segment": seg_info,
        "nearby_defects_count": nearby_count,
        "measurement_status": {
            "physical_dimensions_available": False,
            "sensor_type": "Monocular Dashcam RGB (No LiDAR / No Stereo Calibration)",
            "confidence_and_limitations": (
                "YOLOv8s detects bounding boxes in pixel coordinates only. Actual length, width, "
                "depth, and metric volume require on-site measurement, LiDAR, or calibrated depth sensors. "
                "Interactive 3D volume calculations below use user-defined parameters and are explicitly labelled SIMULATED."
            ),
        },
        "simulations": sims,
        "measurements": measurements,
        "depth_estimation_results": depth_runs,
        "reconstructions": reconstructions,
        "severity_assessments": severity_assessments,
        "calibrations": calibrations,
        "capabilities": get_monocular_depth_capabilities(),
        "maintenance": maintenance,
    }
