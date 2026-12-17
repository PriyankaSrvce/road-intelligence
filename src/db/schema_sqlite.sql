-- UrbanRoadAI: SQLite schema for offline demonstration.
-- Mirrors src/db/schema.sql but without PostGIS types.
-- Geometry stored as WKT text; spatial queries use lat/lon directly.
--
-- data_source: 'real' | 'simulated'
--   Every row of survey data must declare its provenance.
--   The dashboard shows a "SIMULATED DEMO DATA" badge for simulated rows.

CREATE TABLE IF NOT EXISTS damage_classes (
  class_id   INTEGER PRIMARY KEY,
  class_name TEXT NOT NULL UNIQUE
);
INSERT OR IGNORE INTO damage_classes (class_id, class_name) VALUES
  (0,'longitudinal_crack'),
  (1,'transverse_crack'),
  (2,'alligator_crack'),
  (3,'pothole');

CREATE TABLE IF NOT EXISTS corridors (
  corridor_id TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  notes       TEXT,
  data_source TEXT NOT NULL DEFAULT 'simulated' CHECK (data_source IN ('real','simulated'))
);

CREATE TABLE IF NOT EXISTS road_segments (
  segment_id  TEXT PRIMARY KEY,
  corridor_id TEXT REFERENCES corridors,
  osm_way_id  INTEGER,
  road_name   TEXT,
  road_type   TEXT,
  length_m    REAL CHECK (length_m > 0),
  geom_wkt    TEXT,  -- WKT LineString in EPSG:4326
  data_source TEXT NOT NULL DEFAULT 'simulated' CHECK (data_source IN ('real','simulated'))
);

CREATE TABLE IF NOT EXISTS surveys (
  survey_id   INTEGER PRIMARY KEY AUTOINCREMENT,
  corridor_id TEXT NOT NULL REFERENCES corridors,
  survey_date TEXT NOT NULL,           -- ISO date YYYY-MM-DD
  video_file  TEXT,
  notes       TEXT,
  data_source TEXT NOT NULL DEFAULT 'simulated' CHECK (data_source IN ('real','simulated')),
  UNIQUE (corridor_id, survey_date, video_file)
);

CREATE TABLE IF NOT EXISTS images (
  image_id    TEXT PRIMARY KEY,
  survey_id   INTEGER NOT NULL REFERENCES surveys,
  segment_id  TEXT REFERENCES road_segments,
  captured_at TEXT NOT NULL,            -- ISO timestamp
  lat         REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lon         REAL NOT NULL CHECK (lon BETWEEN -180 AND 180),
  blur_score  REAL,
  file_path   TEXT NOT NULL,
  data_source TEXT NOT NULL DEFAULT 'simulated' CHECK (data_source IN ('real','simulated'))
);

CREATE TABLE IF NOT EXISTS damage_detections (
  detection_id INTEGER PRIMARY KEY AUTOINCREMENT,
  image_id     TEXT NOT NULL REFERENCES images ON DELETE CASCADE,
  class_id     INTEGER NOT NULL REFERENCES damage_classes,
  confidence   REAL NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  x_min REAL, y_min REAL, x_max REAL, y_max REAL,
  area_ratio   REAL CHECK (area_ratio BETWEEN 0 AND 1),
  severity     TEXT CHECK (severity IN ('low','moderate','high')),
  model_version TEXT NOT NULL,
  data_source  TEXT NOT NULL DEFAULT 'simulated' CHECK (data_source IN ('real','simulated'))
);

CREATE TABLE IF NOT EXISTS condition_history (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  segment_id     TEXT NOT NULL REFERENCES road_segments,
  survey_id      INTEGER NOT NULL REFERENCES surveys,
  survey_date    TEXT NOT NULL,
  score          REAL NOT NULL CHECK (score BETWEEN 0 AND 100),
  band           TEXT CHECK (band IN ('good','fair','poor','very_poor')),
  n_defects      INTEGER,
  defect_density REAL,
  data_source    TEXT NOT NULL DEFAULT 'simulated' CHECK (data_source IN ('real','simulated')),
  UNIQUE (segment_id, survey_id)
);

CREATE TABLE IF NOT EXISTS weather_data (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  corridor_id TEXT NOT NULL REFERENCES corridors,
  obs_date    TEXT NOT NULL,
  rainfall_mm REAL, temp_c REAL, humidity_pct REAL,
  source      TEXT,
  UNIQUE (corridor_id, obs_date)
);

CREATE TABLE IF NOT EXISTS maintenance_records (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  segment_id TEXT NOT NULL REFERENCES road_segments,
  done_on    TEXT,
  work_type  TEXT,
  source     TEXT
);

CREATE TABLE IF NOT EXISTS predictions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  segment_id    TEXT NOT NULL REFERENCES road_segments,
  made_at       TEXT NOT NULL DEFAULT (datetime('now')),
  horizon_days  INTEGER NOT NULL,
  risk_prob     REAL NOT NULL CHECK (risk_prob BETWEEN 0 AND 1),
  model_version TEXT NOT NULL,
  data_source   TEXT NOT NULL DEFAULT 'simulated' CHECK (data_source IN ('real','simulated'))
);

CREATE TABLE IF NOT EXISTS pothole_measurements (
  measurement_id     TEXT PRIMARY KEY,
  detection_id       TEXT NOT NULL,
  source_type        TEXT NOT NULL CHECK (source_type IN ('field_csv','inspection','manual')),
  image_id           TEXT,
  segment_id         TEXT,
  measurement_method TEXT NOT NULL,
  is_simulated       INTEGER NOT NULL DEFAULT 1,
  is_experimental    INTEGER NOT NULL DEFAULT 0,
  length_cm          REAL,
  width_cm           REAL,
  max_depth_cm       REAL,
  volume_cm3         REAL,
  volume_liters      REAL,
  volume_m3          REAL,
  model_version      TEXT,
  confidence         REAL,
  limitations        TEXT NOT NULL,
  created_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pothole_simulations (
  simulation_id    TEXT PRIMARY KEY,
  detection_id     TEXT,
  source_type      TEXT NOT NULL DEFAULT 'manual',
  length_cm        REAL NOT NULL CHECK (length_cm > 0),
  width_cm         REAL NOT NULL CHECK (width_cm > 0),
  max_depth_cm     REAL NOT NULL CHECK (max_depth_cm > 0),
  surface_shape    TEXT NOT NULL,
  profile_type     TEXT NOT NULL,
  grid_resolution  INTEGER NOT NULL,
  volume_cm3       REAL NOT NULL,
  volume_liters    REAL NOT NULL,
  volume_m3        REAL NOT NULL,
  surface_area_cm2 REAL NOT NULL,
  mean_depth_cm    REAL NOT NULL,
  status_label     TEXT NOT NULL,
  params_json      TEXT,
  created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS depth_estimation_results (
  depth_id               TEXT PRIMARY KEY,
  detection_id           TEXT NOT NULL,
  source_type            TEXT NOT NULL,
  image_path             TEXT,
  model_id               TEXT NOT NULL,
  model_name             TEXT NOT NULL,
  status                 TEXT NOT NULL,
  is_experimental        INTEGER NOT NULL DEFAULT 1,
  metric_scale_calibrated INTEGER NOT NULL DEFAULT 0,
  rel_depth_min          REAL,
  rel_depth_max          REAL,
  rel_depth_mean         REAL,
  bbox_rel_depression    REAL,
  depth_map_path         TEXT,
  limitations            TEXT NOT NULL,
  created_at             TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inspection_gps_tracks (
  track_id          TEXT PRIMARY KEY,
  inspection_id     TEXT NOT NULL,
  file_id           TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  file_format       TEXT NOT NULL,
  point_count       INTEGER NOT NULL,
  distance_km       REAL NOT NULL DEFAULT 0,
  start_time        TEXT,
  end_time          TEXT,
  bounds_json       TEXT,
  track_geojson     TEXT NOT NULL,
  points_json       TEXT NOT NULL,
  created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS camera_calibrations (
  calibration_id         TEXT PRIMARY KEY,
  name                   TEXT NOT NULL,
  calibration_type       TEXT NOT NULL,
  status                 TEXT NOT NULL,
  metric_scale_validated INTEGER NOT NULL DEFAULT 0,
  depth_scale_validated  INTEGER NOT NULL DEFAULT 0,
  image_width            INTEGER,
  image_height           INTEGER,
  fx                     REAL,
  fy                     REAL,
  cx                     REAL,
  cy                     REAL,
  distortion_json        TEXT,
  reprojection_error_px  REAL,
  cm_per_px              REAL,
  depth_scale_cm         REAL,
  uncertainty_pct        REAL,
  notes                  TEXT,
  created_at             TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pothole_reconstructions (
  reconstruction_id      TEXT PRIMARY KEY,
  detection_id           TEXT NOT NULL,
  source_type            TEXT NOT NULL,
  calibration_id         TEXT,
  depth_model_id         TEXT NOT NULL,
  reconstruction_status  TEXT NOT NULL,
  metric_calibrated      INTEGER NOT NULL DEFAULT 0,
  surface_area_px        INTEGER NOT NULL,
  max_rel_depth          REAL NOT NULL,
  mean_rel_depth         REAL NOT NULL,
  surface_irregularity   REAL NOT NULL,
  road_plane_fit_rms     REAL NOT NULL,
  length_cm              REAL,
  width_cm               REAL,
  surface_area_cm2       REAL,
  max_depth_cm           REAL,
  volume_cm3             REAL,
  volume_liters          REAL,
  volume_m3              REAL,
  measurement_confidence REAL NOT NULL,
  segmentation_json      TEXT,
  seg_overlay_path       TEXT,
  depth_map_path         TEXT,
  side_by_side_path      TEXT,
  created_at             TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pothole_severity_assessments (
  severity_id            TEXT PRIMARY KEY,
  detection_id           TEXT NOT NULL,
  reconstruction_id      TEXT,
  severity_level         TEXT NOT NULL,
  severity_index         REAL,
  measurement_basis      TEXT NOT NULL,
  metric_calibrated      INTEGER NOT NULL DEFAULT 0,
  available_signals_json TEXT,
  missing_signals_json   TEXT,
  recommended_action     TEXT,
  rationale              TEXT,
  created_at             TEXT NOT NULL
);
