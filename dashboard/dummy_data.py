"""Dummy data generator for the Team 11 Road Intelligence dashboard.

Generates Bengaluru road segments, condition history, forecasts, and
Schema 1.0 detection JSONs matching docs/shared_decisions.md.
Uses synthetic placeholder road images (never real street photos).
"""
from datetime import date, timedelta
import random

import cv2
import numpy as np
import pandas as pd

MODEL_VERSION = "blr-plus-rdd_seed42_img640_ft"
CONF_THRESHOLD = 0.143

CLASSES = {
    0: {"code": "D00", "name": "longitudinal_crack", "bgr": (255, 140, 0)},
    1: {"code": "D10", "name": "transverse_crack", "bgr": (0, 200, 0)},
    2: {"code": "D20", "name": "alligator_crack", "bgr": (0, 200, 255)},
    3: {"code": "D40", "name": "pothole", "bgr": (0, 0, 255)},
}

BAND_COLORS = {
    "Good": [34, 197, 94, 210],
    "Fair": [234, 179, 8, 210],
    "Poor": [249, 115, 22, 210],
    "Very Poor": [239, 68, 68, 210],
}


def score_to_band(score: float) -> str:
    if score <= 25:
        return "Good"
    if score <= 50:
        return "Fair"
    if score <= 75:
        return "Poor"
    return "Very Poor"


def generate_dummy_data(seed: int = 42):
    rng = random.Random(seed)
    corridors = [
        ("RS_001", "Kanakapura Rd - Konanakunte", "Bommanahalli", 12.8878, 77.5542, 420),
        ("RS_002", "Bannerghatta Rd - Hulimavu", "Bommanahalli", 12.8785, 77.5955, 510),
        ("RS_003", "Outer Ring Rd - JP Nagar", "Jayanagar", 12.9063, 77.5857, 380),
        ("RS_004", "Hosur Rd - Silk Board", "BTM Layout", 12.9177, 77.6238, 600),
        ("RS_005", "Sarjapur Rd - Bellandur", "Mahadevapura", 12.9260, 77.6762, 490),
        ("RS_006", "Mysore Rd - RVCE Gate", "Rajarajeshwari Nagar", 12.9237, 77.4987, 450),
        ("RS_007", "Jayanagar 4th Block Main", "Jayanagar", 12.9250, 77.5838, 310),
        ("RS_008", "Indiranagar 100ft Rd", "East", 12.9784, 77.6408, 390),
        ("RS_009", "Whitefield Main Rd", "Mahadevapura", 12.9698, 77.7499, 540),
        ("RS_010", "Tumkur Rd - Yeshwanthpur", "West", 13.0285, 77.5406, 470),
        ("RS_011", "Electronic City Phase 1", "South", 12.8452, 77.6602, 520),
        ("RS_012", "MG Road - Trinity Circle", "East", 12.9733, 77.6195, 290),
    ]

    seg_rows = []
    hist_rows = []
    det_records = {}
    base_scores = [82, 64, 41, 78, 56, 33, 18, 22, 69, 48, 86, 14]
    today = date(2026, 12, 11)

    for idx, (sid, name, zone, lat, lon, length_m) in enumerate(corridors):
        curr_score = float(base_scores[idx])
        slope = round(rng.uniform(1.2, 4.5), 2)
        pred_30d = min(100.0, round(curr_score + slope * 4.0, 1))
        band = score_to_band(curr_score)
        seg_rows.append({
            "road_segment_id": sid,
            "road_name": name,
            "zone": zone,
            "latitude": lat,
            "longitude": lon,
            "length_m": length_m,
            "condition_score": curr_score,
            "score_band": band,
            "color": BAND_COLORS[band],
            "predicted_30d_score": pred_30d,
            "predicted_30d_band": score_to_band(pred_30d),
            "deterioration_rate_per_week": slope,
        })

        # 6 historical weekly points + 2 forecast points
        for w in range(-5, 3):
            dt = today + timedelta(days=7 * w)
            s = max(0.0, min(100.0, round(curr_score + w * slope + rng.uniform(-1.5, 1.5), 1)))
            if w == 0:
                s = curr_score
            hist_rows.append({
                "road_segment_id": sid,
                "road_name": name,
                "date": dt.isoformat(),
                "condition_score": s,
                "is_forecast": w > 0,
            })

        # Schema 1.0 detection JSON for a 640x960 synthetic frame
        w_px, h_px = 640, 960
        n_dets = 0 if band == "Good" and rng.random() < 0.6 else rng.randint(1, 4)
        dets = []
        for _ in range(n_dets):
            cid = rng.choices([0, 1, 2, 3], weights=[2, 1, 3, 5])[0]
            bw = rng.randint(70, 220)
            bh = rng.randint(60, 200)
            x1 = rng.randint(40, w_px - bw - 40)
            y1 = rng.randint(240, h_px - bh - 40)
            x2, y2 = x1 + bw, y1 + bh
            dets.append({
                "class_id": cid,
                "class_code": CLASSES[cid]["code"],
                "class_name": CLASSES[cid]["name"],
                "confidence": round(rng.uniform(0.18, 0.88), 4),
                "x_min": float(x1),
                "y_min": float(y1),
                "x_max": float(x2),
                "y_max": float(y2),
                "area_ratio": round((bw * bh) / float(w_px * h_px), 6),
                "model_version": MODEL_VERSION,
            })
        dets.sort(key=lambda d: d["confidence"], reverse=True)
        det_records[sid] = {
            "schema_version": "1.0",
            "image_id": f"{sid}_frame_000059",
            "image_width": w_px,
            "image_height": h_px,
            "model_version": MODEL_VERSION,
            "conf_threshold": CONF_THRESHOLD,
            "inference_ms": round(rng.uniform(110.0, 145.0), 1),
            "num_detections": len(dets),
            "detections": dets,
        }

    df_seg = pd.DataFrame(seg_rows).sort_values("predicted_30d_score", ascending=False).reset_index(drop=True)
    df_seg["risk_rank"] = df_seg.index + 1
    df_hist = pd.DataFrame(hist_rows)
    return df_seg, df_hist, det_records


def render_schema_preview(det_record: dict) -> np.ndarray:
    """Create a synthetic asphalt placeholder image and draw Schema 1.0 detections."""
    w = det_record["image_width"]
    h = det_record["image_height"]
    img = np.full((h, w, 3), (82, 84, 88), dtype=np.uint8)
    # Sky / horizon band + lane markings
    cv2.rectangle(img, (0, 0), (w, 180), (190, 175, 160), -1)
    cv2.line(img, (w // 2, 200), (w // 2, h), (220, 220, 220), 4)

    for d in det_record["detections"]:
        x1, y1 = int(d["x_min"]), int(d["y_min"])
        x2, y2 = int(d["x_max"]), int(d["y_max"])
        bgr = CLASSES[d["class_id"]]["bgr"]
        cv2.rectangle(img, (x1, y1), (x2, y2), bgr, 3)
        label = f"{d['class_code']} {d['class_name']} {d['confidence']:.2f}"
        cv2.putText(img, label, (x1, max(24, y1 - 8)), cv2.FONT_HERSHEY_SIMPLEX, 0.6, bgr, 2)

    return cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
