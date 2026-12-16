"""Rule-based pavement maintenance intelligence for UrbanRoadAI.

Generates transparent engineering recommendations strictly from verified defect
classes, confidence, bounding-box extent, and corridor segment condition records.
Never invents unsupported repair costs, crew pricing, or unmeasured quantities.
"""
from __future__ import annotations

from typing import Any


def generate_maintenance_recommendation(
    *,
    class_name: str,
    confidence: float | None = None,
    area_ratio: float | None = None,
    segment_id: str | None = None,
    segment_band: str | None = None,
    segment_score: float | None = None,
    segment_n_defects: int | None = None,
    nearby_defects_count: int = 1,
    gps_tagged: bool = True,
    simulated_volume_liters: float | None = None,
    simulated_volume_cm3: float | None = None,
) -> dict[str, Any]:
    """Produce a rule-based engineering triage recommendation for a defect."""
    cname = (class_name or "unknown").lower()
    band = (segment_band or "").lower()
    area = area_ratio or 0.0
    seg_defects = segment_n_defects if segment_n_defects is not None else nearby_defects_count
    cluster_count = max(nearby_defects_count, seg_defects or 0)

    triggers: list[str] = []
    if not gps_tagged:
        triggers.append("Defect frame has no GPS coordinates; field location verification required.")
    if confidence is not None and confidence < 0.25:
        triggers.append(
            f"Low uncalibrated model confidence ({confidence * 100:.1f}%); confirm visually on site."
        )

    if cname == "alligator_crack":
        priority = "high"
        action_title = "Structural Pavement Assessment"
        rationale = (
            "Alligator / fatigue cracking (D20) typically indicates sub-base or structural "
            "layer distress rather than isolated surface wear."
        )
        recommended_steps = [
            "Schedule structural pavement evaluation (deflection / core check) along the segment.",
            "Inspect roadside drainage and sub-base moisture ingress before resurfacing.",
            "Avoid treating extensive fatigue cracking with surface sealing alone.",
        ]
        triggers.append("Defect class is D20 (alligator_crack).")
    elif cname == "pothole":
        if band in ("very_poor", "poor") or cluster_count >= 3 or area >= 0.04:
            priority = "high"
            action_title = "Urgent Road-Segment Safety Inspection & Patching Triage"
            rationale = (
                "Pothole defect (D40) coincides with elevated segment distress or larger "
                "visual bbox footprint, indicating higher ride-safety risk."
            )
            recommended_steps = [
                "Conduct on-site safety inspection across the affected 100 m road segment.",
                "Measure physical pothole boundaries and depth manually before dispatch.",
                "Prioritize full-depth patching and check adjacent distressed spots in the cluster.",
            ]
            if cluster_count >= 3:
                triggers.append(f"Clustered distress observed ({cluster_count} segment defects).")
            if band in ("very_poor", "poor"):
                triggers.append(f"Segment condition band is '{band}'.")
            if area >= 0.04:
                triggers.append(f"Large image bounding-box footprint ({area * 100:.2f}% of frame).")
        else:
            priority = "moderate"
            action_title = "Localised Patching Assessment"
            rationale = (
                "Isolated pothole candidate (D40) detected with moderate visual extent."
            )
            recommended_steps = [
                "Verify pothole dimensions and edge soundness on-site.",
                "Prepare localised patching assessment after physical depth confirmation.",
                "Check immediate vicinity for early ravelling or water ponding.",
            ]
            triggers.append("Isolated pothole candidate with limited nearby cluster count.")
    elif cname in ("longitudinal_crack", "transverse_crack"):
        if band in ("very_poor", "poor") or cluster_count >= 4:
            priority = "moderate"
            action_title = "Road-Segment Inspection & Preventive Crack Sealing"
            rationale = (
                "Multiple linear cracks along the corridor indicate progressive pavement "
                "aging that warrants segment-wide sealing review."
            )
            recommended_steps = [
                "Perform walk/slow-drive inspection across the associated road segment.",
                "Assess crack width and spalling before routing and sealing.",
            ]
            triggers.append(f"Linear crack cluster ({cluster_count} detections / band '{band or 'unknown'}').")
        else:
            priority = "low"
            action_title = "Localised Crack-Sealing Check"
            rationale = (
                "Isolated linear crack (D00/D10) suitable for routine preventive sealing assessment."
            )
            recommended_steps = [
                "Confirm crack continuity on-site during routine corridor patrol.",
                "Seal isolated cracks before monsoon water infiltration leads to potholing.",
            ]
            triggers.append("Isolated linear crack detection.")
    else:
        priority = "low"
        action_title = "Visual Field Verification"
        rationale = "Defect recorded from monocular imagery requires field confirmation."
        recommended_steps = ["Review raw frame and confirm surface condition on-site."]

    if segment_id:
        triggers.append(
            f"Matched segment {segment_id}"
            + (f" (score {segment_score:.1f}/100)" if segment_score is not None else "")
            + "."
        )

    simulated_material_note = None
    if simulated_volume_liters is not None and simulated_volume_cm3 is not None:
        simulated_material_note = (
            f"SIMULATED – USER-DEFINED DIMENSIONS: Mode A geometric cavity volume is "
            f"{simulated_volume_liters:.3f} L ({simulated_volume_cm3:.1f} cm³). "
            "Any patching-material estimate derived from this volume is strictly SIMULATED "
            "from user parameters and is NOT an actual field measurement."
        )

    return {
        "priority": priority,
        "action_title": action_title,
        "rationale": rationale,
        "recommended_steps": recommended_steps,
        "triggers": triggers,
        "simulated_material_note": simulated_material_note,
        "disclaimer": (
            "Rule-based engineering triage generated from available YOLO class, confidence, "
            "and segment records. Physical dimensions, repair quantities, and unit costs are "
            "intentionally omitted unless measured on-site."
        ),
    }
