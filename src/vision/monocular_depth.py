"""Experimental monocular depth assessment for UrbanRoadAI (Mode B).

This module is strictly separated from the production YOLOv8s inference pipeline.
Monocular depth estimators (Depth Anything V2, MiDaS) output affine/relative
inverse depth without metric scale. Without calibrated camera intrinsics,
extrinsic mounting geometry, or a metric reference object/LiDAR/stereo pair,
physical centimetres and pothole volume CANNOT be reliably measured and are
explicitly withheld.
"""
from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any

import cv2
import numpy as np

EXPERIMENTAL_LABEL = "EXPERIMENTAL RELATIVE DEPTH ONLY – NO METRIC SCALE"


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
            "backend": "transformers",
            "package_installed": has_transformers and has_torch,
            "weights_cached": depth_anything_cached,
            "ready_offline": has_transformers and has_torch and depth_anything_cached,
            "metric_scale": False,
        },
        {
            "id": "midas_small",
            "name": "MiDaS v2.1 Small",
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


def _save_relative_heatmap(norm_depth: np.ndarray, bbox: dict[str, float] | None, out_path: Path) -> None:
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


def estimate_experimental_relative_depth(
    image_path: Path,
    bbox: dict[str, float] | None = None,
    out_heatmap_path: Path | None = None,
    preferred_model: str = "depth_anything_v2_small",
) -> dict[str, Any]:
    """Attempt experimental relative monocular depth inference without fabricating metric volume.

    Only runs pretrained Depth Anything V2 or MiDaS if the required package and
    local model cache are present (offline-safe). Never reports fabricated
    centimetres or litres when metric calibration is absent.
    """
    if not image_path.is_file():
        raise FileNotFoundError(f"Source image not found: {image_path}")

    caps = get_monocular_depth_capabilities()
    chosen = next((m for m in caps["models"] if m["id"] == preferred_model), caps["models"][0])

    if not chosen["ready_offline"]:
        # Check if the alternative pretrained model is ready offline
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
            return {
                "status": "model_unavailable",
                "is_experimental": True,
                "metric_scale_calibrated": False,
                "status_label": EXPERIMENTAL_LABEL,
                "model_id": chosen["id"],
                "model_name": chosen["name"],
                "physical_depth_cm": None,
                "physical_volume_cm3": None,
                "physical_volume_liters": None,
                "rel_depth_min": None,
                "rel_depth_max": None,
                "rel_depth_mean": None,
                "bbox_rel_depression": None,
                "heatmap_saved": False,
                "limitations": (
                    "Experimental monocular depth model could not run because: "
                    + "; ".join(missing_parts)
                    + ". Furthermore, even with Depth Anything V2 or MiDaS loaded, monocular "
                    "dashcam frames lack camera intrinsics and metric scale reference, so physical "
                    "centimetre depth and volume in litres cannot be reported."
                ),
            }

    # Run real pretrained model offline if dependencies & cached weights are available
    img_bgr = cv2.imread(str(image_path))
    if img_bgr is None:
        raise ValueError(f"Could not decode image: {image_path}")
    img_rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
    h, w = img_rgb.shape[:2]

    try:
        import torch
        from PIL import Image

        if chosen["id"] == "depth_anything_v2_small":
            from transformers import pipeline

            pipe = pipeline(
                task="depth-estimation",
                model="depth-anything/Depth-Anything-V2-Small-hf",
                local_files_only=True,
                device=-1,
            )
            pred = pipe(Image.fromarray(img_rgb))
            depth_arr = np.asarray(pred["depth"], dtype=np.float32)
            depth_arr = cv2.resize(depth_arr, (w, h), interpolation=cv2.INTER_CUBIC)
        else:
            midas = torch.hub.load("intel-isl/MiDaS", "MiDaS_small", source="local" if (Path.home() / ".cache" / "torch" / "hub" / "intel-isl_MiDaS_master").exists() else "github")
            midas.eval()
            midas_transforms = torch.hub.load("intel-isl/MiDaS", "transforms")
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

        d_min = float(np.min(depth_arr))
        d_max = float(np.max(depth_arr))
        denom = (d_max - d_min) if (d_max - d_min) > 1e-6 else 1.0
        norm = (depth_arr - d_min) / denom

        bbox_rel_mean = float(np.mean(norm))
        bbox_rel_depression = None
        if bbox:
            x1 = int(max(0, round(bbox.get("x_min", 0))))
            y1 = int(max(0, round(bbox.get("y_min", 0))))
            x2 = int(min(w, round(bbox.get("x_max", w))))
            y2 = int(min(h, round(bbox.get("y_max", h))))
            if x2 > x1 and y2 > y1:
                roi = norm[y1:y2, x1:x2]
                bbox_rel_mean = float(np.mean(roi))
                pad_x = max(8, int((x2 - x1) * 0.25))
                pad_y = max(8, int((y2 - y1) * 0.25))
                ox1, oy1 = max(0, x1 - pad_x), max(0, y1 - pad_y)
                ox2, oy2 = min(w, x2 + pad_x), min(h, y2 + pad_y)
                outer = norm[oy1:oy2, ox1:ox2]
                bbox_rel_depression = round(float(np.mean(outer) - bbox_rel_mean), 4)

        heatmap_saved = False
        if out_heatmap_path is not None:
            _save_relative_heatmap(norm, bbox, out_heatmap_path)
            heatmap_saved = True

        return {
            "status": "completed",
            "is_experimental": True,
            "metric_scale_calibrated": False,
            "status_label": EXPERIMENTAL_LABEL,
            "model_id": chosen["id"],
            "model_name": chosen["name"],
            "physical_depth_cm": None,
            "physical_volume_cm3": None,
            "physical_volume_liters": None,
            "rel_depth_min": round(float(np.min(norm)), 4),
            "rel_depth_max": round(float(np.max(norm)), 4),
            "rel_depth_mean": round(bbox_rel_mean, 4),
            "bbox_rel_depression": bbox_rel_depression,
            "heatmap_saved": heatmap_saved,
            "limitations": (
                "Experimental normalized relative depth [0..1] only. No camera-to-road metric scale "
                "calibration is present; physical centimetres and litre volumes are intentionally withheld."
            ),
        }
    except Exception as exc:
        return {
            "status": "failed",
            "is_experimental": True,
            "metric_scale_calibrated": False,
            "status_label": EXPERIMENTAL_LABEL,
            "model_id": chosen["id"],
            "model_name": chosen["name"],
            "physical_depth_cm": None,
            "physical_volume_cm3": None,
            "physical_volume_liters": None,
            "rel_depth_min": None,
            "rel_depth_max": None,
            "rel_depth_mean": None,
            "bbox_rel_depression": None,
            "heatmap_saved": False,
            "limitations": f"Experimental depth execution error: {exc}",
        }
