"""Field-data endpoints for UrbanRoadAI.

Serves real survey detections, GPS tracks, segment condition history,
model evaluation artifacts, and extracted road images without modifying
the demo SQLite records.
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import math
import sqlite3
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse, Response

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
DOCS = ROOT / "docs"

DETECTIONS_CSV = DATA / "detections.csv"
FRAMES_CSV = DATA / "frames_geotagged.csv"
CLIPS_CSV = DATA / "clips_manifest.csv"
GPS_FILE = DATA / "gps" / "20261015-085435_morning_college.gpx"
REAL_DB_PATH = DATA / "roads_real.db"

router = APIRouter(prefix="/field", tags=["Field Data"])


def read_csv(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        raise HTTPException(404, f"Data file not found: {path.name}")
    with path.open("r", encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file))


def read_csv_optional(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        return []
    with path.open("r", encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file))


def number(value) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (ValueError, TypeError):
        return None


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _parse_wkt_linestring(wkt: str | None) -> list[list[float]]:
    if not wkt or not wkt.startswith("LINESTRING("):
        return []
    inner = wkt[len("LINESTRING("):-1]
    coords: list[list[float]] = []
    for pair in inner.split(","):
        parts = pair.strip().split()
        if len(parts) >= 2:
            lon = number(parts[0])
            lat = number(parts[1])
            if lon is not None and lat is not None:
                coords.append([lon, lat])
    return coords


def _parse_gpx() -> dict:
    if not GPS_FILE.exists():
        raise HTTPException(404, "GPX route file not found")

    try:
        root = ET.parse(GPS_FILE).getroot()
    except ET.ParseError as exc:
        raise HTTPException(500, f"Invalid GPX file: {exc}")

    coordinates: list[list[float]] = []
    timestamps: list[str] = []

    for element in root.iter():
        if element.tag.split("}")[-1] != "trkpt":
            continue
        lat = number(element.attrib.get("lat"))
        lon = number(element.attrib.get("lon"))
        if lat is None or lon is None:
            continue
        coordinates.append([lon, lat])
        for child in element:
            if child.tag.split("}")[-1] == "time" and child.text:
                timestamps.append(child.text.strip())

    if not coordinates:
        raise HTTPException(404, "No GPS track points found")

    total_m = 0.0
    speeds_kmh: list[float] = []
    moving_speeds_kmh: list[float] = []
    parsed_times: list[float] = []

    for ts in timestamps:
        try:
            parsed_times.append(
                dt.datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()
            )
        except ValueError:
            pass

    for i in range(len(coordinates) - 1):
        lon1, lat1 = coordinates[i]
        lon2, lat2 = coordinates[i + 1]
        d_m = _haversine_m(lat1, lon1, lat2, lon2)
        total_m += d_m
        if i + 1 < len(parsed_times):
            dt_s = parsed_times[i + 1] - parsed_times[i]
            if dt_s > 0:
                spd = (d_m / dt_s) * 3.6
                if spd < 120:
                    speeds_kmh.append(spd)
                    if spd >= 2.0:
                        moving_speeds_kmh.append(spd)

    duration_s = (
        round(parsed_times[-1] - parsed_times[0], 1)
        if len(parsed_times) >= 2
        else None
    )
    lats = [c[1] for c in coordinates]
    lons = [c[0] for c in coordinates]

    return {
        "coordinates": coordinates,
        "timestamps": timestamps,
        "distance_km": round(total_m / 1000.0, 2),
        "duration_s": duration_s,
        "avg_speed_kmh": round(sum(speeds_kmh) / len(speeds_kmh), 1) if speeds_kmh else None,
        "moving_avg_speed_kmh": (
            round(sum(moving_speeds_kmh) / len(moving_speeds_kmh), 1)
            if moving_speeds_kmh
            else None
        ),
        "max_speed_kmh": round(max(speeds_kmh), 1) if speeds_kmh else None,
        "start_time": timestamps[0] if timestamps else None,
        "end_time": timestamps[-1] if timestamps else None,
        "bounds": {
            "min_lat": min(lats),
            "max_lat": max(lats),
            "min_lon": min(lons),
            "max_lon": max(lons),
        },
    }


def _build_frame_segment_lookup() -> dict[str, str]:
    if not REAL_DB_PATH.exists():
        return {}
    con = sqlite3.connect(str(REAL_DB_PATH))
    con.row_factory = sqlite3.Row
    try:
        rows = con.execute(
            "SELECT file_path, segment_id FROM images WHERE file_path IS NOT NULL"
        ).fetchall()
        return {r["file_path"]: r["segment_id"] for r in rows if r["segment_id"]}
    finally:
        con.close()


@router.get("/detections")
def field_detections(
    limit: int = Query(500, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    class_name: str | None = None,
    min_conf: float | None = Query(None, ge=0.0, le=1.0),
    clip_file: str | None = None,
    search: str | None = None,
):
    """Return actual field detections from the project CSV."""
    rows = read_csv(DETECTIONS_CSV)
    seg_lookup = _build_frame_segment_lookup()

    enriched = []
    for idx, row in enumerate(rows, start=1):
        item = dict(row)
        item["detection_id"] = f"DET-{idx:04d}"
        for key in (
            "t_s", "lat", "lon", "speed_kmh", "conf",
            "x1", "y1", "x2", "y2", "area_ratio",
        ):
            item[key] = number(item.get(key))

        image_path = item.get("path", "")
        item["image_url"] = (
            "/api/field/image?path=" + quote(image_path, safe="")
            if image_path
            else None
        )
        item["annotated_url"] = (
            "/api/field/annotated-image?detection_id=" + quote(item["detection_id"], safe="")
            if image_path
            else None
        )
        item["segment_id"] = seg_lookup.get(image_path)
        item["gps_tagged"] = item.get("lat") is not None and item.get("lon") is not None
        enriched.append(item)

    if class_name and class_name.lower() != "all":
        enriched = [
            row for row in enriched
            if (row.get("class_name") or "").lower() == class_name.lower()
        ]
    if min_conf is not None:
        enriched = [
            row for row in enriched
            if row.get("conf") is not None and row["conf"] >= min_conf
        ]
    if clip_file and clip_file.lower() != "all":
        enriched = [
            row for row in enriched
            if (row.get("clip_file") or "") == clip_file
        ]
    if search:
        q = search.strip().lower()
        enriched = [
            row for row in enriched
            if q in (row.get("detection_id") or "").lower()
            or q in (row.get("class_name") or "").lower()
            or q in (row.get("clip_file") or "").lower()
            or q in (row.get("segment_id") or "").lower()
            or q in (row.get("path") or "").lower()
        ]

    total = len(enriched)
    selected = enriched[offset:offset + limit]

    return {
        "source": "data/detections.csv",
        "data_type": "real_field_data",
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": selected,
    }


@router.get("/surveys")
def field_surveys():
    """Return clip-level survey metadata, frame extraction counts, and detection counts."""
    clips = read_csv(CLIPS_CSV)
    detections = read_csv(DETECTIONS_CSV)
    frames = read_csv_optional(FRAMES_CSV)

    detection_counts: Counter[str] = Counter()
    for row in detections:
        detection_counts[row.get("clip_file", "")] += 1

    kept_counts: Counter[str] = Counter()
    rejected_counts: Counter[str] = Counter()
    sample_frame_by_clip: dict[str, str] = {}
    for row in frames:
        clip = row.get("clip_file", "")
        if row.get("status") == "kept":
            kept_counts[clip] += 1
            if clip not in sample_frame_by_clip and row.get("path"):
                sample_frame_by_clip[clip] = row["path"]
        else:
            rejected_counts[clip] += 1

    surveys = []
    for clip in clips:
        name = clip.get("clip_file", "")
        sample_path = sample_frame_by_clip.get(name)
        surveys.append({
            **clip,
            "duration_s": number(clip.get("duration_s")),
            "detection_count": detection_counts.get(name, 0),
            "kept_frames": kept_counts.get(name, 0),
            "rejected_frames": rejected_counts.get(name, 0),
            "sample_image_url": (
                "/api/field/image?path=" + quote(sample_path, safe="")
                if sample_path
                else None
            ),
            "data_type": "real_field_data",
        })

    db_survey = None
    if REAL_DB_PATH.exists():
        con = sqlite3.connect(str(REAL_DB_PATH))
        con.row_factory = sqlite3.Row
        try:
            row = con.execute("SELECT * FROM surveys LIMIT 1").fetchone()
            if row:
                db_survey = dict(row)
        finally:
            con.close()

    return {
        "source": "data/clips_manifest.csv",
        "total": len(surveys),
        "total_frames_extracted": len(frames),
        "kept_frames": sum(kept_counts.values()),
        "rejected_frames": sum(rejected_counts.values()),
        "db_survey": db_survey,
        "items": surveys,
    }


@router.get("/route")
def field_route():
    """Return the recorded GPX track as GeoJSON with telemetry metrics."""
    gpx = _parse_gpx()
    return {
        "source": str(GPS_FILE.relative_to(ROOT)),
        "data_type": "real_gps_track",
        "point_count": len(gpx["coordinates"]),
        "distance_km": gpx["distance_km"],
        "duration_s": gpx["duration_s"],
        "avg_speed_kmh": gpx["avg_speed_kmh"],
        "moving_avg_speed_kmh": gpx["moving_avg_speed_kmh"],
        "max_speed_kmh": gpx["max_speed_kmh"],
        "start_time": gpx["start_time"],
        "end_time": gpx["end_time"],
        "bounds": gpx["bounds"],
        "geojson": {
            "type": "Feature",
            "properties": {
                "name": "Morning Drive — Jnana Ganga Nagar to RVCE",
                "format": "GPX",
                "distance_km": gpx["distance_km"],
            },
            "geometry": {
                "type": "LineString",
                "coordinates": gpx["coordinates"],
            },
        },
        "timestamps": gpx["timestamps"],
    }


@router.get("/summary")
def field_summary():
    """Return verified real-survey metrics from roads_real.db, CSVs, and GPX."""
    if not REAL_DB_PATH.exists():
        raise HTTPException(404, "Real survey database (data/roads_real.db) not found")

    gpx = _parse_gpx()
    detections = read_csv(DETECTIONS_CSV)
    frames = read_csv_optional(FRAMES_CSV)
    clips = read_csv_optional(CLIPS_CSV)

    # Class distribution + uncalibrated mean confidence from detections.csv
    cls_counts: Counter[str] = Counter()
    cls_confs: dict[str, list[float]] = {}
    all_confs: list[float] = []
    for row in detections:
        cname = row.get("class_name") or "unknown"
        cls_counts[cname] += 1
        cval = number(row.get("conf"))
        if cval is not None:
            cls_confs.setdefault(cname, []).append(cval)
            all_confs.append(cval)

    total_det = len(detections)
    class_id_map = {
        "pothole": 3,
        "alligator_crack": 2,
        "longitudinal_crack": 0,
        "transverse_crack": 1,
    }
    class_dist = []
    for cname, cnt in cls_counts.most_common():
        confs = cls_confs.get(cname, [])
        class_dist.append({
            "class_id": class_id_map.get(cname, -1),
            "class_name": cname,
            "count": cnt,
            "pct": round((cnt / total_det) * 100.0, 1) if total_det else 0.0,
            "mean_conf": round(sum(confs) / len(confs), 3) if confs else None,
        })

    con = sqlite3.connect(str(REAL_DB_PATH))
    con.row_factory = sqlite3.Row
    try:
        corridor_row = con.execute("SELECT * FROM corridors LIMIT 1").fetchone()
        survey_row = con.execute("SELECT * FROM surveys LIMIT 1").fetchone()
        seg_count = con.execute("SELECT COUNT(*) FROM road_segments").fetchone()[0]
        img_count = con.execute("SELECT COUNT(*) FROM images").fetchone()[0]
        det_count = con.execute("SELECT COUNT(*) FROM damage_detections").fetchone()[0]
        srv_count = con.execute("SELECT COUNT(*) FROM surveys").fetchone()[0]

        band_rows = con.execute(
            "SELECT band, COUNT(*) AS count FROM condition_history GROUP BY band"
        ).fetchall()
        band_map = {r["band"]: r["count"] for r in band_rows}
        band_order = ["good", "fair", "poor", "very_poor"]
        condition_dist = [
            {
                "band": b,
                "count": band_map.get(b, 0),
                "pct": round((band_map.get(b, 0) / seg_count) * 100.0, 1) if seg_count else 0.0,
            }
            for b in band_order
        ]

        seg_rows = con.execute(
            """SELECT r.segment_id, r.corridor_id, r.osm_way_id, r.road_name,
                      r.road_type, r.length_m, r.geom_wkt,
                      c.score, c.band, c.n_defects, c.defect_density
               FROM road_segments r
               LEFT JOIN condition_history c ON r.segment_id = c.segment_id
               ORDER BY r.segment_id"""
        ).fetchall()

        segments = []
        cum_m = 0.0
        km_buckets: dict[int, dict] = {}
        band_rank = {"good": 0, "fair": 1, "poor": 2, "very_poor": 3}

        for r in seg_rows:
            length_m = r["length_m"] or 0.0
            start_km = round(cum_m / 1000.0, 2)
            cum_m += length_m
            end_km = round(cum_m / 1000.0, 2)
            seg_item = {
                "segment_id": r["segment_id"],
                "corridor_id": r["corridor_id"],
                "osm_way_id": r["osm_way_id"],
                "road_name": r["road_name"],
                "road_type": r["road_type"],
                "length_m": length_m,
                "start_km": start_km,
                "end_km": end_km,
                "score": r["score"],
                "band": r["band"],
                "n_defects": r["n_defects"] or 0,
                "defect_density": r["defect_density"] or 0.0,
                "coordinates": _parse_wkt_linestring(r["geom_wkt"]),
            }
            segments.append(seg_item)

            bucket_idx = int(start_km)
            b_entry = km_buckets.setdefault(
                bucket_idx,
                {
                    "label": f"km {bucket_idx}.0–{bucket_idx + 1}.0",
                    "km_index": bucket_idx,
                    "segments": 0,
                    "length_m": 0.0,
                    "n_defects": 0,
                    "scores": [],
                    "worst_band": "good",
                },
            )
            b_entry["segments"] += 1
            b_entry["length_m"] += length_m
            b_entry["n_defects"] += r["n_defects"] or 0
            if r["score"] is not None:
                b_entry["scores"].append(r["score"])
            if r["band"] and band_rank.get(r["band"], -1) > band_rank.get(b_entry["worst_band"], -1):
                b_entry["worst_band"] = r["band"]

        km_bins = []
        for idx in sorted(km_buckets.keys()):
            b = km_buckets[idx]
            len_km = b["length_m"] / 1000.0
            km_bins.append({
                "label": f"km {idx}.0–{min(idx + 1.0, round(cum_m / 1000.0, 2)):.2f}" if idx == max(km_buckets.keys()) else b["label"],
                "segments": b["segments"],
                "length_km": round(len_km, 2),
                "n_defects": b["n_defects"],
                "defects_per_km": round(b["n_defects"] / len_km, 1) if len_km > 0 else 0.0,
                "mean_score": round(sum(b["scores"]) / len(b["scores"]), 1) if b["scores"] else None,
                "worst_band": b["worst_band"],
            })

        total_km = round(cum_m / 1000.0, 2)
        kept_frames = sum(1 for f in frames if f.get("status") == "kept")
        rejected_frames = sum(1 for f in frames if f.get("status") != "kept")

        return {
            "source": "data/roads_real.db",
            "data_type": "real_field_data",
            "corridor": {
                **(dict(corridor_row) if corridor_row else {}),
                "distance_km": total_km or gpx["distance_km"],
                "gpx_distance_km": gpx["distance_km"],
                "trackpoints": len(gpx["coordinates"]),
                "start_time": gpx["start_time"],
                "end_time": gpx["end_time"],
                "avg_speed_kmh": gpx["avg_speed_kmh"],
                "moving_avg_speed_kmh": gpx["moving_avg_speed_kmh"],
                "max_speed_kmh": gpx["max_speed_kmh"],
            },
            "survey": {
                **(dict(survey_row) if survey_row else {}),
                "total_clips": len(clips),
                "total_frames_extracted": len(frames),
                "frames_kept": kept_frames,
                "frames_rejected": rejected_frames,
            },
            "counts": {
                "segments": seg_count,
                "images": img_count,
                "detections": det_count,
                "surveys": srv_count,
            },
            "defect_density_per_km": round(det_count / total_km, 2) if total_km > 0 else 0.0,
            "mean_confidence": round(sum(all_confs) / len(all_confs), 3) if all_confs else None,
            "class_distribution": class_dist,
            "condition_distribution": condition_dist,
            "segments": segments,
            "km_bins": km_bins,
            "data_integrity": {
                "gnss_mode": "Standard GNSS (Single Receiver, RTK not available)",
                "sensor_mode": "Forward Monocular Dashcam (1280×720, Depth Sensor: Not Available)",
                "model_name": "yolov8s_rdd_india_baseline (conf ≥ 0.15)",
                "confidence_note": "Uncalibrated model confidence; not ground-truth severity",
                "condition_note": "Project condition score (not validated ASTM D6433 PCI)",
                "physical_measurements": "Not available (monocular dashcam only)",
            },
        }
    finally:
        con.close()


@router.get("/eval")
def field_eval():
    """Return real evaluation JSON, model comparison CSV, and manual review results."""
    eval_path = DOCS / "eval_results.json"
    eval_data = json.loads(eval_path.read_text()) if eval_path.exists() else None
    model_comparison = read_csv_optional(DOCS / "model_comparison.csv")
    manual_review = read_csv_optional(DOCS / "manual_review.csv")
    rdd_counts = read_csv_optional(DOCS / "rdd2022_india_class_counts.csv")
    baseline_metrics = read_csv_optional(DOCS / "baseline_yolov8s_metrics.csv")

    for row in manual_review:
        p = row.get("path", "")
        row["image_url"] = (
            "/api/field/image?path=" + quote(p, safe="") if p else None
        )
        row["conf"] = number(row.get("conf"))

    figures = {}
    for key, rel in {
        "confusion_matrix": "docs/figures/bengaluru_cm.png",
        "qualitative": "docs/figures/bengaluru_qual.png",
        "review_grid": "docs/figures/diag/review_top24.jpg",
    }.items():
        if (ROOT / rel).exists():
            figures[key] = "/api/field/image?path=" + quote(rel, safe="")

    return {
        "eval_results": eval_data,
        "model_comparison": model_comparison,
        "manual_review": manual_review,
        "rdd_class_counts": rdd_counts,
        "baseline_metrics": baseline_metrics,
        "figures": figures,
    }


@router.get("/image")
def field_image(path: str = Query(...)):
    """Serve an extracted image or diagnostic figure, restricted to the project directory."""
    candidate = (ROOT / path).resolve()

    try:
        candidate.relative_to(ROOT.resolve())
    except ValueError:
        raise HTTPException(403, "Access outside project directory denied")

    if candidate.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
        raise HTTPException(400, "Unsupported image format")

    if not candidate.is_file():
        raise HTTPException(404, "Image not found")

    return FileResponse(candidate)


@router.get("/annotated-image")
def field_annotated_image(detection_id: str = Query(...)):
    """Render and serve the road frame with the YOLO bounding box annotated."""
    import cv2

    rows = read_csv(DETECTIONS_CSV)
    target = None
    for idx, row in enumerate(rows, start=1):
        did = f"DET-{idx:04d}"
        if did == detection_id:
            target = dict(row)
            target["detection_id"] = did
            break

    if target is None:
        raise HTTPException(404, f"Detection '{detection_id}' not found")

    rel_path = target.get("path", "")
    candidate = (ROOT / rel_path).resolve()
    try:
        candidate.relative_to(ROOT.resolve())
    except ValueError:
        raise HTTPException(403, "Access outside project directory denied")

    if not candidate.is_file():
        raise HTTPException(404, "Image not found")

    img = cv2.imread(str(candidate))
    if img is None:
        raise HTTPException(500, "Could not decode source image")

    color_bgr = {
        "longitudinal_crack": (235, 99, 37),
        "transverse_crack": (6, 119, 217),
        "alligator_crack": (178, 145, 8),
        "pothole": (38, 38, 220),
    }.get((target.get("class_name") or "").lower(), (37, 99, 235))

    x1 = number(target.get("x1"))
    y1 = number(target.get("y1"))
    x2 = number(target.get("x2"))
    y2 = number(target.get("y2"))
    conf = number(target.get("conf"))
    if None not in (x1, y1, x2, y2):
        ix1, iy1, ix2, iy2 = int(round(x1)), int(round(y1)), int(round(x2)), int(round(y2))
        cv2.rectangle(img, (ix1, iy1), (ix2, iy2), color_bgr, 3)
        conf_str = f" {conf * 100:.1f}%" if conf is not None else ""
        label = f"{target.get('detection_id')} {target.get('class_name')}{conf_str}"
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 2)
        top = max(0, iy1 - th - 10)
        cv2.rectangle(img, (ix1, top), (ix1 + tw + 10, max(top + th + 8, iy1)), color_bgr, -1)
        cv2.putText(
            img,
            label,
            (ix1 + 5, max(th + 3, iy1 - 4)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            (255, 255, 255),
            2,
            cv2.LINE_AA,
        )

    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 92])
    if not ok:
        raise HTTPException(500, "Failed to encode annotated image")
    return Response(content=buf.tobytes(), media_type="image/jpeg")


@router.get("/segments/{segment_id}")
def field_segment_detail(segment_id: str):
    """Return full geospatial, condition, matching detection, and triage details for a segment."""
    if not REAL_DB_PATH.exists():
        raise HTTPException(404, "Real survey database (data/roads_real.db) not found")

    from src.prediction.maintenance import generate_maintenance_recommendation

    con = sqlite3.connect(str(REAL_DB_PATH))
    con.row_factory = sqlite3.Row
    try:
        row = con.execute(
            """SELECT r.segment_id, r.corridor_id, r.osm_way_id, r.road_name,
                      r.road_type, r.length_m, r.geom_wkt,
                      c.score, c.band, c.n_defects, c.defect_density, c.survey_date
               FROM road_segments r
               LEFT JOIN condition_history c ON r.segment_id = c.segment_id
               WHERE r.segment_id = ?""",
            (segment_id,),
        ).fetchone()
        if not row:
            raise HTTPException(404, f"Segment '{segment_id}' not found")
    finally:
        con.close()

    rows = read_csv(DETECTIONS_CSV)
    seg_lookup = _build_frame_segment_lookup()
    matching = []
    class_counts: Counter[str] = Counter()
    for idx, r in enumerate(rows, start=1):
        img_path = r.get("path", "")
        if seg_lookup.get(img_path) != segment_id:
            continue
        cname = r.get("class_name") or "unknown"
        class_counts[cname] += 1
        matching.append({
            "detection_id": f"DET-{idx:04d}",
            "class_name": cname,
            "conf": number(r.get("conf")),
            "lat": number(r.get("lat")),
            "lon": number(r.get("lon")),
            "t_s": number(r.get("t_s")),
            "utc_time": r.get("utc_time"),
            "image_url": "/api/field/image?path=" + quote(img_path, safe="") if img_path else None,
        })

    primary_class = class_counts.most_common(1)[0][0] if class_counts else "longitudinal_crack"
    maintenance = generate_maintenance_recommendation(
        class_name=primary_class,
        segment_id=row["segment_id"],
        segment_band=row["band"],
        segment_score=row["score"],
        segment_n_defects=row["n_defects"] or len(matching),
        nearby_defects_count=len(matching),
        gps_tagged=True,
    )

    return {
        "segment_id": row["segment_id"],
        "corridor_id": row["corridor_id"],
        "osm_way_id": row["osm_way_id"],
        "road_name": row["road_name"],
        "road_type": row["road_type"],
        "length_m": row["length_m"],
        "score": row["score"],
        "band": row["band"],
        "n_defects": row["n_defects"] or len(matching),
        "defect_density": row["defect_density"] or 0.0,
        "survey_date": row["survey_date"],
        "coordinates": _parse_wkt_linestring(row["geom_wkt"]),
        "class_breakdown": dict(class_counts),
        "detections": matching,
        "maintenance": maintenance,
    }


@router.get("/gis-scope")
def field_gis_scope(
    corridor_id: str = Query("ALL"),
    inspection_id: str = Query("ALL"),
):
    """Unified multi-area & multi-survey GIS payload preserving baseline RT_20261015_AM data."""
    from src.api.inspections import (
        _ensure_inspection_tables,
        _media_url,
        list_available_corridors,
    )
    from src.db.db import get_db

    areas = list_available_corridors()["items"]
    include_baseline = corridor_id in ("ALL", "RT_20261015_AM") and inspection_id in (
        "ALL",
        "BASELINE_JNANABHARATHI",
    )

    surveys: list[dict] = []
    if corridor_id in ("ALL", "RT_20261015_AM"):
        surveys.append({
            "inspection_id": "BASELINE_JNANABHARATHI",
            "name": "Jnanabharathi Baseline Survey (15 Oct 2026)",
            "corridor_id": "RT_20261015_AM",
            "inspection_date": "2026-10-15",
            "status": "completed",
            "total_detections": 348,
            "is_baseline": True,
        })

    db = get_db()
    try:
        _ensure_inspection_tables(db)
        all_inspections = db.fetch_all(
            "SELECT inspection_id, name, corridor_id, inspection_date, status, total_detections, geotagged_detections FROM inspections ORDER BY created_at DESC"
        )
        for insp in all_inspections:
            if corridor_id != "ALL" and insp.get("corridor_id") != corridor_id:
                continue
            surveys.append({**insp, "is_baseline": False})

        routes: list[dict] = []
        detections: list[dict] = []
        playback_track: list[dict] = []

        if include_baseline:
            gpx = _parse_gpx()
            routes.append({
                "track_id": "BASELINE_GPX",
                "inspection_id": "BASELINE_JNANABHARATHI",
                "corridor_id": "RT_20261015_AM",
                "label": "Morning Drive — Jnana Ganga Nagar to RVCE",
                "distance_km": gpx["distance_km"],
                "point_count": len(gpx["coordinates"]),
                "geojson": {
                    "type": "Feature",
                    "properties": {
                        "name": "Morning Drive — Jnana Ganga Nagar to RVCE",
                        "corridor_id": "RT_20261015_AM",
                        "inspection_id": "BASELINE_JNANABHARATHI",
                    },
                    "geometry": {
                        "type": "LineString",
                        "coordinates": gpx["coordinates"],
                    },
                },
            })
            for idx, c in enumerate(gpx["coordinates"]):
                playback_track.append({
                    "lon": c[0],
                    "lat": c[1],
                    "ts": gpx["timestamps"][idx] if idx < len(gpx["timestamps"]) else None,
                })

            seg_lookup = _build_frame_segment_lookup()
            for idx, row in enumerate(read_csv(DETECTIONS_CSV), start=1):
                item = dict(row)
                did = f"DET-{idx:04d}"
                item["detection_id"] = did
                item["corridor_id"] = "RT_20261015_AM"
                item["inspection_id"] = "BASELINE_JNANABHARATHI"
                for k in ("t_s", "lat", "lon", "speed_kmh", "conf", "x1", "y1", "x2", "y2", "area_ratio"):
                    item[k] = number(item.get(k))
                img_path = item.get("path", "")
                item["image_url"] = "/api/field/image?path=" + quote(img_path, safe="") if img_path else None
                item["annotated_url"] = "/api/field/annotated-image?detection_id=" + quote(did, safe="") if img_path else None
                item["segment_id"] = seg_lookup.get(img_path)
                item["gps_tagged"] = item.get("lat") is not None and item.get("lon") is not None
                detections.append(item)

        # Uploaded inspection routes and detections filtered by area & survey
        tracks_raw = db.fetch_all(
            """SELECT t.*, i.corridor_id, i.name AS inspection_name
               FROM inspection_gps_tracks t
               JOIN inspections i ON t.inspection_id = i.inspection_id
               ORDER BY t.created_at"""
        )
        for tr in tracks_raw:
            if corridor_id != "ALL" and tr.get("corridor_id") != corridor_id:
                continue
            if inspection_id != "ALL" and tr.get("inspection_id") != inspection_id:
                continue
            routes.append({
                "track_id": tr["track_id"],
                "inspection_id": tr["inspection_id"],
                "corridor_id": tr.get("corridor_id"),
                "label": f"{tr['inspection_name']} ({tr['original_filename']})",
                "distance_km": tr["distance_km"],
                "point_count": tr["point_count"],
                "geojson": json.loads(tr["track_geojson"]),
            })
            if not include_baseline:
                for pt in json.loads(tr["points_json"]):
                    playback_track.append({"lon": pt["lon"], "lat": pt["lat"], "ts": pt.get("ts")})

        dets_raw = db.fetch_all(
            """SELECT d.detection_id, d.inspection_id, d.frame_id, d.class_id,
                      d.class_code, d.class_name, d.confidence,
                      d.x_min, d.y_min, d.x_max, d.y_max, d.area_ratio,
                      d.model_version, d.gps_tagged, d.lat, d.lon, d.segment_id,
                      f.original_path, f.annotated_path, f.image_width, f.image_height,
                      f.captured_at, f.t_s, f.gps_source, i.name AS inspection_name, i.corridor_id
               FROM inspection_detections d
               JOIN inspection_frames f ON d.frame_id = f.frame_id
               JOIN inspections i ON d.inspection_id = i.inspection_id
               ORDER BY i.created_at DESC, d.confidence DESC"""
        )
        for d in dets_raw:
            if corridor_id != "ALL" and d.get("corridor_id") != corridor_id:
                continue
            if inspection_id != "ALL" and d.get("inspection_id") != inspection_id:
                continue
            orig_ref = d.get("original_path") or ""
            ann_ref = d.get("annotated_path") or ""
            detections.append({
                "detection_id": d["detection_id"],
                "path": d["frame_id"],
                "clip_file": d["inspection_name"],
                "corridor_id": d.get("corridor_id"),
                "inspection_id": d["inspection_id"],
                "t_s": d.get("t_s"),
                "utc_time": d.get("captured_at") or "",
                "lat": d.get("lat"),
                "lon": d.get("lon"),
                "speed_kmh": None,
                "class_id": str(d["class_id"]),
                "class_name": d["class_name"],
                "conf": d["confidence"],
                "x1": d["x_min"],
                "y1": d["y_min"],
                "x2": d["x_max"],
                "y2": d["y_max"],
                "area_ratio": d["area_ratio"],
                "gps_quality": d.get("gps_source") if d["gps_tagged"] else "not_geotagged",
                "data_source": "real",
                "image_url": _media_url(orig_ref),
                "annotated_url": _media_url(ann_ref),
                "image_width": d.get("image_width"),
                "image_height": d.get("image_height"),
                "gps_tagged": bool(d["gps_tagged"]),
                "gps_source": d.get("gps_source"),
                "segment_id": d.get("segment_id"),
            })
    finally:
        db.close()

    # Compute overall bounds from routes + geotagged detections
    lats: list[float] = []
    lons: list[float] = []
    for rt in routes:
        geom = rt["geojson"].get("geometry", {})
        if geom.get("type") == "LineString":
            for c in geom.get("coordinates", []):
                lons.append(c[0])
                lats.append(c[1])
        elif geom.get("type") == "Point" and len(geom.get("coordinates", [])) == 2:
            lons.append(geom["coordinates"][0])
            lats.append(geom["coordinates"][1])
    for d in detections:
        if d.get("lat") is not None and d.get("lon") is not None:
            lats.append(d["lat"])
            lons.append(d["lon"])

    bounds = (
        {
            "min_lat": min(lats),
            "max_lat": max(lats),
            "min_lon": min(lons),
            "max_lon": max(lons),
        }
        if lats
        else None
    )

    return {
        "corridor_id": corridor_id,
        "inspection_id": inspection_id,
        "include_baseline_segments": include_baseline,
        "areas": areas,
        "surveys": surveys,
        "routes": routes,
        "detections": detections,
        "playback_track": playback_track,
        "bounds": bounds,
    }
