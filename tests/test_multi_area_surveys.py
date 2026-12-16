"""Tests for multi-area road surveys, multi-video + GPX/TXT pairing, route preview,
GIS map scope filtering, and survey-scoped Pothole Intelligence.
"""
from __future__ import annotations

from pathlib import Path

import cv2
import pytest

from src.gis.matcher import parse_txt_gps

ROOT = Path(__file__).resolve().parents[1]
REAL_IMG_1 = ROOT / "data" / "extracted_frames" / "20261015_85712A" / "20261015_85712A_0222.jpg"
REAL_IMG_2 = ROOT / "data" / "extracted_frames" / "20261015_90333A" / "20261015_90333A_0085.jpg"
MODEL_PATH = ROOT / "models" / "yolov8s_blr_rdd_ft.pt"


class TestTxtGpsParser:
    def test_parse_csv_and_nmea_txt(self, tmp_path):
        csv_txt = tmp_path / "uttarahalli_run1.txt"
        csv_txt.write_text(
            "timestamp,lat,lon\n"
            "2026-12-16T04:00:00Z,12.9065,77.5480\n"
            "2026-12-16T04:00:05Z,12.9072,77.5492\n",
            encoding="utf-8",
        )
        pts = parse_txt_gps(csv_txt)
        assert len(pts) == 2
        assert pts[0].lat == pytest.approx(12.9065, abs=1e-5)
        assert pts[1].lon == pytest.approx(77.5492, abs=1e-5)
        assert pts[0].timestamp is not None

        nmea_txt = tmp_path / "rajajinagar_nmea.txt"
        nmea_txt.write_text(
            "$GPRMC,041000.00,A,1259.4000,N,07733.1200,E,15.2,090.0,161226,,,A*00\n"
            "$GPRMC,041005.00,A,1259.4600,N,07733.1800,E,15.2,090.0,161226,,,A*00\n",
            encoding="utf-8",
        )
        npts = parse_txt_gps(nmea_txt)
        assert len(npts) == 2
        assert npts[0].lat == pytest.approx(12.99, abs=1e-3)
        assert npts[0].lon == pytest.approx(77.552, abs=1e-3)


class TestMultiAreaMultiVideoWorkflow:
    def test_areas_and_baseline_preservation(self, api_client):
        areas = api_client.get("/inspections/corridors").json()["items"]
        ids = {a["corridor_id"] for a in areas}
        assert {"RT_20261015_AM", "AREA_UTTARAHALLI", "AREA_RAJAJINAGAR"}.issubset(ids)

        # Add a new custom area
        created = api_client.post(
            "/inspections/corridors",
            json={"name": "Indiranagar 100ft Rd", "notes": "Test new area"},
        )
        assert created.status_code == 201
        cid = created.json()["corridor_id"]
        assert cid.startswith("AREA_")

        # Baseline Jnanabharathi summary & 348 detections remain completely untouched
        scope_base = api_client.get(
            "/field/gis-scope?corridor_id=RT_20261015_AM&inspection_id=BASELINE_JNANABHARATHI"
        ).json()
        assert scope_base["include_baseline_segments"] is True
        assert len(scope_base["detections"]) == 348
        assert len(scope_base["routes"]) == 1

    def test_multi_video_gpx_txt_pairing_preview_processing_and_filters(
        self, api_client, tmp_path, monkeypatch
    ):
        if not REAL_IMG_1.exists() or not REAL_IMG_2.exists() or not MODEL_PATH.exists():
            pytest.skip("Real sample frames or model weights not available")

        import src.api.inspections as insp_mod

        monkeypatch.setattr(insp_mod, "INSPECTIONS_DIR", tmp_path / "inspections")

        # Build two tiny MP4 videos
        img1 = cv2.imread(str(REAL_IMG_1))
        img2 = cv2.resize(cv2.imread(str(REAL_IMG_2)), (img1.shape[1], img1.shape[0]))
        h, w = img1.shape[:2]

        v1 = tmp_path / "uttarahalli_clipA.mp4"
        v2 = tmp_path / "uttarahalli_clipB.mp4"
        for vp, frame in ((v1, img1), (v2, img2)):
            wr = cv2.VideoWriter(str(vp), cv2.VideoWriter_fourcc(*"mp4v"), 5.0, (w, h))
            for _ in range(7):
                wr.write(frame)
            wr.release()

        gpx_a = tmp_path / "uttarahalli_clipA.gpx"
        gpx_a.write_text(
            """<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1"><trk><trkseg>
  <trkpt lat="12.9061" lon="77.5471"><time>2026-12-16T05:00:00Z</time></trkpt>
  <trkpt lat="12.9069" lon="77.5485"><time>2026-12-16T05:00:06Z</time></trkpt>
</trkseg></trk></gpx>""",
            encoding="utf-8",
        )
        txt_b = tmp_path / "uttarahalli_clipB.txt"
        txt_b.write_text(
            "timestamp,lat,lon\n"
            "2026-12-16T05:10:00Z,12.9110,77.5520\n"
            "2026-12-16T05:10:06Z,12.9122,77.5534\n",
            encoding="utf-8",
        )

        # Create survey 1 in Uttarahalli
        srv1 = api_client.post(
            "/inspections",
            json={
                "name": "Uttarahalli Survey 1",
                "corridor_id": "AREA_UTTARAHALLI",
                "inspection_date": "2026-12-16",
            },
        ).json()
        s1_id = srv1["inspection_id"]

        with v1.open("rb") as f1, v2.open("rb") as f2, gpx_a.open("rb") as ga, txt_b.open("rb") as tb:
            up = api_client.post(
                f"/inspections/{s1_id}/files",
                files=[
                    ("files", ("uttarahalli_clipA.mp4", f1, "video/mp4")),
                    ("files", ("uttarahalli_clipB.mp4", f2, "video/mp4")),
                    ("files", ("uttarahalli_clipA.gpx", ga, "application/gpx+xml")),
                    ("files", ("uttarahalli_clipB.txt", tb, "text/plain")),
                ],
            )
        assert up.status_code == 200
        assert up.json()["total_files"] == 2

        # Preview route BEFORE processing
        pv = api_client.get(f"/inspections/{s1_id}/preview").json()
        assert len(pv["gps_tracks"]) == 2
        assert len(pv["media_files"]) == 2
        assert all(m["paired_gps_file_id"] is not None for m in pv["media_files"])

        # Update explicit pairing offset
        pair_resp = api_client.put(
            f"/inspections/{s1_id}/pairings",
            json={
                "pairings": [
                    {
                        "file_id": m["file_id"],
                        "paired_gps_file_id": m["paired_gps_file_id"],
                        "gps_offset_s": 0.5,
                    }
                    for m in pv["media_files"]
                ]
            },
        )
        assert pair_resp.status_code == 200

        # Run / Process Survey
        assert api_client.post(f"/inspections/{s1_id}/start").status_code == 200
        res1 = api_client.get(f"/inspections/{s1_id}/results").json()
        assert res1["inspection"]["status"] == "completed"
        assert len(res1["routes"]) == 2
        assert res1["summary"]["total_detections"] > 0
        sources = {fr["gps_source"] for fr in res1["frames"]}
        assert "gpx_interpolated" in sources
        assert "txt_interpolated" in sources

        # Create independent second survey in Rajajinagar
        srv2 = api_client.post(
            "/inspections",
            json={
                "name": "Rajajinagar Survey 1",
                "corridor_id": "AREA_RAJAJINAGAR",
                "inspection_date": "2026-12-16",
                "manual_lat": 12.991,
                "manual_lon": 77.552,
            },
        ).json()
        s2_id = srv2["inspection_id"]
        with REAL_IMG_1.open("rb") as fimg:
            api_client.post(
                f"/inspections/{s2_id}/files",
                files=[("files", ("raj_frame.jpg", fimg, "image/jpeg"))],
            )
        api_client.post(f"/inspections/{s2_id}/start")

        # GIS Map scope filters
        utt_scope = api_client.get("/field/gis-scope?corridor_id=AREA_UTTARAHALLI&inspection_id=ALL").json()
        assert utt_scope["include_baseline_segments"] is False
        assert len(utt_scope["routes"]) == 2
        assert all(d["corridor_id"] == "AREA_UTTARAHALLI" for d in utt_scope["detections"])

        raj_scope = api_client.get(f"/field/gis-scope?corridor_id=AREA_RAJAJINAGAR&inspection_id={s2_id}").json()
        assert len(raj_scope["detections"]) > 0
        assert all(d["inspection_id"] == s2_id for d in raj_scope["detections"])

        # Pothole Intelligence scoped strictly to survey 1
        cat = api_client.get(f"/potholes/catalog?class_name=all&inspection_id={s1_id}").json()
        assert cat["total"] == res1["summary"]["total_detections"]
        assert all(item["inspection_id"] == s1_id for item in cat["items"])
