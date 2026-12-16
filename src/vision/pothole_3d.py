"""3D pothole surface mesh simulation and numerical volume integration.

IMPORTANT ENGINEERING NOTICE:
UrbanRoadAI processes standard monocular dashcam video and RGB images without
LiDAR, stereo depth, or calibrated camera-to-road metric intrinsics.
Therefore, all physical dimensions (length, width, depth) and derived volumes
from this module are strictly labelled:
    "SIMULATED - USER-DEFINED DIMENSIONS"
"""
from __future__ import annotations

import math
from typing import Any, Literal

import numpy as np

SurfaceShape = Literal["elliptical", "circular", "irregular"]
ProfileType = Literal["parabolic", "conical", "flat_bottom", "irregular_bowl"]

SIMULATION_LABEL = "SIMULATED – USER-DEFINED DIMENSIONS"


def _radial_boundary_scale(theta: np.ndarray) -> np.ndarray:
    """Deterministic smooth irregular boundary perturbation normalized to <= 1.0."""
    raw = 1.0 + 0.14 * np.cos(2.0 * theta + 0.4) + 0.08 * np.sin(3.0 * theta - 0.7)
    max_val = 1.22  # Conservative upper bound of 1 + 0.14 + 0.08
    return raw / max_val


def simulate_pothole_surface(
    length_cm: float,
    width_cm: float,
    max_depth_cm: float,
    surface_shape: SurfaceShape = "elliptical",
    profile_type: ProfileType = "parabolic",
    grid_resolution: int = 49,
) -> dict[str, Any]:
    """Generate a configurable 3D pothole depression grid and integrate volume.

    Parameters
    ----------
    length_cm : float
        Major axis / longitudinal span in centimetres (5 to 500 cm).
    width_cm : float
        Minor axis / transverse span in centimetres (5 to 500 cm).
    max_depth_cm : float
        Maximum depression depth in centimetres (0.5 to 100 cm).
    surface_shape : {'elliptical', 'circular', 'irregular'}
        Planform footprint shape within the bounding span.
    profile_type : {'parabolic', 'conical', 'flat_bottom', 'irregular_bowl'}
        Vertical cross-section profile.
    grid_resolution : int
        Number of grid samples along each axis (recommended odd int, e.g. 49).

    Returns
    -------
    dict with mesh grid, cross-sections, integrated volume (cm3, L, m3),
    surface area, mean depth, and explicit simulation provenance labels.
    """
    if length_cm < 5.0 or length_cm > 500.0:
        raise ValueError("length_cm must be between 5 and 500 cm.")
    if width_cm < 5.0 or width_cm > 500.0:
        raise ValueError("width_cm must be between 5 and 500 cm.")
    if max_depth_cm < 0.5 or max_depth_cm > 100.0:
        raise ValueError("max_depth_cm must be between 0.5 and 100 cm.")
    if grid_resolution < 15 or grid_resolution > 121:
        raise ValueError("grid_resolution must be between 15 and 121.")

    if surface_shape not in ("elliptical", "circular", "irregular"):
        raise ValueError(f"Unsupported surface_shape: {surface_shape}")
    if profile_type not in ("parabolic", "conical", "flat_bottom", "irregular_bowl"):
        raise ValueError(f"Unsupported profile_type: {profile_type}")

    eff_length = float(length_cm)
    eff_width = float(min(length_cm, width_cm) if surface_shape == "circular" else width_cm)
    if surface_shape == "circular":
        eff_length = eff_width

    a = eff_length / 2.0
    b = eff_width / 2.0

    x_cm = np.linspace(-length_cm / 2.0, length_cm / 2.0, grid_resolution)
    y_cm = np.linspace(-width_cm / 2.0, width_cm / 2.0, grid_resolution)
    xx, yy = np.meshgrid(x_cm, y_cm)  # shape (N, N): row=y, col=x

    u = xx / a
    v = yy / b
    r_base = np.sqrt(u**2 + v**2)
    theta = np.arctan2(v, u)

    if surface_shape == "irregular":
        r_bound = _radial_boundary_scale(theta)
        r = r_base / r_bound
    else:
        r = r_base

    inside = r <= 1.0
    r_clamped = np.clip(r, 0.0, 1.0)

    if profile_type == "parabolic":
        depth = np.where(inside, max_depth_cm * (1.0 - r_clamped**2), 0.0)
    elif profile_type == "conical":
        depth = np.where(inside, max_depth_cm * (1.0 - r_clamped), 0.0)
    elif profile_type == "flat_bottom":
        plateau_r = 0.55
        transition = 0.5 * (
            1.0 + np.cos(math.pi * (r_clamped - plateau_r) / (1.0 - plateau_r))
        )
        profile = np.where(r_clamped <= plateau_r, 1.0, transition)
        depth = np.where(inside, max_depth_cm * profile, 0.0)
    else:  # irregular_bowl
        ripple = 0.84 + 0.16 * np.cos(2.0 * theta + 0.5) * np.sin(math.pi * r_clamped)
        raw_depth = max_depth_cm * (1.0 - r_clamped**2) * ripple
        depth = np.where(inside, np.clip(raw_depth, 0.0, max_depth_cm), 0.0)

    # 2D numerical volume integration via composite trapezoidal rule
    volume_per_row = np.trapezoid(depth, x_cm, axis=1)
    volume_cm3 = float(np.trapezoid(volume_per_row, y_cm, axis=0))
    volume_liters = volume_cm3 / 1000.0
    volume_m3 = volume_cm3 / 1_000_000.0

    # Footprint surface area via 2D trapezoidal integration of footprint indicator
    mask_float = inside.astype(np.float64)
    area_cm2 = float(np.trapezoid(np.trapezoid(mask_float, x_cm, axis=1), y_cm, axis=0))
    mean_depth_cm = float(volume_cm3 / area_cm2) if area_cm2 > 0 else 0.0

    mid_idx = grid_resolution // 2
    cross_section_x = [
        {"pos_cm": round(float(x_cm[j]), 2), "depth_cm": round(float(depth[mid_idx, j]), 3)}
        for j in range(grid_resolution)
    ]
    cross_section_y = [
        {"pos_cm": round(float(y_cm[i]), 2), "depth_cm": round(float(depth[i, mid_idx]), 3)}
        for i in range(grid_resolution)
    ]

    return {
        "is_simulated": True,
        "status_label": SIMULATION_LABEL,
        "inputs": {
            "length_cm": round(float(length_cm), 2),
            "width_cm": round(float(width_cm), 2),
            "effective_length_cm": round(eff_length, 2),
            "effective_width_cm": round(eff_width, 2),
            "max_depth_cm": round(float(max_depth_cm), 2),
            "surface_shape": surface_shape,
            "profile_type": profile_type,
            "grid_resolution": grid_resolution,
        },
        "metrics": {
            "volume_cm3": round(volume_cm3, 2),
            "volume_liters": round(volume_liters, 4),
            "volume_m3": round(volume_m3, 6),
            "surface_area_cm2": round(area_cm2, 2),
            "mean_depth_cm": round(mean_depth_cm, 2),
            "max_depth_cm": round(float(depth.max()), 2),
        },
        "mesh": {
            "x_coords_cm": [round(float(v), 2) for v in x_cm],
            "y_coords_cm": [round(float(v), 2) for v in y_cm],
            "depth_grid_cm": [
                [round(float(val), 3) for val in row] for row in depth
            ],
        },
        "cross_sections": {
            "longitudinal_x": cross_section_x,
            "transverse_y": cross_section_y,
        },
        "methodology": (
            f"2D composite trapezoidal integration over a {grid_resolution}x{grid_resolution} "
            f"configurable {surface_shape} mesh ({profile_type} depression profile) in centimetre coordinates."
        ),
        "limitations": (
            "SIMULATED – USER-DEFINED DIMENSIONS: Generated from manual dimension inputs rather than "
            "direct physical sensing. Standard monocular dashcam frames do not encode metric depth or LiDAR scale."
        ),
    }
