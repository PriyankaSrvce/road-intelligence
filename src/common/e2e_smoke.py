"""End-to-end pipeline smoke test: frames -> detections -> segments -> score -> map.

Reads a few Bengaluru test frames + GPS metadata, runs Vision inference
(Schema 1.0), maps frames to road_segment_id, computes a placeholder
condition score (0-100) and band, and writes GeoJSON + JSON to runs/e2e_smoke/.

Run from repo root:
    python src/common/e2e_smoke.py --weights models/yolov8s_blr_rdd_ft.pt --conf 0.143
"""
import argparse
import json
import os
import sys
from collections import defaultdict
from pathlib import Path

os.environ.setdefault("YOLO_CONFIG_DIR", str(Path("runs/.ultralytics").resolve()))

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from src.vision.inference import DEFAULT_WEIGHTS, run_inference, to_db_rows  # noqa: E402

CLASS_WEIGHTS = {0: 10.0, 1: 12.0, 2: 20.0, 3: 30.0}
IMG_EXTS = {".jpg", ".jpeg", ".png"}


def score_band(score: float) -> str:
    if score <= 25:
        return "Good"
    if score <= 50:
        return "Fair"
    if score <= 75:
        return "Poor"
    return "Very Poor"


def main():
    ap = argparse.ArgumentParser(description="End-to-end smoke test on Bengaluru frames.")
    ap.add_argument("--images", default="data/bengaluru/yolo_split/images/test")
    ap.add_argument("--meta", default="data/bengaluru/yolo_all/frames_meta.csv")
    ap.add_argument("--weights", default=DEFAULT_WEIGHTS)
    ap.add_argument("--conf", type=float, default=0.143)
    ap.add_argument("--limit", type=int, default=5)
    ap.add_argument("--out", default="runs/e2e_smoke")
    args = ap.parse_args()

    img_dir = Path(args.images)
    files = sorted(p for p in img_dir.iterdir() if p.suffix.lower() in IMG_EXTS)[: args.limit]
    if not files:
        raise SystemExit(f"No images found in {img_dir}")

    meta_df = pd.read_csv(args.meta).set_index("image_id")
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    det_results = []
    db_rows = []
    seg_buckets = defaultdict(list)

    for idx, ip in enumerate(files):
        res = run_inference(ip, conf_threshold=args.conf, weights=args.weights, device="cpu")
        det_results.append(res)
        db_rows.extend(to_db_rows(res))

        row = meta_df.loc[ip.stem] if ip.stem in meta_df.index else None
        session = str(row["session"]) if row is not None else ip.stem.rsplit("_frame_", 1)[0]
        lat = float(row["latitude"]) if row is not None else 12.93
        lon = float(row["longitude"]) if row is not None else 77.60
        seg_id = f"RS_{idx + 1:03d}"
        seg_buckets[seg_id].append((session, lat, lon, res))

    features = []
    seg_summary = []
    for seg_id, items in sorted(seg_buckets.items()):
        lats = [it[1] for it in items]
        lons = [it[2] for it in items]
        raw_score = 0.0
        n_dets = 0
        for _, _, _, res in items:
            n_dets += res["num_detections"]
            for d in res["detections"]:
                raw_score += CLASS_WEIGHTS.get(d["class_id"], 10.0) * (0.5 + d["area_ratio"])
        score = round(min(100.0, raw_score), 1)
        band = score_band(score)
        seg_summary.append({
            "road_segment_id": seg_id,
            "session": items[0][0],
            "frames": len(items),
            "detections": n_dets,
            "condition_score": score,
            "score_band": band,
            "latitude": round(sum(lats) / len(lats), 6),
            "longitude": round(sum(lons) / len(lons), 6),
        })
        features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [seg_summary[-1]["longitude"], seg_summary[-1]["latitude"]]},
            "properties": seg_summary[-1],
        })

    (out_dir / "detections.json").write_text(json.dumps(det_results, indent=2), encoding="utf-8")
    (out_dir / "db_rows.json").write_text(json.dumps(db_rows, indent=2), encoding="utf-8")
    (out_dir / "segments_map.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": features}, indent=2),
        encoding="utf-8",
    )

    print(f"Processed {len(files)} frames -> {len(db_rows)} DB detection rows -> {len(seg_summary)} segments")
    print(pd.DataFrame(seg_summary).to_string(index=False))
    print(f"\nSaved E2E outputs to {out_dir}")


if __name__ == "__main__":
    main()
