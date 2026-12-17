export type PageKey =
  | 'Overview'
  | 'Road Inspection'
  | 'Geospatial Map'
  | 'Pothole Intelligence'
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
  osm_way_id?: number | null
  road_name?: string | null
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
  notes?: string | null
  is_baseline?: boolean
  survey_count?: number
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
    paired_gps_file_id?: string | null
    gps_offset_s?: number
    video_start_utc?: string | null
    video_duration_s?: number | null
    url: string | null
  }>
  routes?: Array<{
    track_id: string
    file_id: string
    original_filename: string
    file_format: string
    point_count: number
    distance_km: number
    start_time: string | null
    end_time: string | null
    bounds: { min_lat: number; max_lat: number; min_lon: number; max_lon: number } | null
    geojson: GpsTrackPreview['geojson']
  }>
  frames: InspectionFrame[]
  detections: InspectionDetection[]
}

export interface GpsTrackPreview {
  track_id: string
  file_id: string
  original_filename: string
  file_format: string
  point_count: number
  distance_km: number
  start_time: string | null
  end_time: string | null
  bounds: { min_lat: number; max_lat: number; min_lon: number; max_lon: number } | null
  geojson: {
    type: 'Feature'
    properties: Record<string, unknown>
    geometry: { type: 'LineString' | 'Point'; coordinates: [number, number][] | [number, number] }
  }
}

export interface InspectionPreviewResponse {
  inspection: InspectionRecord
  media_files: Array<{
    file_id: string
    original_filename: string
    file_kind: 'image' | 'video'
    size_bytes: number
    video_duration_s: number | null
    paired_gps_file_id: string | null
    gps_offset_s: number
    video_start_utc: string | null
    sync_status: string
    url: string | null
  }>
  gps_tracks: GpsTrackPreview[]
  bounds: { min_lat: number; max_lat: number; min_lon: number; max_lon: number } | null
}

export interface GisScopeSurveyOption {
  inspection_id: string
  name: string
  corridor_id: string | null
  inspection_date: string
  status: string
  total_detections: number
  geotagged_detections?: number
  is_baseline?: boolean
}

export interface GisScopeRoute {
  track_id: string
  inspection_id: string
  corridor_id: string | null
  label: string
  distance_km: number
  point_count: number
  geojson: {
    type: 'Feature'
    properties: Record<string, unknown>
    geometry: { type: 'LineString' | 'Point'; coordinates: [number, number][] | [number, number] }
  }
}

export interface GisScopeResponse {
  corridor_id: string
  inspection_id: string
  include_baseline_segments: boolean
  areas: CorridorOption[]
  surveys: GisScopeSurveyOption[]
  routes: GisScopeRoute[]
  detections: FieldDetection[]
  playback_track: Array<{ lon: number; lat: number; ts: string | null }>
  bounds: { min_lat: number; max_lat: number; min_lon: number; max_lon: number } | null
}

export type SurfaceShape = 'elliptical' | 'circular' | 'irregular'
export type ProfileType = 'parabolic' | 'conical' | 'flat_bottom' | 'irregular_bowl'

export interface MaintenanceRecommendation {
  priority: 'high' | 'moderate' | 'low' | string
  action_title: string
  rationale: string
  recommended_steps: string[]
  triggers: string[]
  simulated_material_note: string | null
  disclaimer: string
}

export interface SegmentDetailResponse {
  segment_id: string
  corridor_id: string
  osm_way_id: number | null
  road_name: string | null
  road_type: string | null
  length_m: number
  score: number | null
  band: string | null
  n_defects: number
  defect_density: number
  survey_date: string | null
  coordinates: [number, number][]
  class_breakdown: Record<string, number>
  detections: Array<{
    detection_id: string
    class_name: string
    conf: number | null
    lat: number | null
    lon: number | null
    t_s: number | null
    utc_time: string | null
    image_url: string | null
  }>
  maintenance: MaintenanceRecommendation
  reconstructions?: Array<Record<string, unknown>>
  severity_assessments?: Array<Record<string, unknown>>
  calibrations?: CameraCalibration[]
}

export interface CameraCalibration {
  calibration_id: string
  name: string
  method: 'checkerboard' | 'reference_marker' | 'manual'
  image_width: number | null
  image_height: number | null
  fx: number | null
  fy: number | null
  cx: number | null
  cy: number | null
  intrinsic_matrix: number[][] | null
  distortion_coeffs: number[] | null
  reprojection_error_px: number | null
  cm_per_px: number | null
  depth_scale_cm: number | null
  reference_width_cm: number | null
  reference_pixel_width: number | null
  checkerboard_cols: number | null
  checkerboard_rows: number | null
  square_size_cm: number | null
  metric_scale_validated: boolean
  uncertainty_pct: number | null
  notes: string | null
  created_at: string
}

export interface PotholeReconstructionResult {
  status: string
  reconstruction_status: string
  is_experimental: boolean
  planar_calibrated: boolean
  metric_calibrated: boolean
  physical_dimensions_available: boolean
  depth_model: {
    model_id: string
    model_name: string
    backend: string
    metric_scale: boolean
    raw_disparity_min?: number
    raw_disparity_max?: number
  }
  segmentation: {
    method: string
    area_px: number
    bbox_area_px: number
    fill_ratio: number
    compactness: number
    segmentation_quality: number
  }
  roi_bounds: { x1: number; y1: number; x2: number; y2: number }
  geometry: {
    surface_area_px: number
    span_x_px: number
    span_y_px: number
    max_rel_depth: number
    mean_rel_depth: number
    surface_irregularity: number
    road_plane_fit_rms: number
    length_cm: number | null
    width_cm: number | null
    surface_area_cm2: number | null
    max_depth_cm: number | null
    mean_depth_cm: number | null
    volume_cm3: number | null
    volume_liters: number | null
    volume_m3: number | null
    xy_unit: 'px' | 'cm'
    z_unit: 'rel' | 'cm'
  }
  measurement_confidence: number
  uncertainty: {
    calibration_uncertainty_pct: number | null
    road_plane_fit_rms: number
    note: string
  }
  mesh: {
    x_coords: number[]
    y_coords: number[]
    z_grid: number[][]
    mask_grid: boolean[][]
    point_cloud: Array<{ x: number; y: number; z: number; in_mask: number }>
  }
  cross_sections: {
    longitudinal_x: Array<{ pos: number; depth: number }>
    transverse_y: Array<{ pos: number; depth: number }>
  }
}

export interface PotholeSeverityAssessment {
  severity_level: 'critical' | 'high' | 'moderate' | 'low' | 'insufficient_data'
  severity_index: number | null
  measurement_basis: 'calibrated_metric' | 'experimental_relative' | 'bbox_only' | 'insufficient'
  metric_calibrated: boolean
  available_signals: Record<string, number>
  missing_signals: string[]
  recommended_action: string
  rationale: string
}

export interface PotholeReconstructResponse {
  reconstruction_id: string
  severity_id: string
  detection_id: string
  created_at: string
  seg_overlay_url: string
  depth_map_url: string
  side_by_side_url: string
  calibration: CameraCalibration | null
  reconstruction: PotholeReconstructionResult
  severity: PotholeSeverityAssessment
}

export interface PotholeUploadAnalyzeResponse {
  upload_id: string
  image_url: string
  yolo: {
    model_name: string
    conf_threshold: number
    detection_count: number
    detections: Array<{
      class_id: number
      class_name: string
      confidence: number
      bbox: { x_min: number; y_min: number; x_max: number; y_max: number }
    }>
    annotated_image_url: string | null
  }
  selected_detection: {
    class_id: number
    class_name: string
    confidence: number
    bbox: { x_min: number; y_min: number; x_max: number; y_max: number }
  } | null
  reconstruction_id: string | null
  seg_overlay_url: string | null
  depth_map_url: string | null
  side_by_side_url: string | null
  calibration: CameraCalibration | null
  reconstruction: PotholeReconstructionResult | null
  severity: PotholeSeverityAssessment | null
}

export interface PotholeCatalogItem {
  detection_id: string
  source_type: 'field_csv' | 'inspection'
  inspection_id: string | null
  inspection_name: string | null
  frame_id: string
  image_path: string
  class_id: number
  class_name: string
  confidence: number | null
  x_min: number | null
  y_min: number | null
  x_max: number | null
  y_max: number | null
  area_ratio: number | null
  model_version: string
  gps_tagged: boolean
  lat: number | null
  lon: number | null
  segment_id: string | null
  captured_at: string | null
  t_s: number | null
  image_width: number | null
  image_height: number | null
  original_url: string | null
  annotated_url: string | null
}

export interface PotholeSimulationResponse {
  simulation_id: string | null
  measurement_id: string | null
  created_at: string
  detection_id: string | null
  is_simulated: boolean
  status_label: string
  inputs: {
    length_cm: number
    width_cm: number
    effective_length_cm: number
    effective_width_cm: number
    max_depth_cm: number
    surface_shape: SurfaceShape
    profile_type: ProfileType
    grid_resolution: number
  }
  metrics: {
    volume_cm3: number
    volume_liters: number
    volume_m3: number
    surface_area_cm2: number
    mean_depth_cm: number
    max_depth_cm: number
  }
  mesh: {
    x_coords_cm: number[]
    y_coords_cm: number[]
    depth_grid_cm: number[][]
  }
  cross_sections: {
    longitudinal_x: Array<{ pos_cm: number; depth_cm: number }>
    transverse_y: Array<{ pos_cm: number; depth_cm: number }>
  }
  methodology: string
  limitations: string
  maintenance: MaintenanceRecommendation
  reconstructions?: Array<Record<string, unknown>>
  severity_assessments?: Array<Record<string, unknown>>
  calibrations?: CameraCalibration[]
}

export interface CameraCalibration {
  calibration_id: string
  name: string
  method: 'checkerboard' | 'reference_marker' | 'manual'
  image_width: number | null
  image_height: number | null
  fx: number | null
  fy: number | null
  cx: number | null
  cy: number | null
  intrinsic_matrix: number[][] | null
  distortion_coeffs: number[] | null
  reprojection_error_px: number | null
  cm_per_px: number | null
  depth_scale_cm: number | null
  reference_width_cm: number | null
  reference_pixel_width: number | null
  checkerboard_cols: number | null
  checkerboard_rows: number | null
  square_size_cm: number | null
  metric_scale_validated: boolean
  uncertainty_pct: number | null
  notes: string | null
  created_at: string
}

export interface PotholeReconstructionResult {
  status: string
  reconstruction_status: string
  is_experimental: boolean
  planar_calibrated: boolean
  metric_calibrated: boolean
  physical_dimensions_available: boolean
  depth_model: {
    model_id: string
    model_name: string
    backend: string
    metric_scale: boolean
    raw_disparity_min?: number
    raw_disparity_max?: number
  }
  segmentation: {
    method: string
    area_px: number
    bbox_area_px: number
    fill_ratio: number
    compactness: number
    segmentation_quality: number
  }
  roi_bounds: { x1: number; y1: number; x2: number; y2: number }
  geometry: {
    surface_area_px: number
    span_x_px: number
    span_y_px: number
    max_rel_depth: number
    mean_rel_depth: number
    surface_irregularity: number
    road_plane_fit_rms: number
    length_cm: number | null
    width_cm: number | null
    surface_area_cm2: number | null
    max_depth_cm: number | null
    mean_depth_cm: number | null
    volume_cm3: number | null
    volume_liters: number | null
    volume_m3: number | null
    xy_unit: 'px' | 'cm'
    z_unit: 'rel' | 'cm'
  }
  measurement_confidence: number
  uncertainty: {
    calibration_uncertainty_pct: number | null
    road_plane_fit_rms: number
    note: string
  }
  mesh: {
    x_coords: number[]
    y_coords: number[]
    z_grid: number[][]
    mask_grid: boolean[][]
    point_cloud: Array<{ x: number; y: number; z: number; in_mask: number }>
  }
  cross_sections: {
    longitudinal_x: Array<{ pos: number; depth: number }>
    transverse_y: Array<{ pos: number; depth: number }>
  }
}

export interface PotholeSeverityAssessment {
  severity_level: 'critical' | 'high' | 'moderate' | 'low' | 'insufficient_data'
  severity_index: number | null
  measurement_basis: 'calibrated_metric' | 'experimental_relative' | 'bbox_only' | 'insufficient'
  metric_calibrated: boolean
  available_signals: Record<string, number>
  missing_signals: string[]
  recommended_action: string
  rationale: string
}

export interface PotholeReconstructResponse {
  reconstruction_id: string
  severity_id: string
  detection_id: string
  created_at: string
  seg_overlay_url: string
  depth_map_url: string
  side_by_side_url: string
  calibration: CameraCalibration | null
  reconstruction: PotholeReconstructionResult
  severity: PotholeSeverityAssessment
}

export interface PotholeUploadAnalyzeResponse {
  upload_id: string
  image_url: string
  yolo: {
    model_name: string
    conf_threshold: number
    detection_count: number
    detections: Array<{
      class_id: number
      class_name: string
      confidence: number
      bbox: { x_min: number; y_min: number; x_max: number; y_max: number }
    }>
    annotated_image_url: string | null
  }
  selected_detection: {
    class_id: number
    class_name: string
    confidence: number
    bbox: { x_min: number; y_min: number; x_max: number; y_max: number }
  } | null
  reconstruction_id: string | null
  seg_overlay_url: string | null
  depth_map_url: string | null
  side_by_side_url: string | null
  calibration: CameraCalibration | null
  reconstruction: PotholeReconstructionResult | null
  severity: PotholeSeverityAssessment | null
}

export interface PotholeDepthResult {
  depth_id: string
  detection_id: string
  created_at: string
  status: 'completed' | 'model_unavailable' | 'failed' | string
  is_experimental: boolean
  metric_scale_calibrated: boolean
  status_label: string
  model_id: string
  model_name: string
  physical_depth_cm?: null
  physical_volume_cm3?: null
  physical_volume_liters?: null
  rel_depth_min: number | null
  rel_depth_max: number | null
  rel_depth_mean: number | null
  bbox_rel_depression: number | null
  depth_map_url: string | null
  limitations: string
}

export interface PotholeDetailResponse {
  detection: PotholeCatalogItem
  segment: {
    segment_id: string
    corridor_id: string
    osm_way_id: number | null
    road_name: string | null
    road_type: string | null
    length_m: number
    score: number | null
    band: string | null
    n_defects: number | null
    defect_density: number | null
  } | null
  nearby_defects_count: number
  measurement_status: {
    physical_dimensions_available: boolean
    sensor_type: string
    confidence_and_limitations: string
  }
  simulations: Array<{
    simulation_id: string
    length_cm: number
    width_cm: number
    max_depth_cm: number
    surface_shape: SurfaceShape
    profile_type: ProfileType
    volume_cm3: number
    volume_liters: number
    volume_m3: number
    surface_area_cm2: number
    mean_depth_cm: number
    status_label: string
    created_at: string
  }>
  measurements: Array<Record<string, unknown>>
  depth_estimation_results: PotholeDepthResult[]
  capabilities: {
    has_torch: boolean
    has_transformers: boolean
    has_timm: boolean
    metric_calibration_available: boolean
    models: Array<{
      id: string
      name: string
      backend: string
      package_installed: boolean
      weights_cached: boolean
      ready_offline: boolean
      metric_scale: boolean
    }>
    limitations: string
  }
  maintenance: MaintenanceRecommendation
  reconstructions?: Array<Record<string, unknown>>
  severity_assessments?: Array<Record<string, unknown>>
  calibrations?: CameraCalibration[]
}

export interface CameraCalibration {
  calibration_id: string
  name: string
  method: 'checkerboard' | 'reference_marker' | 'manual'
  image_width: number | null
  image_height: number | null
  fx: number | null
  fy: number | null
  cx: number | null
  cy: number | null
  intrinsic_matrix: number[][] | null
  distortion_coeffs: number[] | null
  reprojection_error_px: number | null
  cm_per_px: number | null
  depth_scale_cm: number | null
  reference_width_cm: number | null
  reference_pixel_width: number | null
  checkerboard_cols: number | null
  checkerboard_rows: number | null
  square_size_cm: number | null
  metric_scale_validated: boolean
  uncertainty_pct: number | null
  notes: string | null
  created_at: string
}

export interface PotholeReconstructionResult {
  status: string
  reconstruction_status: string
  is_experimental: boolean
  planar_calibrated: boolean
  metric_calibrated: boolean
  physical_dimensions_available: boolean
  depth_model: {
    model_id: string
    model_name: string
    backend: string
    metric_scale: boolean
    raw_disparity_min?: number
    raw_disparity_max?: number
  }
  segmentation: {
    method: string
    area_px: number
    bbox_area_px: number
    fill_ratio: number
    compactness: number
    segmentation_quality: number
  }
  roi_bounds: { x1: number; y1: number; x2: number; y2: number }
  geometry: {
    surface_area_px: number
    span_x_px: number
    span_y_px: number
    max_rel_depth: number
    mean_rel_depth: number
    surface_irregularity: number
    road_plane_fit_rms: number
    length_cm: number | null
    width_cm: number | null
    surface_area_cm2: number | null
    max_depth_cm: number | null
    mean_depth_cm: number | null
    volume_cm3: number | null
    volume_liters: number | null
    volume_m3: number | null
    xy_unit: 'px' | 'cm'
    z_unit: 'rel' | 'cm'
  }
  measurement_confidence: number
  uncertainty: {
    calibration_uncertainty_pct: number | null
    road_plane_fit_rms: number
    note: string
  }
  mesh: {
    x_coords: number[]
    y_coords: number[]
    z_grid: number[][]
    mask_grid: boolean[][]
    point_cloud: Array<{ x: number; y: number; z: number; in_mask: number }>
  }
  cross_sections: {
    longitudinal_x: Array<{ pos: number; depth: number }>
    transverse_y: Array<{ pos: number; depth: number }>
  }
}

export interface PotholeSeverityAssessment {
  severity_level: 'critical' | 'high' | 'moderate' | 'low' | 'insufficient_data'
  severity_index: number | null
  measurement_basis: 'calibrated_metric' | 'experimental_relative' | 'bbox_only' | 'insufficient'
  metric_calibrated: boolean
  available_signals: Record<string, number>
  missing_signals: string[]
  recommended_action: string
  rationale: string
}

export interface PotholeReconstructResponse {
  reconstruction_id: string
  severity_id: string
  detection_id: string
  created_at: string
  seg_overlay_url: string
  depth_map_url: string
  side_by_side_url: string
  calibration: CameraCalibration | null
  reconstruction: PotholeReconstructionResult
  severity: PotholeSeverityAssessment
}

export interface PotholeUploadAnalyzeResponse {
  upload_id: string
  image_url: string
  yolo: {
    model_name: string
    conf_threshold: number
    detection_count: number
    detections: Array<{
      class_id: number
      class_name: string
      confidence: number
      bbox: { x_min: number; y_min: number; x_max: number; y_max: number }
    }>
    annotated_image_url: string | null
  }
  selected_detection: {
    class_id: number
    class_name: string
    confidence: number
    bbox: { x_min: number; y_min: number; x_max: number; y_max: number }
  } | null
  reconstruction_id: string | null
  seg_overlay_url: string | null
  depth_map_url: string | null
  side_by_side_url: string | null
  calibration: CameraCalibration | null
  reconstruction: PotholeReconstructionResult | null
  severity: PotholeSeverityAssessment | null
}
