"""Tests for 3D pothole simulation, experimental depth honesty, maintenance rules,
GIS segment detail, annotated images, and upload-to-pothole-analysis workflow.
"""
from __future__ import annotations

import math
from pathlib import Path

import pytest

from src.prediction.maintenance import generate_maintenance_recommendation
from src.vision.pothole_3d import SIMULATION_LABEL, simulate_pothole_surface

ROOT = Path(__file__).resolve().parents[1]
REAL_IMG_1 = ROOT / "data" / "extracted_frames" / "20261015_85712A" / "20261015_85712A_0222.jpg"
MODEL_PATH = ROOT / "models" / "yolov8s_blr_rdd_ft.pt"


class TestPotholeVolumeMath:
    def test_elliptical_paraboloid_matches_exact_formula(self):
        # Exact volume of z = D * (1 - (x/a)^2 - (y/b)^2) over ellipse is (pi/8) * L * W * D
        L, W, D = 80.0, 50.0, 10.0
        exact_cm3 = (math.pi / 8.0) * L * W * D
        sim = simulate_pothole_surface(
            length_cm=L,
            width_cm=W,
            max_depth_cm=D,
            surface_shape="elliptical",
            profile_type="parabolic",
            grid_resolution=65,
        )
        assert sim["is_simulated"] is True
        assert sim["status_label"] == SIMULATION_LABEL
        vol = sim["metrics"]["volume_cm3"]
        rel_err = abs(vol - exact_cm3) / exact_cm3
        assert rel_err < 0.01  # within 1%
        assert abs(sim["metrics"]["volume_liters"] - vol / 1000.0) < 1e-3
        assert abs(sim["metrics"]["volume_m3"] - vol / 1_000_000.0) < 1e-5

    def test_circular_cone_matches_exact_formula(self):
        # Exact volume of cone is (1/3) * pi * r^2 * h = (pi/12) * D_span^2 * H
        diameter, depth = 60.0, 12.0
        exact_cm3 = (math.pi / 12.0) * (diameter**2) * depth
        sim = simulate_pothole_surface(
            length_cm=diameter,
            width_cm=diameter,
            max_depth_cm=depth,
            surface_shape="circular",
            profile_type="conical",
            grid_resolution=65,
        )
        rel_err = abs(sim["metrics"]["volume_cm3"] - exact_cm3) / exact_cm3
        assert rel_err < 0.01

    def test_cross_sections_and_validation(self):
        sim = simulate_pothole_surface(40, 30, 8, "irregular", "flat_bottom", 25)
        assert len(sim["cross_sections"]["longitudinal_x"]) == 25
        assert len(sim["cross_sections"]["transverse_y"]) == 25
        assert sim["metrics"]["max_depth_cm"] == pytest.approx(8.0, abs=0.2)

        with pytest.raises(ValueError):
            simulate_pothole_surface(2.0, 30.0, 5.0)
        with pytest.raises(ValueError):
            simulate_pothole_surface(50.0, 30.0, 0.1)


class TestMaintenanceRules:
    def test_alligator_crack_triggers_structural_assessment(self):
        rec = generate_maintenance_recommendation(
            class_name="alligator_crack",
            confidence=0.65,
            segment_id="RT_012",
            segment_band="poor",
            segment_score=58.0,
            segment_n_defects=4,
            gps_tagged=True,
        )
        assert rec["priority"] == "high"
        assert "Structural" in rec["action_title"]
        assert rec["simulated_material_note"] is None

    def test_simulated_volume_note_strictly_labeled(self):
        rec = generate_maintenance_recommendation(
            class_name="pothole",
            confidence=0.52,
            area_ratio=0.015,
            nearby_defects_count=1,
            simulated_volume_liters=9.42,
            simulated_volume_cm3=9420.0,
        )
        assert rec["priority"] == "moderate"
        assert "Localised Patching" in rec["action_title"]
        assert rec["simulated_material_note"] is not None
        assert "SIMULATED" in rec["simulated_material_note"]


class TestPotholeAndGisEndpoints:
    def test_capabilities_catalog_and_segment_detail(self, api_client):
        caps = api_client.get("/potholes/capabilities")
        assert caps.status_code == 200
        cdata = caps.json()
        assert cdata["simulation_mode"]["label"] == SIMULATION_LABEL
        assert cdata["experimental_depth_mode"]["metric_calibration_available"] is False

        cat = api_client.get("/potholes/catalog?class_name=pothole&limit=10")
        assert cat.status_code == 200
        items = cat.json()["items"]
        assert len(items) > 0
        first_id = items[0]["detection_id"]
        assert items[0]["annotated_url"].startswith("/api/field/annotated-image")

        ann = api_client.get(items[0]["annotated_url"].replace("/api", ""))
        assert ann.status_code == 200
        assert ann.headers["content-type"].startswith("image/jpeg")

        detail = api_client.get(f"/potholes/{first_id}")
        assert detail.status_code == 200
        djson = detail.json()
        assert djson["measurement_status"]["physical_dimensions_available"] is False

        seg = api_client.get("/field/segments/RT_000")
        assert seg.status_code == 200
        sjson = seg.json()
        assert sjson["segment_id"] == "RT_000"
        assert "maintenance" in sjson

    def test_simulation_persistence_and_experimental_depth_honesty(self, api_client):
        cat = api_client.get("/potholes/catalog?class_name=pothole&limit=1").json()
        det_id = cat["items"][0]["detection_id"]

        sim_resp = api_client.post(
            "/potholes/simulate",
            json={
                "detection_id": det_id,
                "length_cm": 60,
                "width_cm": 40,
                "max_depth_cm": 10,
                "surface_shape": "elliptical",
                "profile_type": "parabolic",
                "grid_resolution": 33,
                "save": True,
            },
        )
        assert sim_resp.status_code == 200
        sim_data = sim_resp.json()
        assert sim_data["is_simulated"] is True
        assert sim_data["status_label"] == SIMULATION_LABEL
        assert sim_data["simulation_id"].startswith("SIM-")
        assert sim_data["measurement_id"].startswith("MEAS-")

        hist = api_client.get(f"/potholes/{det_id}/simulations")
        assert hist.status_code == 200
        assert any(s["simulation_id"] == sim_data["simulation_id"] for s in hist.json()["simulations"])

        depth_resp = api_client.post(
            f"/potholes/{det_id}/estimate-depth",
            json={"preferred_model": "depth_anything_v2_small"},
        )
        assert depth_resp.status_code == 200
        dep = depth_resp.json()
        assert dep["is_experimental"] is True
        assert dep["metric_scale_calibrated"] is False
        assert dep["physical_depth_cm"] is None
        assert dep["physical_volume_cm3"] is None
        assert dep["physical_volume_liters"] is None

    def test_upload_image_to_pothole_3d_simulation_e2e(self, api_client, tmp_path, monkeypatch):
        if not REAL_IMG_1.exists() or not MODEL_PATH.exists():
            pytest.skip("Real sample frame or model weights not available")

        import src.api.inspections as insp_mod

        monkeypatch.setattr(insp_mod, "INSPECTIONS_DIR", tmp_path / "inspections")

        insp_id = api_client.post(
            "/inspections",
            json={
                "name": "Pothole 3D Integration Test",
                "corridor_id": "C01",
                "inspection_date": "2026-12-16",
                "manual_lat": 12.942,
                "manual_lon": 77.498,
            },
        ).json()["inspection_id"]

        with REAL_IMG_1.open("rb") as f:
            up = api_client.post(
                f"/inspections/{insp_id}/files",
                files=[("files", (REAL_IMG_1.name, f, "image/jpeg"))],
            )
            assert up.status_code == 200

        assert api_client.post(f"/inspections/{insp_id}/start").status_code == 200
        results = api_client.get(f"/inspections/{insp_id}/results").json()
        assert len(results["detections"]) > 0

        det_id = results["detections"][0]["detection_id"]
        pdetail = api_client.get(f"/potholes/{det_id}")
        assert pdetail.status_code == 200
        assert pdetail.json()["detection"]["source_type"] == "inspection"

        sim = api_client.post(
            "/potholes/simulate",
            json={
                "detection_id": det_id,
                "source_type": "inspection",
                "length_cm": 55,
                "width_cm": 45,
                "max_depth_cm": 7.5,
                "surface_shape": "elliptical",
                "profile_type": "parabolic",
                "save": True,
            },
        )
        assert sim.status_code == 200
        assert sim.json()["status_label"] == SIMULATION_LABEL
