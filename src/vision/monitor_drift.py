"""Monitor batch drift in detection rates, confidence, and image statistics.

1) Build baseline summary JSON from a reference image folder:
    python src/vision/monitor_drift.py --build-baseline --source data/bengaluru/yolo_split/images/val

2) Check a new batch against the baseline:
    python src/vision/monitor_drift.py --source data/bengaluru/yolo_split/images/test --limit 25
"""
import argparse
import json
import os
import sys
from collections import Counter
from pathlib import Path

os.environ.setdefault("YOLO_CONFIG_DIR", str(Path("runs/.ultralytics").resolve()))

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from src.vision.inference import DEFAULT_WEIGHTS, run_inference  # noqa: E402

DEFAULT_CONF = 0.143

CLASSES = ["longitudinal_crack", "transverse_crack", "alligator_crack", "pothole"]
IMG_EXTS = {".jpg", ".jpeg", ".png"}


def compute_batch_stats(source: Path, weights: str, conf: float, device: str, limit: int):
    files = sorted(p for p in source.iterdir() if p.suffix.lower() in IMG_EXTS)
    if limit > 0:
        files = files[:limit]
    if not files:
        raise SystemExit(f"No images found in {source}")

    det_counts = Counter()
    confs = []
    brightness_vals = []
    blur_vals = []

    for ip in files:
        img = cv2.imread(str(ip))
        if img is None:
            continue
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        brightness_vals.append(float(gray.mean()))
        blur_vals.append(float(cv2.Laplacian(gray, cv2.CV_64F).var()))

        res = run_inference(img, image_id=ip.stem, conf_threshold=conf, weights=weights, device=device)
        for d in res["detections"]:
            det_counts[d["class_name"]] += 1
            confs.append(float(d["confidence"]))

    n_imgs = len(brightness_vals)
    rates = {c: round(det_counts[c] / n_imgs, 4) for c in CLASSES}
    rates["total"] = round(sum(det_counts.values()) / n_imgs, 4)

    conf_arr = np.asarray(confs, dtype=float) if confs else np.asarray([0.0], dtype=float)
    bright_arr = np.asarray(brightness_vals, dtype=float)
    blur_arr = np.asarray(blur_vals, dtype=float)

    return {
        "n_images": n_imgs,
        "conf_threshold": conf,
        "detection_rate_per_image": rates,
        "confidence": {
            "count": len(confs),
            "mean": round(float(conf_arr.mean()), 4),
            "std": round(float(conf_arr.std()), 4),
            "p25": round(float(np.percentile(conf_arr, 25)), 4),
            "p50": round(float(np.percentile(conf_arr, 50)), 4),
            "p75": round(float(np.percentile(conf_arr, 75)), 4),
        },
        "image_stats": {
            "brightness_mean": round(float(bright_arr.mean()), 2),
            "brightness_std": round(float(bright_arr.std()), 2),
            "blur_laplacian_mean": round(float(blur_arr.mean()), 2),
            "blur_laplacian_std": round(float(blur_arr.std()), 2),
        },
    }


def compare_with_baseline(base: dict, curr: dict, rate_rel_tol: float, conf_tol: float, z_tol: float):
    flags = []
    print(f"Baseline images: {base['n_images']} | Current batch images: {curr['n_images']}")
    print("\n--- Per-Class Detection Rate (detections / image) ---")
    print(f"{'class':<22}{'base':>10}{'curr':>10}{'rel_diff':>12}")
    for c in CLASSES + ["total"]:
        b_r = base["detection_rate_per_image"][c]
        c_r = curr["detection_rate_per_image"][c]
        rel = (c_r - b_r) / b_r if b_r > 0 else (1.0 if c_r > 0 else 0.0)
        print(f"{c:<22}{b_r:>10.4f}{c_r:>10.4f}{rel:>+11.1%}")
        if abs(c_r - b_r) > 0.05 and abs(rel) > rate_rel_tol:
            flags.append(f"rate_drift:{c} ({b_r:.3f} -> {c_r:.3f})")

    bc, cc = base["confidence"], curr["confidence"]
    print("\n--- Confidence Distribution ---")
    print(f"  mean: {bc['mean']:.4f} -> {cc['mean']:.4f} | p50: {bc['p50']:.4f} -> {cc['p50']:.4f}")
    if abs(cc["mean"] - bc["mean"]) > conf_tol:
        flags.append(f"confidence_drift (mean {bc['mean']:.3f} -> {cc['mean']:.3f})")

    bi, ci = base["image_stats"], curr["image_stats"]
    b_z = abs(ci["brightness_mean"] - bi["brightness_mean"]) / max(bi["brightness_std"], 1e-6)
    l_z = abs(ci["blur_laplacian_mean"] - bi["blur_laplacian_mean"]) / max(bi["blur_laplacian_std"], 1e-6)
    print("\n--- Image Statistics ---")
    print(f"  brightness_mean: {bi['brightness_mean']:.1f} -> {ci['brightness_mean']:.1f} (z={b_z:.2f})")
    print(f"  blur_laplacian : {bi['blur_laplacian_mean']:.1f} -> {ci['blur_laplacian_mean']:.1f} (z={l_z:.2f})")
    if b_z > z_tol:
        flags.append(f"brightness_drift (z={b_z:.2f})")
    if l_z > z_tol:
        flags.append(f"blur_drift (z={l_z:.2f})")

    status = "DRIFT_DETECTED" if flags else "OK"
    print(f"\nSTATUS: {status}")
    for f in flags:
        print(f"  - {f}")
    return flags


def main():
    ap = argparse.ArgumentParser(description="Monitor batch drift vs baseline statistics.")
    ap.add_argument("--source", required=True, help="Folder of images to evaluate.")
    ap.add_argument("--baseline", default="docs/monitoring_baseline.json")
    ap.add_argument("--build-baseline", action="store_true")
    ap.add_argument("--weights", default=DEFAULT_WEIGHTS)
    ap.add_argument("--conf", type=float, default=DEFAULT_CONF)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--rate-rel-tol", type=float, default=0.50)
    ap.add_argument("--conf-tol", type=float, default=0.08)
    ap.add_argument("--z-tol", type=float, default=2.0)
    ap.add_argument("--fail-on-drift", action="store_true")
    args = ap.parse_args()

    stats = compute_batch_stats(Path(args.source), args.weights, args.conf, args.device, args.limit)
    base_path = Path(args.baseline)

    if args.build_baseline:
        base_path.parent.mkdir(parents=True, exist_ok=True)
        base_path.write_text(json.dumps(stats, indent=2), encoding="utf-8")
        print(f"Saved monitoring baseline ({stats['n_images']} images) to {base_path}")
        return

    if not base_path.exists():
        raise SystemExit(f"Baseline file not found: {base_path}. Run with --build-baseline first.")
    base = json.loads(base_path.read_text(encoding="utf-8"))
    flags = compare_with_baseline(base, stats, args.rate_rel_tol, args.conf_tol, args.z_tol)
    if flags and args.fail_on_drift:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
