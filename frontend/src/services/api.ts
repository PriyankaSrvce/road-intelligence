import axios from 'axios'
import type {
  CorridorOption,
  FieldDetectionsResponse,
  FieldEvalResponse,
  FieldRouteResponse,
  FieldSummary,
  FieldSurveysResponse,
  HealthResponse,
  InspectionRecord,
  InspectionResultsResponse,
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

export async function listInspections(): Promise<{ items: InspectionRecord[] }> {
  const { data } = await api.get<{ items: InspectionRecord[] }>('/inspections')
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

export async function deleteInspectionFile(inspectionId: string, fileId: string) {
  const { data } = await api.delete(
    `/inspections/${encodeURIComponent(inspectionId)}/files/${encodeURIComponent(fileId)}`
  )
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
