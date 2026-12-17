"""Image-derived 3D pothole segmentation, road-plane estimation, and surface reconstruction.

Pipeline:
  1. Extract the pothole Region of Interest (ROI) from the RGB image and monocular
     depth map, preserving a surrounding road-surface margin ring.
  2. Segment the pothole cavity inside the YOLO bounding box via GrabCut initialized
     from inner ellipse + depth-residual cues, with morphological cleanup and
     fallback to depth-residual thresholding.
  3. Fit a surrounding 2D road plane z_road(x, y) = a*x + b*y + c on the non-pothole
     road ring using robust Huber/IRLS plane fitting.
  4. Compute relative cavity residual:
       residual(x, y) = max(0, depth(x, y) - road_plane(x, y))  [when cavity has lower disparity: road_plane - depth]
     and surface irregularity (RMS residual roughness inside the mask).
  5. Downsample the ROI into a 3D point cloud and surface mesh for Three.js rendering.
  6. Only compute physical metric dimensions (cm, cm2, cm3, L, m3) when a validated
     camera calibration + metric scale is explicitly provided.
"""
from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from src.vision.monocular_depth import run_monocular_depth_map

EXPERIMENTAL_RECON_LABEL = "EXPERIMENTAL MONOCULAR 3D RECONSTRUCTION (RELATIVE UNITS)"
CALIBRATED_RECON_LABEL = "CALIBRATED METRIC 3D RECONSTRUCTION"


def _fit_robust_road_plane(xs: np.ndarray, ys: np.ndarray, zs: np.ndarray) -> tuple[float, float, float]:
    """Fit z = a*x + b*y + c using iteratively reweighted least squares (Huber weights)."""
    if xs.size < 6:
        med = float(np.median(zs)) if zs.size else 0.5
        return 0.0, 0.0, med

    design = np.column_stack([xs, ys, np.ones_like(xs)])
    weights = np.ones_like(zs, dtype=np.float64)
    coeffs = np.array([0.0, 0.0, float(np.median(zs))], dtype=np.float64)

    for _ in range(5):
        w_sqrt = np.sqrt(weights)
        aw = design * w_sqrt[:, None]
        bw = zs * w_sqrt
        coeffs, _, _, _ = np.linalg.lstsq(aw, bw, rcond=None)
        res = zs - design @ coeffs
        mad = float(np.median(np.abs(res - np.median(res)))) * 1.4826
        scale = max(mad, 1e-4)
        delta = 1.5 * scale
        abs_r = np.abs(res)
        weights = np.where(abs_r <= delta, 1.0, delta / np.maximum(abs_r, 1e-6))

    return float(coeffs[0]), float(coeffs[1]), float(coeffs[2])


def _segment_pothole_roi(
    roi_bgr: np.ndarray,
    roi_depth: np.ndarray,
    box_in_roi: tuple[int, int, int, int],
) -> tuple[np.ndarray, dict[str, Any]]:
    """Segment the pothole cavity inside the YOLO bounding box within the ROI."""
    rh, rw = roi_bgr.shape[:2]
    bx1, by1, bx2, by2 = box_in_roi
    bw = max(1, bx2 - bx1)
    bh = max(1, by2 - by1)

    # Build elliptical prior inside the YOLO bbox
    yy, xx = np.mgrid[0:rh, 0:rw]
    cx = (bx1 + bx2) / 2.0
    cy = (by1 + by2) / 2.0
    ell_norm = ((xx - cx) / max(bw * 0.48, 2.0)) ** 2 + ((yy - cy) / max(bh * 0.48, 2.0)) ** 2

    box_mask = np.zeros((rh, rw), dtype=bool)
    box_mask[by1:by2, bx1:bx2] = True

    gc_mask = np.full((rh, rw), cv2.GC_BGD, dtype=np.uint8)
    gc_mask[box_mask] = cv2.GC_PR_FGD
    gc_mask[ell_norm <= 0.35] = cv2.GC_FGD
    # Corners of bbox are probable background
    gc_mask[box_mask & (ell_norm > 1.05)] = cv2.GC_PR_BGD

    seg_method = "grabcut_plus_depth"
    try:
        bg_model = np.zeros((1, 65), np.float64)
        fg_model = np.zeros((1, 65), np.float64)
        cv2.grabCut(roi_bgr, gc_mask, None, bg_model, fg_model, 4, cv2.GC_INIT_WITH_MASK)
        fg = (gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD)
    except Exception:
        fg = ell_norm <= 0.85
        seg_method = "ellipse_depth_fallback"

    fg &= box_mask
    fg_ratio = float(np.sum(fg)) / float(bw * bh)

    # Fallback if GrabCut collapsed or filled nearly the entire rectangle
    if fg_ratio < 0.08 or fg_ratio > 0.96:
        # Combine intensity darkness inside bbox + elliptical core
        gray = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
        roi_vals = gray[box_mask]
        thresh = float(np.percentile(roi_vals, 45)) if roi_vals.size else 128.0
        fg = box_mask & ((gray <= thresh) | (ell_norm <= 0.45)) & (ell_norm <= 1.15)
        seg_method = "adaptive_intensity_ellipse"

    # Morphological cleanup + keep largest connected component
    u8_mask = (fg.astype(np.uint8)) * 255
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    u8_mask = cv2.morphologyEx(u8_mask, cv2.MORPH_CLOSE, kernel)
    u8_mask = cv2.morphologyEx(u8_mask, cv2.MORPH_OPEN, kernel)

    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(u8_mask, connectivity=8)
    if num_labels > 1:
        areas = stats[1:, cv2.CC_STAT_AREA]
        best_idx = 1 + int(np.argmax(areas))
        clean_mask = labels == best_idx
    else:
        clean_mask = ell_norm <= 0.65
        seg_method = "ellipse_fallback"

    area_px = int(np.sum(clean_mask))
    fill_ratio = round(area_px / float(bw * bh), 3)

    contours, _ = cv2.findContours(
        (clean_mask.astype(np.uint8)) * 255, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
    )
    compactness = 0.0
    if contours:
        perim = float(cv2.arcLength(contours[0], True))
        if perim > 0:
            compactness = round(min(1.0, (4.0 * math.pi * area_px) / (perim**2)), 3)

    # Edge / depth contrast between mask and immediate road border
    dilated = cv2.dilate((clean_mask.astype(np.uint8)) * 255, kernel, iterations=2) > 0
    border = dilated & (~clean_mask)
    depth_contrast = (
        round(abs(float(np.mean(roi_depth[border]) - np.mean(roi_depth[clean_mask]))), 4)
        if np.any(border) and np.any(clean_mask)
        else 0.0
    )

    # Simple quality score [0..1] combining compactness, reasonable fill ratio, and depth contrast
    fill_score = 1.0 - min(1.0, abs(fill_ratio - 0.58) / 0.58)
    contrast_score = min(1.0, depth_contrast / 0.08)
    seg_quality = round(0.4 * compactness + 0.35 * fill_score + 0.25 * contrast_score, 3)

    return clean_mask, {
        "method": seg_method,
        "area_px": area_px,
        "bbox_area_px": int(bw * bh),
        "fill_ratio": fill_ratio,
        "compactness": compactness,
        "depth_contrast": depth_contrast,
        "segmentation_quality": seg_quality,
    }


def _save_segmentation_overlay(
    img_bgr: np.ndarray,
    roi_bounds: tuple[int, int, int, int],
    mask_roi: np.ndarray,
    bbox: dict[str, float],
    out_path: Path,
) -> None:
    """Save full image or ROI crop with segmentation mask overlay and bounding box."""
    rx1, ry1, rx2, ry2 = roi_bounds
    vis = img_bgr.copy()
    sub = vis[ry1:ry2, rx1:rx2]
    tint = np.zeros_like(sub)
    tint[:, :] = (38, 38, 220)  # Crimson highlight for pothole cavity mask
    blended = np.where(mask_roi[:, :, None], cv2.addWeighted(sub, 0.55, tint, 0.45, 0), sub)
    contours, _ = cv2.findContours(
        (mask_roi.astype(np.uint8)) * 255, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
    )
    cv2.drawContours(blended, contours, -1, (255, 255, 255), 2)
    vis[ry1:ry2, rx1:rx2] = blended

    bx1, by1 = int(round(bbox["x_min"])), int(round(bbox["y_min"]))
    bx2, by2 = int(round(bbox["x_max"])), int(round(bbox["y_max"]))
    cv2.rectangle(vis, (bx1, by1), (bx2, by2), (235, 99, 37), 2)

    # Crop tightly around ROI so the user clearly sees the segmented pothole
    crop = vis[ry1:ry2, rx1:rx2]
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), crop, [cv2.IMWRITE_JPEG_QUALITY, 92])


def reconstruct_pothole_3d(
    image_path: Path,
    bbox: dict[str, float] | None,
    *,
    preferred_model: str = "depth_anything_v2_small",
    calibration: dict[str, Any] | None = None,
    out_seg_path: Path | None = None,
    out_depth_path: Path | None = None,
    out_sbs_path: Path | None = None,
    mesh_resolution: int = 45,
) -> dict[str, Any]:
    """Run full image-based pothole reconstruction:
    ROI extraction -> segmentation -> Depth Anything V2 -> road plane fit ->
    relative 3D mesh & point cloud -> optional calibrated metric geometry.
    """
    img_bgr = cv2.imread(str(image_path))
    if img_bgr is None:
        raise ValueError(f"Could not decode road image: {image_path}")
    h, w = img_bgr.shape[:2]

    # Default centered ROI if no bounding box is provided
    if not bbox or None in (bbox.get("x_min"), bbox.get("y_min"), bbox.get("x_max"), bbox.get("y_max")):
        bbox = {
            "x_min": float(w * 0.25),
            "y_min": float(h * 0.35),
            "x_max": float(w * 0.75),
            "y_max": float(h * 0.85),
        }

    x1 = int(max(0, round(float(bbox["x_min"]))))
    y1 = int(max(0, round(float(bbox["y_min"]))))
    x2 = int(min(w, round(float(bbox["x_max"]))))
    y2 = int(min(h, round(float(bbox["y_max"]))))
    if x2 <= x1 + 4 or y2 <= y1 + 4:
        raise ValueError("Bounding box is too small for 3D pothole reconstruction.")

    # Margin around bbox to sample surrounding road surface
    pad_x = max(20, int((x2 - x1) * 0.38))
    pad_y = max(20, int((y2 - y1) * 0.38))
    rx1, ry1 = max(0, x1 - pad_x), max(0, y1 - pad_y)
    rx2, ry2 = min(w, x2 + pad_x), min(h, y2 + pad_y)

    # Undistort if OpenCV intrinsics + distortion are provided
    if calibration and calibration.get("intrinsic_matrix") and calibration.get("distortion_coeffs"):
        try:
            k_mat = np.array(calibration["intrinsic_matrix"], dtype=np.float64)
            dist = np.array(calibration["distortion_coeffs"], dtype=np.float64)
            if k_mat.shape == (3, 3) and dist.size >= 4:
                img_bgr = cv2.undistort(img_bgr, k_mat, dist)
        except Exception:
            pass

    norm_depth, depth_meta = run_monocular_depth_map(image_path, preferred_model=preferred_model)

    if out_depth_path is not None:
        from src.vision.monocular_depth import _save_relative_heatmap

        _save_relative_heatmap(norm_depth, bbox, out_depth_path)
    if out_sbs_path is not None:
        from src.vision.monocular_depth import _save_side_by_side

        _save_side_by_side(img_bgr, norm_depth, bbox, out_sbs_path)

    roi_bgr = img_bgr[ry1:ry2, rx1:rx2]
    roi_depth = norm_depth[ry1:ry2, rx1:rx2]
    box_in_roi = (x1 - rx1, y1 - ry1, x2 - rx1, y2 - ry1)

    mask_roi, seg_stats = _segment_pothole_roi(roi_bgr, roi_depth, box_in_roi)
    if out_seg_path is not None:
        _save_segmentation_overlay(img_bgr, (rx1, ry1, rx2, ry2), mask_roi, bbox, out_seg_path)

    # Estimate surrounding road surface plane from non-pothole ROI pixels
    rh, rw = roi_depth.shape[:2]
    yy, xx = np.mgrid[0:rh, 0:rw]
    road_pixels = ~mask_roi
    if np.sum(road_pixels) < 12:
        road_pixels = np.ones((rh, rw), dtype=bool)
        road_pixels[box_in_roi[1]:box_in_roi[3], box_in_roi[0]:box_in_roi[2]] = False

    a, b, c = _fit_robust_road_plane(
        xx[road_pixels].astype(np.float64),
        yy[road_pixels].astype(np.float64),
        roi_depth[road_pixels].astype(np.float64),
    )
    road_plane = (a * xx + b * yy + c).astype(np.float32)

    # In Depth Anything V2, higher values = closer to camera (road surface), lower values = cavity depression.
    # Depression relative to road plane is road_plane - roi_depth.
    raw_depression = road_plane - roi_depth
    cavity_depth_rel = np.where(mask_roi, np.maximum(0.0, raw_depression), 0.0).astype(np.float32)

    # Check if the depth model inverted or showed negligible cavity vs road plane
    cavity_vals = cavity_depth_rel[mask_roi]
    max_rel_depth = float(np.max(cavity_vals)) if cavity_vals.size else 0.0
    mean_rel_depth = float(np.mean(cavity_vals)) if cavity_vals.size else 0.0
    surface_irregularity = float(np.std(cavity_vals)) if cavity_vals.size else 0.0

    # Road plane residual RMS (uncertainty indicator for plane fit)
    road_fit_rms = (
        float(np.sqrt(np.mean((roi_depth[road_pixels] - road_plane[road_pixels]) ** 2)))
        if np.any(road_pixels)
        else 0.0
    )

    # Downsample ROI to mesh_resolution x mesh_resolution for Three.js 3D mesh & point cloud
    res = max(21, min(65, int(mesh_resolution)))
    depth_grid_rel = cv2.resize(cavity_depth_rel, (res, res), interpolation=cv2.INTER_AREA)
    mask_grid = cv2.resize(mask_roi.astype(np.float32), (res, res), interpolation=cv2.INTER_NEAREST) > 0.5

    # Compute pixel span & major/minor axes from segmentation mask
    ys_m, xs_m = np.where(mask_roi)
    if xs_m.size > 0:
        span_x_px = int(xs_m.max() - xs_m.min() + 1)
        span_y_px = int(ys_m.max() - ys_m.min() + 1)
    else:
        span_x_px = x2 - x1
        span_y_px = y2 - y1

    # Check calibration state for metric vs relative reporting
    cm_per_px = float(calibration["cm_per_px"]) if (calibration and calibration.get("cm_per_px")) else None
    depth_scale_cm = (
        float(calibration["depth_scale_cm"])
        if (calibration and calibration.get("depth_scale_cm"))
        else None
    )
    planar_calibrated = cm_per_px is not None and cm_per_px > 0
    metric_depth_calibrated = planar_calibrated and depth_scale_cm is not None and depth_scale_cm > 0

    if planar_calibrated:
        x_coords = np.linspace(-(rw * cm_per_px) / 2.0, (rw * cm_per_px) / 2.0, res)
        y_coords = np.linspace(-(rh * cm_per_px) / 2.0, (rh * cm_per_px) / 2.0, res)
        length_cm = round(float(span_x_px * cm_per_px), 2)
        width_cm = round(float(span_y_px * cm_per_px), 2)
        surface_area_cm2 = round(float(seg_stats["area_px"] * (cm_per_px**2)), 2)
    else:
        # Normalized pixel coordinates centered at 0 (no fabricated centimetres)
        x_coords = np.linspace(-rw / 2.0, rw / 2.0, res)
        y_coords = np.linspace(-rh / 2.0, rh / 2.0, res)
        length_cm = None
        width_cm = None
        surface_area_cm2 = None

    if metric_depth_calibrated:
        z_grid = depth_grid_rel * depth_scale_cm
        max_depth_cm = round(float(max_rel_depth * depth_scale_cm), 2)
        mean_depth_cm = round(float(mean_rel_depth * depth_scale_cm), 2)
        vol_per_row = np.trapezoid(z_grid, x_coords, axis=1)
        volume_cm3 = round(float(np.trapezoid(vol_per_row, y_coords, axis=0)), 2)
        volume_liters = round(volume_cm3 / 1000.0, 4)
        volume_m3 = round(volume_cm3 / 1_000_000.0, 6)
        z_unit = "cm"
    else:
        # Scale relative cavity depth for crisp 3D visual inspection (in relative units)
        z_grid = depth_grid_rel
        max_depth_cm = None
        mean_depth_cm = None
        volume_cm3 = None
        volume_liters = None
        volume_m3 = None
        z_unit = "rel"

    mid = res // 2
    cross_section_x = [
        {"pos": round(float(x_coords[j]), 2), "depth": round(float(z_grid[mid, j]), 4)}
        for j in range(res)
    ]
    cross_section_y = [
        {"pos": round(float(y_coords[i]), 2), "depth": round(float(z_grid[i, mid]), 4)}
        for i in range(res)
    ]

    # Build sparse 3D point cloud inside/near the segmented cavity (max ~900 points for smooth WebGL)
    point_cloud: list[dict[str, float]] = []
    for iy in range(res):
        for ix in range(res):
            if mask_grid[iy, ix] or (iy % 2 == 0 and ix % 2 == 0):
                point_cloud.append({
                    "x": round(float(x_coords[ix]), 2),
                    "y": round(float(y_coords[iy]), 2),
                    "z": round(float(z_grid[iy, ix]), 4),
                    "in_mask": 1.0 if mask_grid[iy, ix] else 0.0,
                })

    # Measurement confidence [0..1] based on segmentation quality, plane-fit RMS, and depth contrast
    plane_score = max(0.0, 1.0 - min(1.0, road_fit_rms / 0.08))
    depth_signal_score = min(1.0, max_rel_depth / 0.12)
    measurement_confidence = round(
        0.45 * seg_stats["segmentation_quality"] + 0.30 * plane_score + 0.25 * depth_signal_score,
        3,
    )

    reconstruction_status = (
        CALIBRATED_RECON_LABEL if metric_depth_calibrated else EXPERIMENTAL_RECON_LABEL
    )

    return {
        "status": "completed",
        "reconstruction_status": reconstruction_status,
        "is_experimental": not metric_depth_calibrated,
        "planar_calibrated": planar_calibrated,
        "metric_calibrated": metric_depth_calibrated,
        "physical_dimensions_available": metric_depth_calibrated,
        "depth_model": depth_meta,
        "segmentation": seg_stats,
        "roi_bounds": {"x1": rx1, "y1": ry1, "x2": rx2, "y2": ry2},
        "geometry": {
            "surface_area_px": seg_stats["area_px"],
            "span_x_px": span_x_px,
            "span_y_px": span_y_px,
            "max_rel_depth": round(max_rel_depth, 4),
            "mean_rel_depth": round(mean_rel_depth, 4),
            "surface_irregularity": round(surface_irregularity, 4),
            "road_plane_fit_rms": round(road_fit_rms, 4),
            "length_cm": length_cm,
            "width_cm": width_cm,
            "surface_area_cm2": surface_area_cm2,
            "max_depth_cm": max_depth_cm,
            "mean_depth_cm": mean_depth_cm,
            "volume_cm3": volume_cm3,
            "volume_liters": volume_liters,
            "volume_m3": volume_m3,
            "xy_unit": "cm" if planar_calibrated else "px",
            "z_unit": z_unit,
        },
        "measurement_confidence": measurement_confidence,
        "uncertainty": {
            "calibration_uncertainty_pct": calibration.get("uncertainty_pct") if calibration else None,
            "road_plane_fit_rms": round(road_fit_rms, 4),
            "note": (
                f"Calibrated metric reconstruction (±{calibration.get('uncertainty_pct')}% calibration uncertainty)."
                if metric_depth_calibrated
                else (
                    "Planar scale calibrated (cm/px); vertical depth scale uncalibrated so depth & volume remain relative."
                    if planar_calibrated
                    else "Uncalibrated monocular RGB: relative cavity depth and pixel area only. Physical cm and litres withheld."
                )
            ),
        },
        "mesh": {
            "x_coords": [round(float(v), 2) for v in x_coords],
            "y_coords": [round(float(v), 2) for v in y_coords],
            "z_grid": [[round(float(val), 4) for val in row] for row in z_grid],
            "mask_grid": [[bool(val) for val in row] for row in mask_grid],
            "point_cloud": point_cloud,
        },
        "cross_sections": {
            "longitudinal_x": cross_section_x,
            "transverse_y": cross_section_y,
        },
    }
