"""Tests for FastAPI endpoints (src.api.main)."""
import pytest


class TestHealth:
    def test_health(self, api_client):
        resp = api_client.get("/health")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "ok"
        assert data["database"] == "sqlite"


class TestSegments:
    def test_list_segments(self, api_client):
        resp = api_client.get("/segments")
        assert resp.status_code == 200
        data = resp.json()
        assert isinstance(data, list)
        assert len(data) >= 2  # seeded 2 segments

    def test_segment_detail(self, api_client):
        resp = api_client.get("/segments/RS_001")
        assert resp.status_code == 200
        data = resp.json()
        assert data["segment_id"] == "RS_001"
        assert "road_name" in data

    def test_segment_not_found(self, api_client):
        resp = api_client.get("/segments/NONEXISTENT")
        assert resp.status_code == 404


class TestHistory:
    def test_history(self, api_client):
        resp = api_client.get("/segments/RS_001/history")
        assert resp.status_code == 200
        data = resp.json()
        assert isinstance(data, list)
        assert len(data) >= 1  # seeded 1 condition_history row

    def test_history_empty_segment(self, api_client):
        resp = api_client.get("/segments/RS_002/history")
        assert resp.status_code == 200
        data = resp.json()
        assert isinstance(data, list)


class TestRisk:
    def test_risk(self, api_client):
        resp = api_client.get("/risk")
        assert resp.status_code == 200
        data = resp.json()
        assert isinstance(data, list)

    def test_risk_with_top(self, api_client):
        resp = api_client.get("/risk?top=1")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data) <= 1


class TestStats:
    def test_stats(self, api_client):
        resp = api_client.get("/stats")
        assert resp.status_code == 200
        data = resp.json()
        assert "total_segments" in data
        assert "total_images" in data
        assert "total_detections" in data
        assert "total_surveys" in data
        assert data["total_segments"] >= 2
        assert data["total_detections"] >= 3


class TestDetect:
    def test_detect_no_file(self, api_client):
        resp = api_client.post("/detect")
        assert resp.status_code == 422  # validation error


class TestFieldEndpoints:
    def test_field_summary(self, api_client):
        resp = api_client.get("/field/summary")
        assert resp.status_code == 200
        data = resp.json()
        assert data["counts"]["segments"] == 84
        assert data["counts"]["images"] == 822
        assert data["counts"]["detections"] == 348
        assert len(data["km_bins"]) > 0

    def test_field_detections_filter(self, api_client):
        resp = api_client.get("/field/detections?class_name=pothole&limit=5")
        assert resp.status_code == 200
        data = resp.json()
        assert data["total"] == 69
        assert len(data["items"]) == 5
        assert all(item["class_name"] == "pothole" for item in data["items"])

    def test_field_surveys_and_route(self, api_client):
        surveys = api_client.get("/field/surveys")
        assert surveys.status_code == 200
        assert surveys.json()["total"] == 5

        route = api_client.get("/field/route")
        assert route.status_code == 200
        rdata = route.json()
        assert rdata["point_count"] == 1777
        assert rdata["geojson"]["geometry"]["type"] == "LineString"

    def test_field_eval_and_image_security(self, api_client):
        ev = api_client.get("/field/eval")
        assert ev.status_code == 200
        assert len(ev.json()["manual_review"]) == 24

        bad_img = api_client.get("/field/image?path=../../etc/passwd")
        assert bad_img.status_code == 403


