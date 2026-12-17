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
from fastapi import APIRouter, HTTPException, Query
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
from src.vision.monocular_depth import (
    estimate_experimental_relative_depth,
    get_monocular_depth_capabilities,
)
from src.vision.pothole_3d import SIMULATION_LABEL, simulate_pothole_surface

ROOT = Path(__file__).resolve().parents[2]
DEPTH_MEDIA_DIR = ROOT / "data" / "pothole_depth"

router = APIRouter(prefix="/potholes", tags=["Pothole Intelligence"])


def _now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _ph() -> str:
    return "%s" if is_postgres() else "?"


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
    """Run Mode B experimental relative monocular depth analysis for a detection."""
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
        preferred_model=payload.preferred_model,
    )

    rel_map_path = (
        str(out_file.relative_to(ROOT))
        if result.get("heatmap_saved") and out_file.is_file()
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
        "is_experimental": True,
        "metric_scale_calibrated": False,
        "physical_depth_cm": None,
        "physical_volume_cm3": None,
        "physical_volume_liters": None,
        **result,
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
        "capabilities": get_monocular_depth_capabilities(),
        "maintenance": maintenance,
    }
