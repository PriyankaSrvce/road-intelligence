"""Monocular depth estimation for UrbanRoadAI using Depth Anything V2 Small (and MiDaS fallback).

Strictly separated from the production YOLOv8s inference pipeline.
Monocular depth models output affine/relative inverse depth without metric scale.
Physical centimetres and metric volume are NEVER reported unless a validated
camera calibration + metric scale factor is explicitly supplied.
"""
from __future__ import annotations

import importlib.util
import time
from functools import lru_cache
from pathlib import Path
from typing import Any

import cv2
import numpy as np

EXPERIMENTAL_LABEL = "EXPERIMENTAL RELATIVE DEPTH ONLY – NO METRIC SCALE"
DEPTH_ANYTHING_MODEL_ID = "depth-anything/Depth-Anything-V2-Small-hf"


def get_monocular_depth_capabilities() -> dict[str, Any]:
    """Report installed libraries and locally cached monocular depth models."""
    has_torch = importlib.util.find_spec("torch") is not None
    has_transformers = importlib.util.find_spec("transformers") is not None
    has_timm = importlib.util.find_spec("timm") is not None

    torch_hub_dir = Path.home() / ".cache" / "torch" / "hub"
    hf_hub_dir = Path.home() / ".cache" / "huggingface" / "hub"

    midas_cached = (torch_hub_dir / "intel-isl_MiDaS_master").exists()
    depth_anything_cached = any(
        "depth-anything" in p.name.lower()
        for p in (hf_hub_dir.glob("models--*") if hf_hub_dir.exists() else [])
    )

    models = [
        {
            "id": "depth_anything_v2_small",
            "name": "Depth Anything V2 Small",
            "hf_repo": DEPTH_ANYTHING_MODEL_ID,
            "backend": "transformers",
            "package_installed": has_transformers and has_torch,
            "weights_cached": depth_anything_cached,
            "ready_offline": has_transformers and has_torch and depth_anything_cached,
            "metric_scale": False,
        },
        {
            "id": "midas_small",
            "name": "MiDaS v2.1 Small",
            "hf_repo": "intel-isl/MiDaS",
            "backend": "torch.hub + timm",
            "package_installed": has_torch and has_timm,
            "weights_cached": midas_cached,
            "ready_offline": has_torch and has_timm and midas_cached,
            "metric_scale": False,
        },
    ]

    return {
        "has_torch": has_torch,
        "has_transformers": has_transformers,
        "has_timm": has_timm,
        "models": models,
        "metric_calibration_available": False,
        "limitations": (
            "Monocular RGB dashcam images lack intrinsic/extrinsic metric scale recovery. "
            "Pretrained models (Depth Anything V2 / MiDaS) provide relative inverse depth only."
        ),
    }


@lru_cache(maxsize=2)
def _load_depth_anything_pipeline(local_only: bool = True):
    """Load and cache Depth Anything V2 Small pipeline for fast repeated inference."""
    from transformers import pipeline

    return pipeline(
        task="depth-estimation",
        model=DEPTH_ANYTHING_MODEL_ID,
        local_files_only=local_only,
        device=-1,
    )


def _save_relative_heatmap(
    norm_depth: np.ndarray,
    bbox: dict[str, float] | None,
    out_path: Path,
) -> None:
    """Render an RGB INFERNO relative-depth heatmap PNG with optional bbox overlay."""
    u8 = np.clip(norm_depth * 255.0, 0, 255).astype(np.uint8)
    heat = cv2.applyColorMap(u8, cv2.COLORMAP_INFERNO)
    if bbox:
        x1 = int(max(0, round(bbox.get("x_min", 0))))
        y1 = int(max(0, round(bbox.get("y_min", 0))))
        x2 = int(min(heat.shape[1] - 1, round(bbox.get("x_max", 0))))
        y2 = int(min(heat.shape[0] - 1, round(bbox.get("y_max", 0))))
        if x2 > x1 and y2 > y1:
            cv2.rectangle(heat, (x1, y1), (x2, y2), (255, 255, 255), 2)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), heat)


def _save_side_by_side(
    img_bgr: np.ndarray,
    norm_depth: np.ndarray,
    bbox: dict[str, float] | None,
    out_path: Path,
) -> None:
    """Save RGB image and INFERNO relative-depth map side by side."""
    rgb_panel = img_bgr.copy()
    u8 = np.clip(norm_depth * 255.0, 0, 255).astype(np.uint8)
    depth_panel = cv2.applyColorMap(u8, cv2.COLORMAP_INFERNO)

    if bbox:
        x1 = int(max(0, round(bbox.get("x_min", 0))))
        y1 = int(max(0, round(bbox.get("y_min", 0))))
        x2 = int(min(img_bgr.shape[1] - 1, round(bbox.get("x_max", 0))))
        y2 = int(min(img_bgr.shape[0] - 1, round(bbox.get("y_max", 0))))
        if x2 > x1 and y2 > y1:
            cv2.rectangle(rgb_panel, (x1, y1), (x2, y2), (38, 38, 220), 2)
            cv2.rectangle(depth_panel, (x1, y1), (x2, y2), (255, 255, 255), 2)

    cv2.putText(
        rgb_panel,
        "RGB Input",
        (14, 28),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.7,
        (255, 255, 255),
        2,
        cv2.LINE_AA,
    )
    cv2.putText(
        depth_panel,
        "Depth Anything V2 (Relative)",
        (14, 28),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.7,
        (255, 255, 255),
        2,
        cv2.LINE_AA,
    )
    combined = np.hstack([rgb_panel, depth_panel])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), combined, [cv2.IMWRITE_JPEG_QUALITY, 92])


def run_monocular_depth_map(
    image_path: Path,
    preferred_model: str = "depth_anything_v2_small",
) -> tuple[np.ndarray, dict[str, Any]]:
    """Run actual monocular depth inference and return (normalized_depth_float32, metadata).

    Convention in Depth Anything V2 / MiDaS:
      - Higher normalized value (closer to 1.0) = closer to camera (foreground).
      - Lower normalized value (closer to 0.0) = farther from camera (background / deeper cavity).
    """
    if not image_path.is_file():
        raise FileNotFoundError(f"Source image not found: {image_path}")

    caps = get_monocular_depth_capabilities()
    chosen = next((m for m in caps["models"] if m["id"] == preferred_model), caps["models"][0])
    if not chosen["ready_offline"]:
        alt = next((m for m in caps["models"] if m["ready_offline"]), None)
        if alt is not None:
            chosen = alt
        else:
            missing_parts = []
            if not chosen["package_installed"]:
                missing_parts.append(
                    f"Python dependency for {chosen['name']} ({chosen['backend']}) is not installed"
                )
            if not chosen["weights_cached"]:
                missing_parts.append(
                    f"Local pretrained checkpoint for {chosen['name']} is not cached offline"
                )
            raise RuntimeError("; ".join(missing_parts))

    img_bgr = cv2.imread(str(image_path))
    if img_bgr is None:
        raise ValueError(f"Could not decode image: {image_path}")
    img_rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
    h, w = img_rgb.shape[:2]

    t0 = time.perf_counter()
    if chosen["id"] == "depth_anything_v2_small":
        from PIL import Image

        pipe = _load_depth_anything_pipeline(local_only=True)
        pred = pipe(Image.fromarray(img_rgb))
        if "predicted_depth" in pred and pred["predicted_depth"] is not None:
            tensor = pred["predicted_depth"]
            arr = tensor.detach().cpu().numpy().astype(np.float32) if hasattr(tensor, "detach") else np.asarray(tensor, dtype=np.float32)
            arr = np.squeeze(arr)
            depth_arr = cv2.resize(arr, (w, h), interpolation=cv2.INTER_CUBIC)
        else:
            depth_arr = np.asarray(pred["depth"], dtype=np.float32)
            depth_arr = cv2.resize(depth_arr, (w, h), interpolation=cv2.INTER_CUBIC)
    else:
        import torch

        hub_dir = Path.home() / ".cache" / "torch" / "hub" / "intel-isl_MiDaS_master"
        src = "local" if hub_dir.exists() else "github"
        midas = torch.hub.load("intel-isl/MiDaS", "MiDaS_small", source=src)
        midas.eval()
        midas_transforms = torch.hub.load("intel-isl/MiDaS", "transforms", source=src)
        transform = midas_transforms.small_transform
        inp = transform(img_rgb)
        with torch.no_grad():
            pred_t = midas(inp)
            pred_t = torch.nn.functional.interpolate(
                pred_t.unsqueeze(1),
                size=(h, w),
                mode="bicubic",
                align_corners=False,
            ).squeeze()
        depth_arr = pred_t.cpu().numpy().astype(np.float32)

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    d_min = float(np.min(depth_arr))
    d_max = float(np.max(depth_arr))
    denom = (d_max - d_min) if (d_max - d_min) > 1e-6 else 1.0
    norm = np.clip((depth_arr - d_min) / denom, 0.0, 1.0).astype(np.float32)

    return norm, {
        "model_id": chosen["id"],
        "model_name": chosen["name"],
        "inference_ms": elapsed_ms,
        "image_width": int(w),
        "image_height": int(h),
        "raw_min": round(d_min, 4),
        "raw_max": round(d_max, 4),
    }


def compute_region_depth_stats(
    norm_depth: np.ndarray,
    bbox: dict[str, float] | None = None,
) -> dict[str, float | None]:
    """Compute relative depth statistics inside the pothole bounding box and surrounding road ring."""
    h, w = norm_depth.shape[:2]
    if not bbox:
        return {
            "rel_depth_min": round(float(np.min(norm_depth)), 4),
            "rel_depth_max": round(float(np.max(norm_depth)), 4),
            "rel_depth_mean": round(float(np.mean(norm_depth)), 4),
            "rel_depth_std": round(float(np.std(norm_depth)), 4),
            "rel_depth_p10": round(float(np.percentile(norm_depth, 10)), 4),
            "rel_depth_p90": round(float(np.percentile(norm_depth, 90)), 4),
            "bbox_rel_depression": None,
        }

    x1 = int(max(0, round(bbox.get("x_min", 0))))
    y1 = int(max(0, round(bbox.get("y_min", 0))))
    x2 = int(min(w, round(bbox.get("x_max", w))))
    y2 = int(min(h, round(bbox.get("y_max", h))))
    if x2 <= x1 or y2 <= y1:
        return {
            "rel_depth_min": None,
            "rel_depth_max": None,
            "rel_depth_mean": None,
            "rel_depth_std": None,
            "rel_depth_p10": None,
            "rel_depth_p90": None,
            "bbox_rel_depression": None,
        }

    roi = norm_depth[y1:y2, x1:x2]
    pad_x = max(12, int((x2 - x1) * 0.35))
    pad_y = max(12, int((y2 - y1) * 0.35))
    ox1, oy1 = max(0, x1 - pad_x), max(0, y1 - pad_y)
    ox2, oy2 = min(w, x2 + pad_x), min(h, y2 + pad_y)

    ring_mask = np.ones((oy2 - oy1, ox2 - ox1), dtype=bool)
    ring_mask[(y1 - oy1):(y2 - oy1), (x1 - ox1):(x2 - ox1)] = False
    ring_pixels = norm_depth[oy1:oy2, ox1:ox2][ring_mask]
    surrounding_mean = float(np.mean(ring_pixels)) if ring_pixels.size > 0 else float(np.mean(roi))

    return {
        "rel_depth_min": round(float(np.min(roi)), 4),
        "rel_depth_max": round(float(np.max(roi)), 4),
        "rel_depth_mean": round(float(np.mean(roi)), 4),
        "rel_depth_std": round(float(np.std(roi)), 4),
        "rel_depth_p10": round(float(np.percentile(roi, 10)), 4),
        "rel_depth_p90": round(float(np.percentile(roi, 90)), 4),
        "bbox_rel_depression": round(float(surrounding_mean - np.min(roi)), 4),
    }


def estimate_experimental_relative_depth(
    image_path: Path,
    bbox: dict[str, float] | None = None,
    out_heatmap_path: Path | None = None,
    out_side_by_side_path: Path | None = None,
    preferred_model: str = "depth_anything_v2_small",
) -> dict[str, Any]:
    """Run pretrained Depth Anything V2 / MiDaS relative depth inference without fabricating metric volume."""
    try:
        norm, meta = run_monocular_depth_map(image_path, preferred_model=preferred_model)
    except RuntimeError as exc:
        caps = get_monocular_depth_capabilities()
        chosen = next((m for m in caps["models"] if m["id"] == preferred_model), caps["models"][0])
        return {
            "status": "model_unavailable",
            "is_experimental": True,
            "metric_scale_calibrated": False,
            "status_label": EXPERIMENTAL_LABEL,
            "model_id": chosen["id"],
            "model_name": chosen["name"],
            "inference_ms": None,
            "physical_depth_cm": None,
            "physical_volume_cm3": None,
            "physical_volume_liters": None,
            "rel_depth_min": None,
            "rel_depth_max": None,
            "rel_depth_mean": None,
            "rel_depth_std": None,
            "rel_depth_p10": None,
            "rel_depth_p90": None,
            "bbox_rel_depression": None,
            "heatmap_saved": False,
            "side_by_side_saved": False,
            "limitations": (
                f"Monocular depth model unavailable: {exc}. "
                "Even with Depth Anything V2 loaded, monocular RGB frames lack metric scale without calibration."
            ),
        }
    except Exception as exc:
        caps = get_monocular_depth_capabilities()
        chosen = next((m for m in caps["models"] if m["id"] == preferred_model), caps["models"][0])
        return {
            "status": "failed",
            "is_experimental": True,
            "metric_scale_calibrated": False,
            "status_label": EXPERIMENTAL_LABEL,
            "model_id": chosen["id"],
            "model_name": chosen["name"],
            "inference_ms": None,
            "physical_depth_cm": None,
            "physical_volume_cm3": None,
            "physical_volume_liters": None,
            "rel_depth_min": None,
            "rel_depth_max": None,
            "rel_depth_mean": None,
            "rel_depth_std": None,
            "rel_depth_p10": None,
            "rel_depth_p90": None,
            "bbox_rel_depression": None,
            "heatmap_saved": False,
            "side_by_side_saved": False,
            "limitations": f"Experimental depth execution error: {exc}",
        }

    stats = compute_region_depth_stats(norm, bbox=bbox)
    heatmap_saved = False
    side_by_side_saved = False
    if out_heatmap_path is not None:
        _save_relative_heatmap(norm, bbox, out_heatmap_path)
        heatmap_saved = True
    if out_side_by_side_path is not None:
        img_bgr = cv2.imread(str(image_path))
        if img_bgr is not None:
            _save_side_by_side(img_bgr, norm, bbox, out_side_by_side_path)
            side_by_side_saved = True

    return {
        "status": "completed",
        "is_experimental": True,
        "metric_scale_calibrated": False,
        "status_label": EXPERIMENTAL_LABEL,
        "model_id": meta["model_id"],
        "model_name": meta["model_name"],
        "inference_ms": meta["inference_ms"],
        "physical_depth_cm": None,
        "physical_volume_cm3": None,
        "physical_volume_liters": None,
        **stats,
        "heatmap_saved": heatmap_saved,
        "side_by_side_saved": side_by_side_saved,
        "limitations": (
            "Experimental normalized relative depth [0..1] only. No validated metric scale "
            "calibration is active; physical centimetres and litre volumes are intentionally withheld."
        ),
    }
