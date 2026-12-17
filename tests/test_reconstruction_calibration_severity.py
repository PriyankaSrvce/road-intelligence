"""Tests for OpenCV camera calibration, 3D pothole reconstruction, and geometry-based severity."""
from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
import pytest

from src.prediction.severity import assess_pothole_severity
from src.vision.calibration import (
    build_manual_calibration,
    calibrate_from_checkerboard,
    calibrate_from_reference_marker,
)
from src.vision.pothole_reconstruction import reconstruct_pothole_3d

ROOT = Path(__file__).resolve().parent.parent
REAL_POTHOLE_IMG = ROOT / "data" / "extracted_frames" / "20261015_85712A" / "20261015_85712A_0222.jpg"


def _make_synthetic_checkerboard(path: Path, cols: int = 9, rows: int = 6, square_px: int = 40) -> None:
    """Create a clean checkerboard image with (cols x rows) inner corners."""
    # (cols+1) x (rows+1) squares plus border margin
    margin = 40
    board_w = (cols + 1) * square_px
    board_h = (rows + 1) * square_px
    img = np.full((board_h + 2 * margin, board_w + 2 * margin, 3), 240, dtype=np.uint8)
    for r in range(rows + 1):
        for c in range(cols + 1):
            if (r + c) % 2 == 0:
                y1 = margin + r * square_px
                x1 = margin + c * square_px
                img[y1 : y1 + square_px, x1 : x1 + square_px] = 20
    cv2.imwrite(str(path), img)


def test_checkerboard_calibration_and_rejection(tmp_path: Path):
    cb_path = tmp_path / "cb_01.png"
    _make_synthetic_checkerboard(cb_path, cols=9, rows=6, square_px=38)

    res = calibrate_from_checkerboard([cb_path], cols=9, rows=6, square_size_cm=2.5)
    assert res["calibration_type"] == "checkerboard"
    assert res["metric_scale_validated"] is False
    assert res["images_used"] == 1
    assert res["fx"] > 0 and res["fy"] > 0
    assert len(res["distortion_coeffs"]) >= 4
    assert res["reprojection_error_px"] >= 0

    blank = tmp_path / "blank.png"
    cv2.imwrite(str(blank), np.zeros((200, 200, 3), dtype=np.uint8))
    with pytest.raises(ValueError, match="not detected"):
        calibrate_from_checkerboard([blank], cols=9, rows=6, square_size_cm=2.5)


def test_reference_marker_and_manual_calibration():
    ref = calibrate_from_reference_marker(
        ref_width_cm=30.0,
        ref_pixel_width=150.0,
        ref_height_cm=20.0,
        ref_pixel_height=100.0,
        depth_scale_cm=25.0,
    )
    assert ref["cm_per_px"] == pytest.approx(0.2, abs=1e-5)
    assert ref["metric_scale_validated"] is True
    assert ref["depth_scale_validated"] is True
    assert ref["uncertainty_pct"] > 0

    manual = build_manual_calibration(fx=920.0, fy=920.0, cx=640.0, cy=360.0)
    assert manual["status"] == "intrinsics_only"
    assert manual["metric_scale_validated"] is False
    assert manual["cm_per_px"] is None

    with pytest.raises(ValueError, match="Focal lengths"):
        build_manual_calibration(fx=-1.0, fy=920.0, cx=640.0, cy=360.0)


def test_severity_keeps_missing_distinct_from_zero():
    insuff = assess_pothole_severity(
        class_name="pothole",
        detection_confidence=0.45,
        area_ratio=None,
        max_rel_depth=None,
        max_depth_cm=None,
    )
    assert insuff["severity_level"] == "insufficient_data"
    assert insuff["severity_index"] is None
    assert "max_rel_depth" in insuff["missing_signals"]
    assert "max_depth_cm" in insuff["missing_signals"]

    # Zero depth/area should NOT be treated as missing
    zero_case = assess_pothole_severity(
        class_name="pothole",
        detection_confidence=0.5,
        area_ratio=0.0,
        max_rel_depth=0.0,
        surface_irregularity=0.0,
        measurement_confidence=0.8,
        metric_calibrated=False,
    )
    assert zero_case["severity_index"] is not None
    assert "max_rel_depth" in zero_case["available_signals"]
    assert zero_case["available_signals"]["max_rel_depth"] == 0.0
    assert "max_depth_cm" in zero_case["missing_signals"]

    calibrated_case = assess_pothole_severity(
        class_name="pothole",
        detection_confidence=0.82,
        area_ratio=0.06,
        surface_area_cm2=1200.0,
        max_rel_depth=0.14,
        max_depth_cm=7.5,
        surface_irregularity=0.03,
        volume_cm3=3500.0,
        measurement_confidence=0.88,
        metric_calibrated=True,
    )
    assert calibrated_case["measurement_basis"] == "calibrated_metric"
    assert calibrated_case["severity_level"] in ("high", "critical")
    assert calibrated_case["missing_signals"] == []


@pytest.mark.skipif(not REAL_POTHOLE_IMG.exists(), reason="Real Bengaluru frame not present")
def test_real_pothole_reconstruction_uncalibrated_vs_calibrated(tmp_path: Path):
    bbox = {"x_min": 40.0, "y_min": 460.0, "x_max": 280.0, "y_max": 580.0}

    uncal = reconstruct_pothole_3d(
        REAL_POTHOLE_IMG,
        bbox,
        preferred_model="depth_anything_v2_small",
        calibration=None,
        out_seg_path=tmp_path / "seg.jpg",
        out_depth_path=tmp_path / "depth.png",
        out_sbs_path=tmp_path / "sbs.jpg",
        mesh_resolution=24,
    )
    assert uncal["status"] == "completed"
    assert uncal["is_experimental"] is True
    assert uncal["metric_calibrated"] is False
    assert uncal["geometry"]["length_cm"] is None
    assert uncal["geometry"]["volume_cm3"] is None
    assert uncal["geometry"]["surface_area_px"] > 0
    assert len(uncal["mesh"]["z_grid"]) == 24
    assert (tmp_path / "seg.jpg").exists()
    assert (tmp_path / "sbs.jpg").exists()

    cal_profile = calibrate_from_reference_marker(
        ref_width_cm=30.0,
        ref_pixel_width=150.0,
        depth_scale_cm=40.0,
    )
    cal = reconstruct_pothole_3d(
        REAL_POTHOLE_IMG,
        bbox,
        preferred_model="depth_anything_v2_small",
        calibration=cal_profile,
        mesh_resolution=24,
    )
    assert cal["is_experimental"] is False
    assert cal["metric_calibrated"] is True
    assert cal["geometry"]["length_cm"] is not None and cal["geometry"]["length_cm"] > 0
    assert cal["geometry"]["volume_cm3"] is not None and cal["geometry"]["volume_cm3"] >= 0


def test_pothole_calibration_and_reconstruct_api(api_client, monkeypatch, tmp_path: Path):
    # Create a reference marker calibration via API
    r_cal = api_client.post(
        "/potholes/calibrations/reference-marker",
        json={
            "name": "API Test Target",
            "ref_width_cm": 29.7,
            "ref_pixel_width": 148.5,
            "depth_scale_cm": 35.0,
        },
    )
    assert r_cal.status_code in (200, 201)
    cal_data = r_cal.json()
    cal_id = cal_data["calibration_id"]
    assert cal_data["cm_per_px"] == pytest.approx(0.2, abs=1e-4)

    r_list = api_client.get("/potholes/calibrations")
    assert r_list.status_code == 200
    assert any(item["calibration_id"] == cal_id for item in r_list.json()["items"])

    # Create a temporary detection image for an isolated reconstruction call
    det_res = api_client.get("/potholes/catalog?limit=5")
    assert det_res.status_code == 200
    items = det_res.json()["items"]
    assert len(items) > 0
    det_id = items[0]["detection_id"]

    # Mock monocular depth inference in reconstruction so CI runs offline without downloading HF weights
    import src.vision.pothole_reconstruction as recon_mod

    def _fake_depth_map(image_path: Path, preferred_model: str = "depth_anything_v2_small"):
        img = cv2.imread(str(image_path))
        h, w = img.shape[:2]
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        depth = 0.7 - 0.18 * np.exp(-(((xx - w * 0.5) / (w * 0.15)) ** 2 + ((yy - h * 0.5) / (h * 0.15)) ** 2))
        return np.clip(depth, 0.0, 1.0).astype(np.float32), {
            "model_id": preferred_model,
            "model_name": "Depth Anything V2 Small (Mock)",
            "backend": "test",
            "metric_scale": False,
        }

    monkeypatch.setattr(recon_mod, "run_monocular_depth_map", _fake_depth_map)

    r_rec = api_client.post(
        f"/potholes/{det_id}/reconstruct",
        json={"preferred_model": "depth_anything_v2_small", "calibration_id": cal_id, "mesh_resolution": 24},
    )
    assert r_rec.status_code == 200
    rec_json = r_rec.json()
    assert rec_json["detection_id"] == det_id
    assert rec_json["reconstruction"]["metric_calibrated"] is True
    assert rec_json["severity"]["measurement_basis"] == "calibrated_metric"

    r_del = api_client.delete(f"/potholes/calibrations/{cal_id}")
    assert r_del.status_code == 200
