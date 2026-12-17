"""Generate real-data road condition scores for UrbanRoadAI."""

import sqlite3
from pathlib import Path
from collections import defaultdict

from src.prediction.scoring import score_segment

ROOT = Path(__file__).resolve().parents[1]
DB_PATH = ROOT / "data" / "roads_real.db"

def main():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row

    try:
        conn.execute("PRAGMA foreign_keys = ON")

        survey = conn.execute("""
            SELECT survey_id, survey_date
            FROM surveys
            WHERE data_source = 'real'
            ORDER BY survey_id DESC
            LIMIT 1
        """).fetchone()

        if not survey:
            raise RuntimeError("No real survey found.")

        survey_id = survey["survey_id"]
        survey_date = survey["survey_date"]

        segments = conn.execute("""
            SELECT segment_id, length_m
            FROM road_segments
        """).fetchall()

        detections = conn.execute("""
            SELECT
                i.segment_id,
                d.class_id,
                d.confidence,
                d.area_ratio,
                d.severity
            FROM damage_detections d
            JOIN images i ON d.image_id = i.image_id
            WHERE d.data_source = 'real'
              AND i.data_source = 'real'
              AND i.segment_id IS NOT NULL
        """).fetchall()

        grouped = defaultdict(list)
        for row in detections:
            grouped[row["segment_id"]].append(dict(row))

        results = []

        for segment in segments:
            segment_id = segment["segment_id"]
            length_m = segment["length_m"] or 0

            result = score_segment(
                grouped.get(segment_id, []),
                segment_length_m=length_m,
            )

            results.append((
                segment_id,
                survey_id,
                survey_date,
                result["score"],
                result["band"],
                result["n_defects"],
                result["defect_density"],
                "real",
            ))

        with conn:
            conn.executemany("""
                INSERT INTO condition_history (
                    segment_id, survey_id, survey_date,
                    score, band, n_defects,
                    defect_density, data_source
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(segment_id, survey_id)
                DO UPDATE SET
                    survey_date = excluded.survey_date,
                    score = excluded.score,
                    band = excluded.band,
                    n_defects = excluded.n_defects,
                    defect_density = excluded.defect_density,
                    data_source = excluded.data_source
            """, results)

        print("\n=== REAL CONDITION SCORING COMPLETE ===")
        print(f"Survey: {survey_id} ({survey_date})")
        print(f"Segments scored: {len(results)}")
        print(f"Detections considered: {len(detections)}")
        print("Severity assumption: moderate when missing")
        print("Confidence threshold: 0.30")

        print("\nCondition band distribution:")
        for row in conn.execute("""
            SELECT band, COUNT(*) AS segments
            FROM condition_history
            WHERE survey_id = ? AND data_source = 'real'
            GROUP BY band
            ORDER BY band
        """, (survey_id,)):
            print(f"{row['band']}: {row['segments']}")

        print("\nSegments with zero qualifying detections:",
              conn.execute("""
                  SELECT COUNT(*)
                  FROM condition_history
                  WHERE survey_id = ?
                    AND n_defects = 0
                    AND data_source = 'real'
              """, (survey_id,)).fetchone()[0])

    finally:
        conn.close()

if __name__ == "__main__":
    main()
