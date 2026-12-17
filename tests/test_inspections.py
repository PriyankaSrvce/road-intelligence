"""End-to-end tests for the Road Inspection upload, processing, and results API."""
from __future__ import annotations

import sqlite3
from pathlib import Path

import cv2
import pytest

ROOT = Path(__file__).resolve().parents[1]
REAL_IMG_1 = ROOT / "data" / "extracted_frames" / "20261015_85712A" / "20261015_85712A_0222.jpg"
REAL_IMG_2 = ROOT / "data" / "extracted_frames" / "20261015_90333A" / "20261015_90333A_0085.jpg"
MODEL_PATH = ROOT / "models" / "yolov8s_blr_rdd_ft.pt"


@pytest.fixture()
def insp_client(api_client, tmp_path, monkeypatch):
    """TestClient with isolated inspection storage directory."""
    import src.api.inspections as insp_mod

    monkeypatch.setattr(insp_mod, "INSPECTIONS_DIR", tmp_path / "inspections")
    return api_client, tmp_path


class TestRoadInspectionWorkflow:
    def test_single_image_no_gps_real_inference(self, insp_client):
        if not REAL_IMG_1.exists() or not MODEL_PATH.exists():
            pytest.skip("Real sample frame or model weights not available")

        client, _ = insp_client

        # 1. Create inspection without GPS
        create_resp = client.post(
            "/inspections",
            json={
                "name": "Single Image No GPS",
                "corridor_id": "C01",
                "inspection_date": "2026-12-12",
            },
        )
        assert create_resp.status_code == 201
        insp_id = create_resp.json()["inspection_id"]

        # 2. Upload single real road image
        with REAL_IMG_1.open("rb") as f:
            up_resp = client.post(
                f"/inspections/{insp_id}/files",
                files=[("files", (REAL_IMG_1.name, f, "image/jpeg"))],
            )
        assert up_resp.status_code == 200
        assert up_resp.json()["total_files"] == 1
        assert up_resp.json()["has_gpx"] is False

        # 3. Start processing (BackgroundTasks runs synchronously in TestClient)
        start_resp = client.post(f"/inspections/{insp_id}/start")
        assert start_resp.status_code == 200

        status_resp = client.get(f"/inspections/{insp_id}/status")
        assert status_resp.status_code == 200
        st = status_resp.json()
        assert st["status"] == "completed"
        assert st["processed_frames"] == 1
        assert st["total_detections"] > 0
        assert st["geotagged_detections"] == 0
        assert st["ungeotagged_detections"] == st["total_detections"]

        # 4. Verify results, Schema 1.0, media serving, and NO fabricated GPS
        res_resp = client.get(f"/inspections/{insp_id}/results")
        assert res_resp.status_code == 200
        res = res_resp.json()
        assert res["model"]["conf_threshold"] == 0.143
        assert res["model"]["schema_version"] == "1.0"
        assert len(res["frames"]) == 1

        frame = res["frames"][0]
        assert frame["gps_tagged"] is False
        assert frame["gps_source"] == "none"
        assert frame["lat"] is None
        assert frame["lon"] is None
        assert frame["schema_1_0"]["schema_version"] == "1.0"
        assert frame["original_url"].startswith("/api/inspections/media?path=")
        assert frame["annotated_url"].startswith("/api/inspections/media?path=")

        # Serve both original and annotated images via /inspections/media
        orig_q = frame["original_url"].replace("/api", "")
        ann_q = frame["annotated_url"].replace("/api", "")
        assert client.get(orig_q).status_code == 200
        assert client.get(ann_q).status_code == 200

    def test_multiple_images_with_manual_gps_and_db_persistence(self, insp_client):
        if not REAL_IMG_1.exists() or not REAL_IMG_2.exists() or not MODEL_PATH.exists():
            pytest.skip("Real sample frames or model weights not available")

        client, _ = insp_client
        import src.db.db as db_mod

        create_resp = client.post(
            "/inspections",
            json={
                "name": "Multi Image Manual GPS",
                "corridor_id": "C01",
                "inspection_date": "2026-12-12",
                "manual_lat": 12.9716,
                "manual_lon": 77.5946,
                "gps_note": "Near RS_001 test corridor",
            },
        )
        assert create_resp.status_code == 201
        insp_id = create_resp.json()["inspection_id"]

        with REAL_IMG_1.open("rb") as f1, REAL_IMG_2.open("rb") as f2:
            up_resp = client.post(
                f"/inspections/{insp_id}/files",
                files=[
                    ("files", ("frame_a.jpg", f1, "image/jpeg")),
                    ("files", ("frame_b.jpg", f2, "image/jpeg")),
                ],
            )
        assert up_resp.status_code == 200
        assert up_resp.json()["total_files"] == 2

        assert client.post(f"/inspections/{insp_id}/start").status_code == 200
        res = client.get(f"/inspections/{insp_id}/results").json()

        assert res["summary"]["total_files"] == 2
        assert res["summary"]["processed_frames"] == 2
        assert res["summary"]["total_detections"] > 0
        assert res["summary"]["geotagged_detections"] == res["summary"]["total_detections"]
        assert res["summary"]["ungeotagged_detections"] == 0
        assert all(fr["segment_id"] == "RS_001" for fr in res["frames"])
        assert all(fr["gps_source"] == "manual_metadata" for fr in res["frames"])

        # Verify SQLite persistence in both inspection_* and core tables
        con = sqlite3.connect(str(db_mod.SQLITE_PATH))
        try:
            n_frames = con.execute(
                "SELECT COUNT(*) FROM inspection_frames WHERE inspection_id = ?",
                (insp_id,),
            ).fetchone()[0]
            n_core_imgs = con.execute(
                "SELECT COUNT(*) FROM images WHERE image_id LIKE ?",
                (f"{insp_id}%",),
            ).fetchone()[0]
            n_core_dets = con.execute(
                "SELECT COUNT(*) FROM damage_detections WHERE image_id LIKE ?",
                (f"{insp_id}%",),
            ).fetchone()[0]
            assert n_frames == 2
            assert n_core_imgs == 2
            assert n_core_dets == res["summary"]["total_detections"]
        finally:
            con.close()

    def test_video_upload_with_gpx_interpolation(self, insp_client):
        if not REAL_IMG_1.exists() or not REAL_IMG_2.exists() or not MODEL_PATH.exists():
            pytest.skip("Real sample frames or model weights not available")

        client, tmp_path = insp_client

        # Build a tiny 2.2-second MP4 video at 5 fps from two real road frames
        vid_path = tmp_path / "sample_road_clip.mp4"
        img1 = cv2.imread(str(REAL_IMG_1))
        img2 = cv2.imread(str(REAL_IMG_2))
        h, w = img1.shape[:2]
        img2_resized = cv2.resize(img2, (w, h))
        writer = cv2.VideoWriter(
            str(vid_path), cv2.VideoWriter_fourcc(*"mp4v"), 5.0, (w, h)
        )
        assert writer.isOpened()
        for _ in range(6):
            writer.write(img1)
        for _ in range(5):
            writer.write(img2_resized)
        writer.release()

        # Matching GPX track along RS_001 (spanning 5 seconds)
        gpx_content = """<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="pytest">
  <trk><trkseg>
    <trkpt lat="12.9716" lon="77.5946"><time>2026-12-12T04:00:00Z</time></trkpt>
    <trkpt lat="12.9720" lon="77.5960"><time>2026-12-12T04:00:05Z</time></trkpt>
  </trkseg></trk>
</gpx>
"""
        gpx_path = tmp_path / "track.gpx"
        gpx_path.write_text(gpx_content, encoding="utf-8")

        insp = client.post(
            "/inspections",
            json={
                "name": "Video + GPX Clip",
                "corridor_id": "C01",
                "inspection_date": "2026-12-12",
            },
        ).json()
        insp_id = insp["inspection_id"]

        with vid_path.open("rb") as vf, gpx_path.open("rb") as gf:
            up_resp = client.post(
                f"/inspections/{insp_id}/files",
                files=[
                    ("files", ("sample_road_clip.mp4", vf, "video/mp4")),
                    ("gpx_file", ("track.gpx", gf, "application/gpx+xml")),
                ],
            )
        assert up_resp.status_code == 200
        assert up_resp.json()["has_gpx"] is True

        assert client.post(f"/inspections/{insp_id}/start").status_code == 200
        res = client.get(f"/inspections/{insp_id}/results").json()

        assert res["inspection"]["status"] == "completed"
        assert res["summary"]["processed_frames"] >= 2
        assert all(fr["t_s"] is not None for fr in res["frames"])
        assert all(fr["gps_source"] == "gpx_interpolated" for fr in res["frames"])
        assert res["summary"]["total_detections"] > 0

    def test_invalid_files_removal_and_security(self, insp_client):
        if not REAL_IMG_1.exists():
            pytest.skip("Real sample frame not available")

        client, tmp_path = insp_client

        insp = client.post(
            "/inspections",
            json={"name": "Validation Test", "inspection_date": "2026-12-12"},
        ).json()
        insp_id = insp["inspection_id"]

        # Starting with 0 files fails cleanly
        empty_start = client.post(f"/inspections/{insp_id}/start")
        assert empty_start.status_code == 400

        # Unsupported extension rejected
        bad_resp = client.post(
            f"/inspections/{insp_id}/files",
            files=[("files", ("notes.txt", b"hello", "text/plain"))],
        )
        assert bad_resp.status_code == 400

        # Empty image rejected
        zero_resp = client.post(
            f"/inspections/{insp_id}/files",
            files=[("files", ("blank.jpg", b"", "image/jpeg"))],
        )
        assert zero_resp.status_code == 400

        # Malformed GPX rejected
        bad_gpx = client.post(
            f"/inspections/{insp_id}/files",
            files=[("gpx_file", ("bad.gpx", b"<not-valid-xml", "application/gpx+xml"))],
        )
        assert bad_gpx.status_code == 400

        # Upload valid image then delete before starting
        with REAL_IMG_1.open("rb") as f:
            ok_up = client.post(
                f"/inspections/{insp_id}/files",
                files=[("files", ("temp.jpg", f, "image/jpeg"))],
            )
        assert ok_up.status_code == 200
        file_id = ok_up.json()["uploaded"][0]["file_id"]

        del_resp = client.delete(f"/inspections/{insp_id}/files/{file_id}")
        assert del_resp.status_code == 200
        assert del_resp.json()["total_files"] == 0

        # Path traversal blocked
        trav = client.get("/inspections/media?path=../../etc/passwd")
        assert trav.status_code == 403
