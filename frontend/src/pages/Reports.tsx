import { useState } from 'react'
import { Download, FileSpreadsheet, Globe, Printer, Upload, AlertCircle } from 'lucide-react'
import { detectImage } from '../services/api'
import type { FieldDetection, FieldRouteResponse, FieldSummary } from '../types'
import { downloadBlob } from '../lib/utils'

interface ReportsProps {
  summary: FieldSummary | null
  route: FieldRouteResponse | null
  detections: FieldDetection[]
}

export default function Reports({ summary, route, detections }: ReportsProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [detectLoading, setDetectLoading] = useState(false)
  const [detectResult, setDetectResult] = useState<Record<string, unknown> | null>(null)
  const [detectError, setDetectError] = useState<string | null>(null)

  const handleExportDetectionsCsv = () => {
    const header = [
      'detection_id',
      'class_name',
      'conf',
      'segment_id',
      'lat',
      'lon',
      'speed_kmh',
      'clip_file',
      't_s',
      'utc_time',
      'path',
    ]
    const rows = detections.map((d) => [
      d.detection_id,
      d.class_name,
      d.conf ?? '',
      d.segment_id ?? '',
      d.lat ?? '',
      d.lon ?? '',
      d.speed_kmh ?? '',
      d.clip_file,
      d.t_s ?? '',
      d.utc_time,
      d.path,
    ])
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n')
    downloadBlob('urbanroadai_detections_real.csv', csv, 'text/csv')
  }

  const handleExportSegmentsCsv = () => {
    const header = [
      'segment_id',
      'corridor_id',
      'start_km',
      'end_km',
      'length_m',
      'score',
      'band',
      'n_defects',
      'defect_density',
    ]
    const rows = (summary?.segments ?? []).map((s) => [
      s.segment_id,
      s.corridor_id,
      s.start_km,
      s.end_km,
      s.length_m,
      s.score ?? '',
      s.band ?? '',
      s.n_defects,
      s.defect_density,
    ])
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n')
    downloadBlob('urbanroadai_segment_conditions.csv', csv, 'text/csv')
  }

  const handleExportFullGeoJson = () => {
    const fc = {
      type: 'FeatureCollection',
      features: [
        ...(route ? [route.geojson] : []),
        ...(summary?.segments ?? []).map((s) => ({
          type: 'Feature',
          properties: {
            kind: 'road_segment',
            segment_id: s.segment_id,
            score: s.score,
            band: s.band,
            n_defects: s.n_defects,
          },
          geometry: { type: 'LineString', coordinates: s.coordinates },
        })),
        ...detections
          .filter((d) => d.lat != null && d.lon != null)
          .map((d) => ({
            type: 'Feature',
            properties: {
              kind: 'detection',
              detection_id: d.detection_id,
              class_name: d.class_name,
              conf: d.conf,
              segment_id: d.segment_id,
            },
            geometry: { type: 'Point', coordinates: [d.lon, d.lat] },
          })),
      ],
    }
    downloadBlob('urbanroadai_full_corridor.geojson', JSON.stringify(fc, null, 2), 'application/geo+json')
  }

  const handleRunDetect = async () => {
    if (!selectedFile) return
    setDetectLoading(true)
    setDetectError(null)
    setDetectResult(null)
    try {
      const res = await detectImage(selectedFile)
      setDetectResult(res)
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } }; message?: string })?.response?.data
          ?.detail ||
        (err instanceof Error ? err.message : 'Inference request failed')
      setDetectError(msg)
    } finally {
      setDetectLoading(false)
    }
  }

  return (
    <div className="flex flex-col w-full bg-[#F5F7FA]">
      <div className="bg-white px-6 py-5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="font-mono text-[11px] font-bold text-[#2563EB] uppercase tracking-wider">
            Export &amp; Inference Tools
          </span>
          <h1 className="text-xl font-bold text-[#172B4D] m-0 mt-0.5">
            Survey Reports &amp; Data Exports
          </h1>
          <p className="text-xs text-[#64748B] m-0 mt-0.5">
            Download verified CSV/GeoJSON datasets or test live single-image YOLO detection via{' '}
            <code className="font-mono">POST /detect</code>.
          </p>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-3.5 py-2 bg-[#2563EB] text-white hover:bg-[#1D4ED8] rounded-md text-xs font-semibold no-print"
        >
          <Printer className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Print / Save PDF</span>
        </button>
      </div>

      <div className="p-6 flex flex-col gap-6">
        {/* Export Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white p-5 rounded-lg border border-[#E2E8F0] flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <FileSpreadsheet className="w-5 h-5 text-[#2563EB]" aria-hidden="true" />
                <span className="font-mono text-[11px] text-[#64748B]">
                  {detections.length} rows
                </span>
              </div>
              <h2 className="text-sm font-bold text-[#172B4D] m-0">Field Detections CSV</h2>
              <p className="text-xs text-[#64748B] mt-1 m-0">
                All georeferenced detections with class, uncalibrated confidence, clip, and segment
                ID.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportDetectionsCsv}
              disabled={!detections.length}
              className="w-full py-2 px-3 rounded bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] text-xs font-semibold text-[#172B4D] flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
              <span>Download Detections CSV</span>
            </button>
          </div>

          <div className="bg-white p-5 rounded-lg border border-[#E2E8F0] flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <FileSpreadsheet className="w-5 h-5 text-[#16A34A]" aria-hidden="true" />
                <span className="font-mono text-[11px] text-[#64748B]">
                  {summary?.counts.segments ?? 0} rows
                </span>
              </div>
              <h2 className="text-sm font-bold text-[#172B4D] m-0">Segment Condition CSV</h2>
              <p className="text-xs text-[#64748B] mt-1 m-0">
                100m road segments with condition score, condition band, defect counts, and density.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportSegmentsCsv}
              disabled={!summary}
              className="w-full py-2 px-3 rounded bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] text-xs font-semibold text-[#172B4D] flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 text-[#16A34A]" aria-hidden="true" />
              <span>Download Segments CSV</span>
            </button>
          </div>

          <div className="bg-white p-5 rounded-lg border border-[#E2E8F0] flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <Globe className="w-5 h-5 text-[#0891B2]" aria-hidden="true" />
                <span className="font-mono text-[11px] text-[#64748B]">EPSG:4326</span>
              </div>
              <h2 className="text-sm font-bold text-[#172B4D] m-0">Complete Corridor GeoJSON</h2>
              <p className="text-xs text-[#64748B] mt-1 m-0">
                Combined GeoJSON FeatureCollection containing GPX track, 84 segments, and 348
                detections for QGIS.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportFullGeoJson}
              disabled={!summary}
              className="w-full py-2 px-3 rounded bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-semibold text-white flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download GeoJSON</span>
            </button>
          </div>
        </div>

        {/* Live Single Image Inference Tester (/detect) */}
        <section className="bg-white p-6 rounded-lg border border-[#E2E8F0] flex flex-col gap-4">
          <div>
            <h2 className="text-base font-bold text-[#172B4D] m-0">
              Live Road Defect Inference (<code className="font-mono text-sm">POST /detect</code>)
            </h2>
            <p className="text-xs text-[#64748B] mt-1 m-0">
              Upload a JPEG/PNG road image to run YOLOv8s inference via the FastAPI backend.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#F1F5F9] cursor-pointer text-xs font-medium text-[#172B4D]">
              <Upload className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
              <span>{selectedFile ? selectedFile.name : 'Choose road image (JPEG/PNG)'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png"
                className="sr-only"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              />
            </label>

            <button
              type="button"
              disabled={!selectedFile || detectLoading}
              onClick={handleRunDetect}
              className="px-4 py-2 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
            >
              {detectLoading ? 'Running YOLO Inference...' : 'Run Detection'}
            </button>
          </div>

          {detectError && (
            <div className="p-3.5 rounded-md bg-amber-50 border border-amber-200 text-xs text-[#92400E] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{detectError}</span>
            </div>
          )}

          {detectResult && (
            <pre className="p-4 rounded-md bg-[#0F172A] text-slate-100 font-mono text-xs overflow-x-auto m-0">
              {JSON.stringify(detectResult, null, 2)}
            </pre>
          )}
        </section>
      </div>
    </div>
  )
}
