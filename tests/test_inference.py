"""Tests for src/vision/inference.py (Schema 1.0).

Runs full model tests locally when ultralytics + DVC weights exist, and falls
back to mocked YOLO tests in lightweight CI environments.
"""
import os
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

os.environ.setdefault("YOLO_CONFIG_DIR", str(Path("runs/.ultralytics").resolve()))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

if "ultralytics" not in sys.modules:
    try:
        import ultralytics  # noqa: F401
        HAS_ULTRALYTICS = True
    except ImportError:
        HAS_ULTRALYTICS = False
        stub = types.ModuleType("ultralytics")
        stub.YOLO = object
        sys.modules["ultralytics"] = stub
else:
    HAS_ULTRALYTICS = True

from src.vision.inference import (  # noqa: E402
    DEFAULT_CONF,
    DEFAULT_MODEL_VERSION,
    DEFAULT_WEIGHTS,
    RoadDamageDetector,
    SCHEMA_VERSION,
    run_inference,
    to_db_rows,
)

HAS_WEIGHTS = HAS_ULTRALYTICS and Path(DEFAULT_WEIGHTS).exists()
REQUIRED_TOP_KEYS = {
    "schema_version",
    "image_id",
    "image_width",
    "image_height",
    "model_version",
    "conf_threshold",
    "inference_ms",
    "num_detections",
    "detections",
}
REQUIRED_DET_KEYS = {
    "class_id",
    "class_code",
    "class_name",
    "confidence",
    "x_min",
    "y_min",
    "x_max",
    "y_max",
    "area_ratio",
    "model_version",
}
SAMPLE_WITH_DET = Path("data/processed/rdd2022_tiny/images/test")


class TestInferenceSchema(unittest.TestCase):
    def test_empty_result_on_blank_image(self):
        if not HAS_WEIGHTS:
            self.skipTest("DVC weights or ultralytics not present in CI")
        blank = np.zeros((480, 640, 3), dtype=np.uint8)
        res = run_inference(blank, image_id="BLANK_001", conf_threshold=0.99)
        self.assertEqual(set(res.keys()), REQUIRED_TOP_KEYS)
        self.assertEqual(res["schema_version"], SCHEMA_VERSION)
        self.assertEqual(res["image_id"], "BLANK_001")
        self.assertEqual(res["image_width"], 640)
        self.assertEqual(res["image_height"], 480)
        self.assertEqual(res["model_version"], DEFAULT_MODEL_VERSION)
        self.assertEqual(res["conf_threshold"], 0.99)
        self.assertEqual(res["num_detections"], 0)
        self.assertEqual(res["detections"], [])
        self.assertEqual(to_db_rows(res), [])

    def test_non_empty_result_and_schema_keys(self):
        if not HAS_WEIGHTS:
            self.skipTest("DVC weights or ultralytics not present in CI")
        imgs = sorted(SAMPLE_WITH_DET.glob("*.jpg"))[:10]
        if not imgs:
            self.skipTest("No sample images in data/processed/rdd2022_tiny/images/test")
        found = None
        for p in imgs:
            res = run_inference(p, conf_threshold=0.05)
            if res["num_detections"] > 0:
                found = res
                break
        self.assertIsNotNone(found, "Expected at least one detection across 10 sample images at conf=0.05")
        self.assertEqual(set(found.keys()), REQUIRED_TOP_KEYS)
        self.assertEqual(found["num_detections"], len(found["detections"]))
        confs = [d["confidence"] for d in found["detections"]]
        self.assertEqual(confs, sorted(confs, reverse=True))
        for d in found["detections"]:
            self.assertEqual(set(d.keys()), REQUIRED_DET_KEYS)
            self.assertGreater(d["area_ratio"], 0.0)
            self.assertLessEqual(d["area_ratio"], 1.0)
            self.assertGreaterEqual(d["confidence"], 0.0)
            self.assertLessEqual(d["confidence"], 1.0)
            self.assertEqual(d["model_version"], DEFAULT_MODEL_VERSION)
        rows = to_db_rows(found)
        self.assertEqual(len(rows), found["num_detections"])
        self.assertTrue(all(r["image_id"] == found["image_id"] for r in rows))

    def test_numpy_array_requires_image_id(self):
        class FakeYOLO:
            def __init__(self, *_a, **_kw):
                self.names = {0: "longitudinal_crack", 1: "transverse_crack", 2: "alligator_crack", 3: "pothole"}

        with patch("src.vision.inference.YOLO", FakeYOLO):
            det = RoadDamageDetector(weights=DEFAULT_WEIGHTS)
            arr = np.zeros((240, 320, 3), dtype=np.uint8)
            with self.assertRaisesRegex(ValueError, "image_id is required"):
                det.predict(arr)

    def test_class_name_mismatch_raises(self):
        class FakeYOLO:
            def __init__(self, *_a, **_kw):
                self.names = {0: "wrong_class"}

        with patch("src.vision.inference.YOLO", FakeYOLO):
            with self.assertRaisesRegex(ValueError, "do not match"):
                RoadDamageDetector(weights=DEFAULT_WEIGHTS)

    def test_default_conf_is_tuned(self):
        self.assertGreater(DEFAULT_CONF, 0.05)
        self.assertLess(DEFAULT_CONF, 0.25)


if __name__ == "__main__":
    unittest.main()
