"""OpenCV camera intrinsic & metric scale calibration for UrbanRoadAI.

Supports:
  1. Checkerboard intrinsic calibration (cv2.findChessboardCorners + cv2.calibrateCamera)
     -> camera intrinsic matrix K (fx, fy, cx, cy), lens distortion coeffs (k1,k2,p1,p2,k3),
        and RMS reprojection error.
  2. Known-size reference marker metric calibration (e.g., ruler, checkerboard square,
     A4 target, or road marker of known physical width/height in cm placed on the road plane)
     -> computes cm_per_px planar scale and estimated scale uncertainty.
  3. Manual / pre-calibrated camera parameter entry with validation.

A single monocular depth prediction NEVER provides metric scale automatically.
Metric dimensions and volume are only unlocked when a calibration profile has
`metric_scale_validated = True`.
"""
from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import cv2
import numpy as np


def calibrate_from_checkerboard(
    image_paths: list[Path],
    cols: int = 9,
    rows: int = 6,
    square_size_cm: float = 2.5,
) -> dict[str, Any]:
    """Compute OpenCV camera intrinsics + distortion from multiple checkerboard images."""
    if cols < 3 or rows < 3:
        raise ValueError("Checkerboard inner corner dimensions must be at least 3x3.")
    if square_size_cm <= 0 or square_size_cm > 100:
        raise ValueError("square_size_cm must be between 0 and 100 cm.")
    if not image_paths:
        raise ValueError("At least one checkerboard image is required.")

    pattern_size = (cols, rows)
    objp = np.zeros((rows * cols, 3), np.float32)
    objp[:, :2] = np.mgrid[0:cols, 0:rows].T.reshape(-1, 2) * float(square_size_cm)

    objpoints: list[np.ndarray] = []
    imgpoints: list[np.ndarray] = []
    img_size: tuple[int, int] | None = None
    accepted_files: list[str] = []
    rejected_files: list[str] = []

    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.001)

    for p in image_paths:
        img = cv2.imread(str(p))
        if img is None:
            rejected_files.append(p.name)
            continue
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        if img_size is None:
            img_size = (gray.shape[1], gray.shape[0])
        found, corners = cv2.findChessboardCorners(
            gray,
            pattern_size,
            cv2.CALIB_CB_ADAPTIVE_THRESH + cv2.CALIB_CB_FAST_CHECK + cv2.CALIB_CB_NORMALIZE_IMAGE,
        )
        if found:
            corners2 = cv2.cornerSubPix(gray, corners, (11, 11), (-1, -1), criteria)
            objpoints.append(objp)
            imgpoints.append(corners2)
            accepted_files.append(p.name)
        else:
            rejected_files.append(p.name)

    if not objpoints or img_size is None:
        raise ValueError(
            f"Checkerboard pattern ({cols}x{rows} inner corners) was not detected in any uploaded image."
        )

    rms, camera_matrix, dist_coeffs, rvecs, tvecs = cv2.calibrateCamera(
        objpoints, imgpoints, img_size, None, None
    )

    # Estimate planar pixel scale on the last checkerboard view if square_size_cm is physical
    cm_per_px_samples: list[float] = []
    for corners in imgpoints:
        c = corners.reshape(rows, cols, 2)
        dx = np.linalg.norm(c[:, 1:, :] - c[:, :-1, :], axis=2)
        dy = np.linalg.norm(c[1:, :, :] - c[:-1, :, :], axis=2)
        mean_px = float(np.mean(np.concatenate([dx.ravel(), dy.ravel()])))
        if mean_px > 0:
            cm_per_px_samples.append(float(square_size_cm) / mean_px)

    mean_cm_per_px = float(np.mean(cm_per_px_samples)) if cm_per_px_samples else None
    std_cm_per_px = float(np.std(cm_per_px_samples)) if len(cm_per_px_samples) > 1 else None
    uncertainty_pct = (
        round((std_cm_per_px / mean_cm_per_px) * 100.0, 2)
        if (mean_cm_per_px and std_cm_per_px is not None)
        else round(min(15.0, float(rms) * 2.0 + 3.0), 2)
    )

    return {
        "calibration_type": "checkerboard",
        "status": "intrinsics_only",
        "metric_scale_validated": False,
        "image_width": img_size[0],
        "image_height": img_size[1],
        "images_used": len(accepted_files),
        "images_rejected": len(rejected_files),
        "accepted_files": accepted_files,
        "rejected_files": rejected_files,
        "reprojection_error_px": round(float(rms), 4),
        "intrinsic_matrix": [[round(float(v), 4) for v in row] for row in camera_matrix.tolist()],
        "fx": round(float(camera_matrix[0, 0]), 3),
        "fy": round(float(camera_matrix[1, 1]), 3),
        "cx": round(float(camera_matrix[0, 2]), 3),
        "cy": round(float(camera_matrix[1, 2]), 3),
        "distortion_coeffs": [round(float(v), 6) for v in dist_coeffs.ravel().tolist()],
        "cm_per_px": round(mean_cm_per_px, 5) if mean_cm_per_px else None,
        "depth_scale_cm": None,
        "uncertainty_pct": uncertainty_pct,
        "notes": (
            f"OpenCV checkerboard intrinsics calibrated from {len(accepted_files)} image(s) "
            f"(RMS reprojection error = {rms:.3f} px). Intrinsics remove lens distortion, but "
            "road-plane metric scale requires a known-size reference marker on the road surface."
        ),
    }


def calibrate_from_reference_marker(
    ref_width_cm: float,
    ref_pixel_width: float,
    ref_height_cm: float | None = None,
    ref_pixel_height: float | None = None,
    depth_scale_cm: float | None = None,
    image_width: int = 1280,
    image_height: int = 720,
    fx: float | None = None,
    fy: float | None = None,
    cx: float | None = None,
    cy: float | None = None,
    distortion_coeffs: list[float] | None = None,
) -> dict[str, Any]:
    """Compute planar metric scale (cm/px) and uncertainty from a known-size road reference marker."""
    if ref_width_cm <= 0 or ref_pixel_width <= 0:
        raise ValueError("ref_width_cm and ref_pixel_width must both be > 0.")

    scale_x = float(ref_width_cm) / float(ref_pixel_width)
    scales = [scale_x]
    if ref_height_cm and ref_pixel_height and ref_height_cm > 0 and ref_pixel_height > 0:
        scales.append(float(ref_height_cm) / float(ref_pixel_height))

    cm_per_px = float(np.mean(scales))
    # Combine pixel localization uncertainty (~2 px) and x/y foreshortening discrepancy
    px_quant_err_pct = (2.0 / float(ref_pixel_width)) * 100.0
    aspect_diff_pct = (
        (abs(scales[0] - scales[1]) / cm_per_px) * 100.0 if len(scales) == 2 else 4.0
    )
    uncertainty_pct = round(math.sqrt(px_quant_err_pct**2 + aspect_diff_pct**2), 2)

    est_fx = fx if fx else round(image_width * 0.9, 2)
    est_fy = fy if fy else round(image_width * 0.9, 2)
    est_cx = cx if cx is not None else round(image_width / 2.0, 2)
    est_cy = cy if cy is not None else round(image_height / 2.0, 2)
    intrinsic_matrix = [
        [est_fx, 0.0, est_cx],
        [0.0, est_fy, est_cy],
        [0.0, 0.0, 1.0],
    ]

    has_depth_scale = depth_scale_cm is not None and depth_scale_cm > 0
    return {
        "calibration_type": "reference_marker",
        "status": "metric_validated" if has_depth_scale else "planar_scale_validated",
        "metric_scale_validated": True,
        "depth_scale_validated": has_depth_scale,
        "image_width": int(image_width),
        "image_height": int(image_height),
        "reprojection_error_px": None,
        "intrinsic_matrix": intrinsic_matrix,
        "fx": est_fx,
        "fy": est_fy,
        "cx": est_cx,
        "cy": est_cy,
        "distortion_coeffs": distortion_coeffs or [0.0, 0.0, 0.0, 0.0, 0.0],
        "cm_per_px": round(cm_per_px, 5),
        "depth_scale_cm": round(float(depth_scale_cm), 3) if has_depth_scale else None,
        "uncertainty_pct": uncertainty_pct,
        "notes": (
            f"Planar metric scale calibrated from reference marker: {cm_per_px:.4f} cm/px "
            f"(±{uncertainty_pct:.1f}% planar uncertainty). "
            + (
                f"Depth scale calibrated at {depth_scale_cm:.2f} cm per unit relative cavity residual."
                if has_depth_scale
                else "Vertical depth scale not supplied; planar L/W/area are metric while cavity depth/volume remain relative."
            )
        ),
    }


def build_manual_calibration(
    *,
    fx: float,
    fy: float,
    cx: float,
    cy: float,
    distortion_coeffs: list[float] | None = None,
    cm_per_px: float | None = None,
    depth_scale_cm: float | None = None,
    image_width: int = 1280,
    image_height: int = 720,
) -> dict[str, Any]:
    """Validate and store explicit camera intrinsic matrix + optional metric scale."""
    if fx <= 0 or fy <= 0:
        raise ValueError("Focal lengths fx and fy must be > 0.")
    dist = distortion_coeffs if distortion_coeffs is not None else [0.0, 0.0, 0.0, 0.0, 0.0]
    if len(dist) not in (4, 5, 8):
        raise ValueError("distortion_coeffs must have 4, 5, or 8 OpenCV coefficients.")
    if cm_per_px is not None and cm_per_px <= 0:
        raise ValueError("cm_per_px must be > 0 when provided.")
    if depth_scale_cm is not None and depth_scale_cm <= 0:
        raise ValueError("depth_scale_cm must be > 0 when provided.")

    planar_ok = cm_per_px is not None and cm_per_px > 0
    depth_ok = planar_ok and depth_scale_cm is not None and depth_scale_cm > 0
    status = "metric_validated" if depth_ok else ("planar_scale_validated" if planar_ok else "intrinsics_only")

    return {
        "calibration_type": "manual_intrinsics",
        "status": status,
        "metric_scale_validated": planar_ok,
        "depth_scale_validated": depth_ok,
        "image_width": int(image_width),
        "image_height": int(image_height),
        "reprojection_error_px": None,
        "intrinsic_matrix": [
            [round(float(fx), 4), 0.0, round(float(cx), 4)],
            [0.0, round(float(fy), 4), round(float(cy), 4)],
            [0.0, 0.0, 1.0],
        ],
        "fx": round(float(fx), 3),
        "fy": round(float(fy), 3),
        "cx": round(float(cx), 3),
        "cy": round(float(cy), 3),
        "distortion_coeffs": [round(float(v), 6) for v in dist],
        "cm_per_px": round(float(cm_per_px), 5) if planar_ok else None,
        "depth_scale_cm": round(float(depth_scale_cm), 3) if depth_scale_cm else None,
        "uncertainty_pct": 6.5 if depth_ok else (8.0 if planar_ok else None),
        "notes": f"Manual OpenCV camera calibration ({status}).",
    }
