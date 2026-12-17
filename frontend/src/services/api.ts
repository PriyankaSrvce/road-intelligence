import axios from 'axios'
import type {
  CorridorOption,
  FieldDetectionsResponse,
  FieldEvalResponse,
  FieldRouteResponse,
  FieldSummary,
  FieldSurveysResponse,
  GisScopeResponse,
  HealthResponse,
  InspectionPreviewResponse,
  InspectionRecord,
  InspectionResultsResponse,
  PotholeCatalogItem,
  PotholeDepthResult,
  PotholeDetailResponse,
  PotholeSimulationResponse,
  ProfileType,
  SegmentDetailResponse,
  SurfaceShape,
} from '../types'

export const api = axios.create({
  baseURL: '/api',
  timeout: 15000,
})

export async function getHealth(): Promise<HealthResponse> {
  const { data } = await api.get<HealthResponse>('/health')
  return data
}

export async function getStats(): Promise<Record<string, unknown>> {
  const { data } = await api.get('/stats')
  return data
}

export async function getSegments() {
  const { data } = await api.get('/segments')
  return data
}

export async function getSegment(id: string) {
  const { data } = await api.get(`/segments/${encodeURIComponent(id)}`)
  return data
}

export async function getSegmentHistory(id: string) {
  const { data } = await api.get(`/segments/${encodeURIComponent(id)}/history`)
  return data
}

export async function getRisk(top = 20) {
  const { data } = await api.get('/risk', { params: { top } })
  return data
}

export async function getFieldSummary(): Promise<FieldSummary> {
  const { data } = await api.get<FieldSummary>('/field/summary')
  return data
}

export async function getFieldDetections(params?: {
  limit?: number
  offset?: number
  class_name?: string
  min_conf?: number
  clip_file?: string
  search?: string
}): Promise<FieldDetectionsResponse> {
  const { data } = await api.get<FieldDetectionsResponse>('/field/detections', {
    params,
  })
  return data
}

export async function getFieldSurveys(): Promise<FieldSurveysResponse> {
  const { data } = await api.get<FieldSurveysResponse>('/field/surveys')
  return data
}

export async function getFieldRoute(): Promise<FieldRouteResponse> {
  const { data } = await api.get<FieldRouteResponse>('/field/route')
  return data
}

export async function getFieldEval(): Promise<FieldEvalResponse> {
  const { data } = await api.get<FieldEvalResponse>('/field/eval')
  return data
}

export async function detectImage(file: File) {
  const formData = new FormData()
  formData.append('image', file)
  const { data } = await api.post('/detect', formData)
  return data
}

export async function getInspectionCorridors(): Promise<{ items: CorridorOption[] }> {
  const { data } = await api.get<{ items: CorridorOption[] }>('/inspections/corridors')
  return data
}

export async function createAreaCorridor(payload: {
  name: string
  corridor_id?: string
  notes?: string
}): Promise<CorridorOption> {
  const { data } = await api.post<CorridorOption>('/inspections/corridors', payload)
  return data
}

export async function listInspections(
  corridorId?: string
): Promise<{ items: InspectionRecord[] }> {
  const { data } = await api.get<{ items: InspectionRecord[] }>('/inspections', {
    params: corridorId && corridorId !== 'ALL' ? { corridor_id: corridorId } : undefined,
  })
  return data
}

export async function getInspectionPreview(
  inspectionId: string
): Promise<InspectionPreviewResponse> {
  const { data } = await api.get<InspectionPreviewResponse>(
    `/inspections/${encodeURIComponent(inspectionId)}/preview`
  )
  return data
}

export async function updateInspectionPairings(
  inspectionId: string,
  pairings: Array<{
    file_id: string
    paired_gps_file_id: string | null
    gps_offset_s: number
    video_start_utc?: string | null
  }>
): Promise<InspectionPreviewResponse> {
  const { data } = await api.put<InspectionPreviewResponse>(
    `/inspections/${encodeURIComponent(inspectionId)}/pairings`,
    { pairings }
  )
  return data
}

export async function deleteInspectionFile(inspectionId: string, fileId: string) {
  const { data } = await api.delete(
    `/inspections/${encodeURIComponent(inspectionId)}/files/${encodeURIComponent(fileId)}`
  )
  return data
}

export async function getFieldGisScope(params: {
  corridor_id?: string
  inspection_id?: string
}): Promise<GisScopeResponse> {
  const { data } = await api.get<GisScopeResponse>('/field/gis-scope', { params })
  return data
}

export async function createInspection(payload: {
  name: string
  corridor_id?: string | null
  inspection_date: string
  manual_lat?: number | null
  manual_lon?: number | null
  gps_note?: string | null
}): Promise<InspectionRecord> {
  const { data } = await api.post<InspectionRecord>('/inspections', payload)
  return data
}

export async function uploadInspectionFiles(
  inspectionId: string,
  files: File[],
  gpxFile?: File | null,
  onUploadProgress?: (pct: number) => void
) {
  const formData = new FormData()
  for (const f of files) {
    formData.append('files', f)
  }
  if (gpxFile) {
    formData.append('gpx_file', gpxFile)
  }
  const { data } = await api.post(`/inspections/${encodeURIComponent(inspectionId)}/files`, formData, {
    timeout: 0,
    onUploadProgress: (evt) => {
      if (onUploadProgress && evt.total) {
        onUploadProgress(Math.round((evt.loaded / evt.total) * 100))
      }
    },
  })
  return data
}

export async function startInspection(inspectionId: string): Promise<{
  inspection_id: string
  status: string
}> {
  const { data } = await api.post(`/inspections/${encodeURIComponent(inspectionId)}/start`)
  return data
}

export async function getInspectionStatus(inspectionId: string): Promise<InspectionRecord> {
  const { data } = await api.get<InspectionRecord>(
    `/inspections/${encodeURIComponent(inspectionId)}/status`
  )
  return data
}

export async function getInspectionResults(
  inspectionId: string
): Promise<InspectionResultsResponse> {
  const { data } = await api.get<InspectionResultsResponse>(
    `/inspections/${encodeURIComponent(inspectionId)}/results`
  )
  return data
}

export async function getFieldSegmentDetail(
  segmentId: string
): Promise<SegmentDetailResponse> {
  const { data } = await api.get<SegmentDetailResponse>(
    `/field/segments/${encodeURIComponent(segmentId)}`
  )
  return data
}

export async function getPotholeCatalog(params?: {
  class_name?: string
  corridor_id?: string
  inspection_id?: string
  search?: string
  limit?: number
}): Promise<{ total: number; items: PotholeCatalogItem[] }> {
  const { data } = await api.get<{ total: number; items: PotholeCatalogItem[] }>(
    '/potholes/catalog',
    { params }
  )
  return data
}

export async function getPotholeDetail(
  detectionId: string
): Promise<PotholeDetailResponse> {
  const { data } = await api.get<PotholeDetailResponse>(
    `/potholes/${encodeURIComponent(detectionId)}`
  )
  return data
}

export async function simulatePothole(payload: {
  detection_id?: string | null
  source_type?: 'field_csv' | 'inspection' | 'manual'
  length_cm: number
  width_cm: number
  max_depth_cm: number
  surface_shape: SurfaceShape
  profile_type: ProfileType
  grid_resolution?: number
  save?: boolean
}): Promise<PotholeSimulationResponse> {
  const { data } = await api.post<PotholeSimulationResponse>('/potholes/simulate', payload)
  return data
}

export async function estimatePotholeDepth(
  detectionId: string,
  preferredModel: 'depth_anything_v2_small' | 'midas_small' = 'depth_anything_v2_small'
): Promise<PotholeDepthResult> {
  const { data } = await api.post<PotholeDepthResult>(
    `/potholes/${encodeURIComponent(detectionId)}/estimate-depth`,
    { preferred_model: preferredModel }
  )
  return data
}

export async function getCalibrations(): Promise<{ items: import('../types').CameraCalibration[] }> {
  const { data } = await api.get<{ items: import('../types').CameraCalibration[] }>(
    '/potholes/calibrations'
  )
  return data
}

export async function calibrateCheckerboard(payload: {
  name: string
  cols: number
  rows: number
  squareSizeCm: number
  files: File[]
}): Promise<import('../types').CameraCalibration> {
  const formData = new FormData()
  formData.append('name', payload.name)
  formData.append('cols', String(payload.cols))
  formData.append('rows', String(payload.rows))
  formData.append('square_size_cm', String(payload.squareSizeCm))
  payload.files.forEach((f) => formData.append('files', f))
  const { data } = await api.post<import('../types').CameraCalibration>(
    '/potholes/calibrations/checkerboard',
    formData,
    { timeout: 60000 }
  )
  return data
}

export async function calibrateReferenceMarker(payload: {
  name: string
  ref_width_cm: number
  ref_pixel_width: number
  ref_height_cm?: number | null
  ref_pixel_height?: number | null
  depth_scale_cm?: number | null
  image_width?: number | null
  image_height?: number | null
}): Promise<import('../types').CameraCalibration> {
  const { data } = await api.post<import('../types').CameraCalibration>(
    '/potholes/calibrations/reference-marker',
    payload
  )
  return data
}

export async function calibrateManual(payload: {
  name: string
  fx: number
  fy: number
  cx: number
  cy: number
  distortion_coeffs?: number[] | null
  cm_per_px?: number | null
  depth_scale_cm?: number | null
  image_width?: number | null
  image_height?: number | null
}): Promise<import('../types').CameraCalibration> {
  const { data } = await api.post<import('../types').CameraCalibration>(
    '/potholes/calibrations/manual',
    payload
  )
  return data
}

export async function deleteCalibration(calibrationId: string): Promise<{ deleted: string }> {
  const { data } = await api.delete<{ deleted: string }>(
    `/potholes/calibrations/${encodeURIComponent(calibrationId)}`
  )
  return data
}

export async function reconstructPothole(
  detectionId: string,
  payload: {
    preferred_model?: 'depth_anything_v2_small' | 'midas_small'
    calibration_id?: string | null
    mesh_resolution?: number
  } = {}
): Promise<import('../types').PotholeReconstructResponse> {
  const { data } = await api.post<import('../types').PotholeReconstructResponse>(
    `/potholes/${encodeURIComponent(detectionId)}/reconstruct`,
    {
      preferred_model: payload.preferred_model ?? 'depth_anything_v2_small',
      calibration_id: payload.calibration_id ?? null,
      mesh_resolution: payload.mesh_resolution ?? 44,
    },
    { timeout: 120000 }
  )
  return data
}

export async function uploadAndAnalyzePothole(payload: {
  image: File
  preferredModel?: 'depth_anything_v2_small' | 'midas_small'
  calibrationId?: string | null
  meshResolution?: number
}): Promise<import('../types').PotholeUploadAnalyzeResponse> {
  const formData = new FormData()
  formData.append('image', payload.image)
  formData.append('preferred_model', payload.preferredModel ?? 'depth_anything_v2_small')
  if (payload.calibrationId) {
    formData.append('calibration_id', payload.calibrationId)
  }
  formData.append('mesh_resolution', String(payload.meshResolution ?? 44))
  const { data } = await api.post<import('../types').PotholeUploadAnalyzeResponse>(
    '/potholes/upload-analyze',
    formData,
    { timeout: 120000 }
  )
  return data
}
