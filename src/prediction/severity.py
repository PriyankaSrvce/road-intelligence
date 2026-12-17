"""Geometry-based pothole & pavement severity assessment for UrbanRoadAI.

Explicitly separates missing measurements (None) from zero measurements (0.0)
and never fabricates severity scores when required evidence is absent.
"""
from __future__ import annotations

from typing import Any


def assess_pothole_severity(
    *,
    class_name: str,
    detection_confidence: float | None,
    area_ratio: float | None = None,
    surface_area_cm2: float | None = None,
    max_rel_depth: float | None = None,
    max_depth_cm: float | None = None,
    surface_irregularity: float | None = None,
    volume_cm3: float | None = None,
    measurement_confidence: float | None = None,
    metric_calibrated: bool = False,
) -> dict[str, Any]:
    """Compute a transparent geometry-based severity assessment.

    Returns:
      - severity_level: 'critical' | 'high' | 'moderate' | 'low' | 'insufficient_data'
      - severity_index: float [0..100] when sufficient evidence exists, else None
      - measurement_basis: 'calibrated_metric' | 'experimental_relative' | 'bbox_only' | 'insufficient'
      - available_signals vs missing_signals (never conflating None with 0.0)
    """
    available_signals: dict[str, Any] = {}
    missing_signals: list[str] = []

    if detection_confidence is not None:
        available_signals["detection_confidence"] = round(float(detection_confidence), 4)
    else:
        missing_signals.append("detection_confidence")

    if area_ratio is not None:
        available_signals["area_ratio"] = round(float(area_ratio), 6)
    else:
        missing_signals.append("area_ratio")

    if max_rel_depth is not None:
        available_signals["max_rel_depth"] = round(float(max_rel_depth), 4)
    else:
        missing_signals.append("max_rel_depth")

    if surface_irregularity is not None:
        available_signals["surface_irregularity"] = round(float(surface_irregularity), 4)
    else:
        missing_signals.append("surface_irregularity")

    if measurement_confidence is not None:
        available_signals["measurement_confidence"] = round(float(measurement_confidence), 3)
    else:
        missing_signals.append("measurement_confidence")

    if metric_calibrated and max_depth_cm is not None:
        available_signals["max_depth_cm"] = round(float(max_depth_cm), 2)
    else:
        missing_signals.append("max_depth_cm")

    if metric_calibrated and surface_area_cm2 is not None:
        available_signals["surface_area_cm2"] = round(float(surface_area_cm2), 2)
    else:
        missing_signals.append("surface_area_cm2")

    if metric_calibrated and volume_cm3 is not None:
        available_signals["volume_cm3"] = round(float(volume_cm3), 2)
    else:
        missing_signals.append("volume_cm3")

    # Insufficient data guard: never fabricate severity if neither depth nor area is present
    if max_rel_depth is None and area_ratio is None and max_depth_cm is None:
        return {
            "severity_level": "insufficient_data",
            "severity_index": None,
            "measurement_basis": "insufficient",
            "metric_calibrated": metric_calibrated,
            "available_signals": available_signals,
            "missing_signals": missing_signals,
            "recommended_action": "Run 3D depth reconstruction or confirm dimensions on-site before severity grading.",
            "rationale": "Insufficient geometry signals; missing measurements are kept distinct from zero.",
        }

    # Weighted transparent scoring over available signals only
    score_terms: list[tuple[str, float, float]] = []  # (name, normalized_0_1, weight)

    if metric_calibrated and max_depth_cm is not None:
        # Calibrated metric depth: >= 10 cm saturates depth risk
        d_norm = min(1.0, max(0.0, max_depth_cm / 10.0))
        score_terms.append(("calibrated_depth", d_norm, 0.38))
        basis = "calibrated_metric"
    elif max_rel_depth is not None:
        # Relative monocular depth residual: >= 0.22 saturates relative risk
        d_norm = min(1.0, max(0.0, max_rel_depth / 0.22))
        score_terms.append(("relative_depth", d_norm, 0.34))
        basis = "experimental_relative"
    else:
        basis = "bbox_only"

    if metric_calibrated and surface_area_cm2 is not None:
        # >= 4000 cm2 (0.4 m2) saturates surface extent risk
        a_norm = min(1.0, max(0.0, surface_area_cm2 / 4000.0))
        score_terms.append(("calibrated_area", a_norm, 0.24))
    elif area_ratio is not None:
        # >= 8% of frame saturates visual footprint extent
        a_norm = min(1.0, max(0.0, area_ratio / 0.08))
        score_terms.append(("bbox_area_ratio", a_norm, 0.24))

    if surface_irregularity is not None:
        irr_norm = min(1.0, max(0.0, surface_irregularity / 0.08))
        score_terms.append(("surface_irregularity", irr_norm, 0.18))

    if metric_calibrated and volume_cm3 is not None:
        # >= 15000 cm3 (15 L) saturates volume risk
        v_norm = min(1.0, max(0.0, volume_cm3 / 15000.0))
        score_terms.append(("calibrated_volume", v_norm, 0.20))

    if detection_confidence is not None:
        conf_norm = min(1.0, max(0.0, detection_confidence))
        score_terms.append(("detection_confidence", conf_norm, 0.12))

    if measurement_confidence is not None:
        mconf_norm = min(1.0, max(0.0, measurement_confidence))
        score_terms.append(("measurement_confidence", mconf_norm, 0.12))

    total_w = sum(w for _, _, w in score_terms)
    severity_index = round((sum(val * w for _, val, w in score_terms) / total_w) * 100.0, 1) if total_w > 0 else None

    if severity_index is None:
        level = "insufficient_data"
    elif severity_index >= 72.0:
        level = "critical"
    elif severity_index >= 52.0:
        level = "high"
    elif severity_index >= 30.0:
        level = "moderate"
    else:
        level = "low"

    if basis == "calibrated_metric":
        action_map = {
            "critical": "Immediate safety hazard: schedule priority full-depth patching based on calibrated cavity geometry.",
            "high": "High-distress cavity: dispatch field maintenance crew for structural patching.",
            "moderate": "Moderate cavity distress: include in upcoming corridor patching cycle.",
            "low": "Minor surface depression: monitor during routine patrol.",
        }
    else:
        action_map = {
            "critical": "Experimental relative severity is Critical: perform on-site physical measurement & safety triage immediately.",
            "high": "Experimental relative severity is High: prioritize on-site verification and physical depth check.",
            "moderate": "Experimental relative severity is Moderate: verify dimensions during corridor inspection.",
            "low": "Experimental relative severity is Low: log for routine surface monitoring.",
        }

    return {
        "severity_level": level,
        "severity_index": severity_index,
        "measurement_basis": basis,
        "metric_calibrated": metric_calibrated,
        "available_signals": available_signals,
        "missing_signals": missing_signals,
        "recommended_action": action_map.get(level, "Verify defect on-site."),
        "rationale": (
            f"Computed from {len(score_terms)} available signal(s) ({', '.join(n for n, _, _ in score_terms)}). "
            + (
                "Calibrated metric scale active."
                if basis == "calibrated_metric"
                else "Uncalibrated experimental relative basis (metric cm/L withheld)."
            )
        ),
    }
