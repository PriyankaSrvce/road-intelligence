export type PageKey =
  | 'Overview'
  | 'Road Inspection'
  | 'Geospatial Map'
  | 'Detection Explorer'
  | 'Surveys'
  | 'Analytics'
  | 'Model Evaluation'
  | 'Reports'
  | 'Settings'

export type ConditionBand = 'good' | 'fair' | 'poor' | 'very_poor'

export type DefectClassName =
  | 'pothole'
  | 'alligator_crack'
  | 'longitudinal_crack'
  | 'transverse_crack'

export interface HealthResponse {
  status: string
  database: string
}

export interface ClassStat {
  class_id: number
  class_name: DefectClassName | string
  count: number
  pct: number
  mean_conf: number | null
}

export interface ConditionStat {
  band: ConditionBand | string
  count: number
  pct: number
}

export interface RoadSegmentItem {
  segment_id: string
  corridor_id: string
  road_type: string | null
  length_m: number
  start_km: number
  end_km: number
  score: number | null
  band: ConditionBand | string | null
  n_defects: number
  defect_density: number
  coordinates: [number, number][]
}

export interface KmBinStat {
  label: string
  segments: number
  length_km: number
  n_defects: number
  defects_per_km: number
  mean_score: number | null
  worst_band: ConditionBand | string
}

export interface FieldSummary {
  source: string
  data_type: string
  corridor: {
    corridor_id: string
    name: string
    notes: string | null
    distance_km: number
    gpx_distance_km: number
    trackpoints: number
    start_time: string | null
    end_time: string | null
    avg_speed_kmh: number | null
    moving_avg_speed_kmh: number | null
    max_speed_kmh: number | null
  }
  survey: {
    survey_id: number
    corridor_id: string
    survey_date: string
    video_file: string
    notes: string | null
    total_clips: number
    total_frames_extracted: number
    frames_kept: number
    frames_rejected: number
  }
  counts: {
    segments: number
    images: number
    detections: number
    surveys: number
  }
  defect_density_per_km: number
  mean_confidence: number | null
  class_distribution: ClassStat[]
  condition_distribution: ConditionStat[]
  segments: RoadSegmentItem[]
  km_bins: KmBinStat[]
  data_integrity: {
    gnss_mode: string
    sensor_mode: string
    model_name: string
    confidence_note: string
    condition_note: string
    physical_measurements: string
  }
}

export interface FieldDetection {
  detection_id: string
  path: string
  clip_file: string
  t_s: number | null
  utc_time: string
  lat: number | null
  lon: number | null
  speed_kmh: number | null
  class_id: string
  class_name: DefectClassName | string
  conf: number | null
  x1: number | null
  y1: number | null
  x2: number | null
  y2: number | null
  area_ratio: number | null
  gps_quality: string
  data_source: string
  image_url: string | null
  annotated_url?: string | null
  image_width?: number | null
  image_height?: number | null
  gps_tagged?: boolean
  gps_source?: string
  segment_id: string | null
}

export interface FieldDetectionsResponse {
  source: string
  data_type: string
  total: number
  limit: number
  offset: number
  items: FieldDetection[]
}

export interface FieldSurveyClip {
  clip_file: string
  gpx_start_utc: string
  duration_s: number | null
  sync_method: string
  sync_note: string
  detection_count: number
  kept_frames: number
  rejected_frames: number
  sample_image_url: string | null
  data_type: string
}

export interface FieldSurveysResponse {
  source: string
  total: number
  total_frames_extracted: number
  kept_frames: number
  rejected_frames: number
  db_survey: Record<string, unknown> | null
  items: FieldSurveyClip[]
}

export interface FieldRouteResponse {
  source: string
  data_type: string
  point_count: number
  distance_km: number
  duration_s: number | null
  avg_speed_kmh: number | null
  moving_avg_speed_kmh: number | null
  max_speed_kmh: number | null
  start_time: string | null
  end_time: string | null
  bounds: {
    min_lat: number
    max_lat: number
    min_lon: number
    max_lon: number
  }
  geojson: {
    type: 'Feature'
    properties: {
      name: string
      format: string
      distance_km: number
    }
    geometry: {
      type: 'LineString'
      coordinates: [number, number][]
    }
  }
  timestamps: string[]
}

export interface EvalResults {
  weights: string
  eval_type: string
  domain: string
  n_images: number
  n_boxes: number
  boxes_per_class: Record<string, number>
  not_evaluable_classes: string[]
  val_settings: Record<string, unknown>
  map50: number
  map50_95: number
  per_class: Record<
    string,
    {
      class_id: number
      gt_boxes: number
      precision: number
      recall: number
      f1: number
      ap50: number
      ap50_95: number
    }
  >
  inference_fps: number
  inference_ms: number
  qualitative_examples: Array<{
    image: string
    gt: number
    tp: number
    fn: number
    fp: number
    type: string
    cause: string
  }>
  mlflow_run_id: string
}

export interface ManualReviewItem {
  rank: string
  path: string
  class_name: string
  conf: number | null
  verdict: 'tp' | 'fp' | string
  image_url: string | null
}

export interface FieldEvalResponse {
  eval_results: EvalResults | null
  model_comparison: Array<Record<string, string>>
  manual_review: ManualReviewItem[]
  rdd_class_counts: Array<Record<string, string>>
  baseline_metrics: Array<Record<string, string>>
  figures: Record<string, string>
}

export type TriageDecision = 'verified' | 'false_positive' | 'work_order'

export interface CorridorOption {
  corridor_id: string
  name: string
}

export type InspectionStatusType =
  | 'created'
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'

export interface InspectionRecord {
  inspection_id: string
  name: string
  corridor_id: string | null
  inspection_date: string
  status: InspectionStatusType
  progress_pct: number
  status_message: string | null
  error_message: string | null
  has_gpx: boolean | number
  manual_lat: number | null
  manual_lon: number | null
  gps_note: string | null
  total_files: number
  total_frames: number
  processed_frames: number
  total_detections: number
  geotagged_detections: number
  ungeotagged_detections: number
  survey_id: number | null
  created_at: string
  updated_at: string
  completed_at: string | null
}

export interface InspectionFrame {
  frame_id: string
  file_id: string
  frame_index: number
  t_s: number | null
  captured_at: string | null
  image_width: number | null
  image_height: number | null
  gps_tagged: boolean
  gps_source: string
  lat: number | null
  lon: number | null
  segment_id: string | null
  segment_distance_m: number | null
  segment_confidence: string | null
  original_url: string | null
  annotated_url: string | null
  inference_ms: number | null
  num_detections: number
  schema_1_0: Record<string, unknown> | null
}

export interface InspectionDetection {
  detection_id: string
  frame_id: string
  class_id: number
  class_code: string
  class_name: string
  confidence: number
  x_min: number
  y_min: number
  x_max: number
  y_max: number
  area_ratio: number
  model_version: string
  gps_tagged: boolean
  gps_source: string
  lat: number | null
  lon: number | null
  segment_id: string | null
  t_s: number | null
  captured_at: string | null
  image_width: number | null
  image_height: number | null
  original_url: string | null
  annotated_url: string | null
}

export interface InspectionResultsResponse {
  inspection: InspectionRecord
  model: {
    weights: string
    model_version: string
    conf_threshold: number
    schema_version: string
  }
  summary: {
    total_files: number
    total_frames: number
    processed_frames: number
    total_detections: number
    geotagged_detections: number
    ungeotagged_detections: number
    geotagged_frames: number
    ungeotagged_frames: number
    matched_segments: Array<{ segment_id: string; detections: number }>
  }
  class_distribution: Array<{
    class_name: string
    count: number
    pct: number
    mean_conf: number
  }>
  files: Array<{
    file_id: string
    original_filename: string
    file_kind: string
    size_bytes: number
    url: string | null
  }>
  frames: InspectionFrame[]
  detections: InspectionDetection[]
}
