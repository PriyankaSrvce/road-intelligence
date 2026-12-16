import { useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Box,
  CheckCircle2,
  Compass,
  Contrast,
  Download,
  ExternalLink,
  Flag,
  Grid,
  Maximize2,
  Search,
  SplitSquareHorizontal,
  Square,
  Table as TableIcon,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import type { FieldDetection, FieldRouteResponse, FieldSummary, TriageDecision } from '../types'
import {
  classColor,
  cx,
  downloadBlob,
  formatClassLabel,
  formatClassShort,
  formatUtcToIst,
} from '../lib/utils'

interface DetectionsProps {
  detections: FieldDetection[]
  summary: FieldSummary | null
  route: FieldRouteResponse | null
  selectedDetectionId: string | null
  onSelectDetectionId: (id: string) => void
  onOpenInMap: (id: string) => void
  onOpenInPotholeIntelligence?: (id: string) => void
  triageMap: Record<string, TriageDecision>
  onSetTriage: (id: string, decision: TriageDecision) => void
  inspectionScope?: {
    inspectionId: string
    name: string
    onClear: () => void
  } | null
}

type ViewMode = 'split' | 'grid' | 'table'

export default function Detections({
  detections,
  summary,
  route,
  selectedDetectionId,
  onSelectDetectionId,
  onOpenInMap,
  onOpenInPotholeIntelligence,
  triageMap,
  onSetTriage,
  inspectionScope,
}: DetectionsProps) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [search, setSearch] = useState('')
  const [classFilter, setClassFilter] = useState<string>('all')
  const [minConf, setMinConf] = useState<number>(14)
  const [viewMode, setViewMode] = useState<ViewMode>('split')
  const [showBoxes, setShowBoxes] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [highContrast, setHighContrast] = useState(false)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return detections.filter((d) => {
      if (classFilter !== 'all' && d.class_name !== classFilter) return false
      if ((d.conf ?? 0) * 100 < minConf) return false
      if (
        q &&
        !d.detection_id.toLowerCase().includes(q) &&
        !d.class_name.toLowerCase().includes(q) &&
        !(d.segment_id ?? '').toLowerCase().includes(q) &&
        !d.clip_file.toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
  }, [detections, classFilter, minConf, search])

  const activeDetection = useMemo(() => {
    if (!filtered.length) return null
    return filtered.find((d) => d.detection_id === selectedDetectionId) ?? filtered[0]
  }, [filtered, selectedDetectionId])

  const activeIndex = useMemo(() => {
    if (!activeDetection) return 0
    const idx = filtered.findIndex((d) => d.detection_id === activeDetection.detection_id)
    return idx >= 0 ? idx : 0
  }, [filtered, activeDetection])

  // All detections on the exact same frame image so user sees multi-box context
  const sameFrameDetections = useMemo(() => {
    if (!activeDetection) return []
    return detections.filter((d) => d.path === activeDetection.path)
  }, [detections, activeDetection])

  // 5-card window around activeDetection for the Adjacent Detection Queue
  const queueWindow = useMemo(() => {
    if (!filtered.length) return []
    const start = Math.max(0, Math.min(activeIndex - 2, filtered.length - 5))
    return filtered.slice(start, start + 5)
  }, [filtered, activeIndex])

  const reviewedCount = Object.keys(triageMap).length

  const miniMapData = useMemo(() => {
    const coords = route?.geojson.geometry.coordinates ?? []
    if (coords.length < 2) return null
    const lons = coords.map((c) => c[0])
    const lats = coords.map((c) => c[1])
    const minLon = Math.min(...lons)
    const maxLon = Math.max(...lons)
    const minLat = Math.min(...lats)
    const maxLat = Math.max(...lats)
    const spanLon = Math.max(maxLon - minLon, 0.001)
    const spanLat = Math.max(maxLat - minLat, 0.001)
    const toXY = (lon: number, lat: number): [number, number] => [
      12 + ((lon - minLon) / spanLon) * 276,
      12 + ((maxLat - lat) / spanLat) * 72,
    ]
    const path = coords
      .filter((_, i) => i % 6 === 0 || i === coords.length - 1)
      .map(([lon, lat], i) => {
        const [x, y] = toXY(lon, lat)
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`
      })
      .join(' ')
    const pin =
      activeDetection?.lon != null && activeDetection?.lat != null
        ? toXY(activeDetection.lon, activeDetection.lat)
        : null
    return { path, pin }
  }, [route, activeDetection])

  const handleExportSingle = (d: FieldDetection) => {
    downloadBlob(
      `${d.detection_id}.geojson`,
      JSON.stringify(
        {
          type: 'Feature',
          properties: d,
          geometry:
            d.lon != null && d.lat != null
              ? { type: 'Point', coordinates: [d.lon, d.lat] }
              : null,
        },
        null,
        2
      ),
      'application/geo+json'
    )
  }

  return (
    <div className="flex flex-col w-full min-h-[calc(100dvh-4rem)] bg-[#F5F7FA]">
      {/* Sub-Header & KPI Strip */}
      {inspectionScope && (
        <div className="bg-blue-50 border-b border-blue-200 px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[#172B4D]">
            Showing uploaded inspection:{' '}
            <strong className="font-semibold">{inspectionScope.name}</strong>{' '}
            <span className="font-mono text-[#2563EB]">({inspectionScope.inspectionId})</span>
          </span>
          <button
            type="button"
            onClick={inspectionScope.onClear}
            className="px-2.5 py-1 rounded bg-white border border-blue-200 text-[#2563EB] font-semibold hover:bg-blue-100/50"
          >
            Show Full Corridor Survey
          </button>
        </div>
      )}
      <div className="bg-white border-b border-[#E2E8F0] px-5 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-base font-bold text-[#172B4D] tracking-tight m-0">
              Detection Explorer
            </h1>
            <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#2563EB] font-mono text-[11px] font-semibold border border-blue-200">
              {summary?.corridor.corridor_id ?? 'RT_20261015_AM'}
            </span>
          </div>
          <p className="text-xs text-[#64748B] mt-0.5 m-0">
            Visual inspection, bounding-box verification, and spatial telemetry for real survey
            detections
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-1.5 rounded-md">
            <span className="text-[10px] uppercase font-bold text-[#64748B] tracking-wider block">
              Corridor Index
            </span>
            <span className="font-mono text-xs font-semibold text-[#172B4D]">
              {summary?.counts.detections ?? detections.length} Detections /{' '}
              {summary?.corridor.distance_km.toFixed(2) ?? '8.33'} km
            </span>
          </div>
          <div className="bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-1.5 rounded-md">
            <span className="text-[10px] uppercase font-bold text-[#64748B] tracking-wider block">
              Survey Scope
            </span>
            <span className="font-mono text-xs font-semibold text-[#172B4D]">
              {summary?.counts.images ?? 822} Frames • {summary?.counts.segments ?? 84} Segments
            </span>
          </div>
          <div className="bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-1.5 rounded-md">
            <span className="text-[10px] uppercase font-bold text-[#64748B] tracking-wider block">
              Session Triage
            </span>
            <span className="font-mono text-xs font-semibold text-[#16A34A]">
              {reviewedCount} / {detections.length} Reviewed
            </span>
          </div>
        </div>
      </div>

      {/* Filter & View Mode Toolbar */}
      <div className="bg-white border-b border-[#E2E8F0] px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[280px]">
          <div className="relative w-64 max-w-full">
            <Search
              className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search DET-ID, segment, clip..."
              aria-label="Search detections"
              className="w-full bg-[#F8FAFC] border border-[#E2E8F0] rounded-md pl-8 pr-3 py-1.5 text-xs text-[#172B4D] placeholder:text-[#94A3B8] focus:bg-white focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            aria-label="Filter by defect class"
            className="bg-[#F8FAFC] border border-[#E2E8F0] text-[#172B4D] text-xs py-1.5 px-3 rounded-md font-medium focus:border-[#2563EB] focus:outline-none"
          >
            <option value="all">Class: All Anomaly Types ({detections.length})</option>
            <option value="pothole">Pothole (D40)</option>
            <option value="alligator_crack">Alligator / Fatigue Crack (D20)</option>
            <option value="longitudinal_crack">Longitudinal Crack (D00)</option>
            <option value="transverse_crack">Transverse Crack (D10)</option>
          </select>

          <div className="flex items-center gap-2 bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-1.5 rounded-md">
            <label
              htmlFor="det-conf-range"
              className="text-[10px] uppercase font-bold text-[#64748B] tracking-wider"
            >
              Confidence ≥
            </label>
            <input
              id="det-conf-range"
              type="range"
              min={14}
              max={85}
              step={1}
              value={minConf}
              onChange={(e) => setMinConf(Number(e.target.value))}
              className="w-20 accent-[#2563EB] cursor-pointer"
            />
            <span className="font-mono text-xs text-[#2563EB] font-bold">{minConf}%</span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center bg-[#F1F5F9] p-0.5 rounded-md border border-[#E2E8F0]">
            {(
              [
                { key: 'split', label: 'Split Inspect', icon: SplitSquareHorizontal },
                { key: 'grid', label: 'Grid Deck', icon: Grid },
                { key: 'table', label: 'Full Table', icon: TableIcon },
              ] as const
            ).map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => setViewMode(key)}
                className={cx(
                  'flex items-center gap-1 px-2.5 py-1 rounded text-xs transition-colors',
                  viewMode === key
                    ? 'bg-white text-[#2563EB] font-semibold shadow-sm'
                    : 'text-[#64748B] hover:text-[#172B4D] font-medium'
                )}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md px-1 py-0.5">
            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={() => {
                const prev = (activeIndex - 1 + filtered.length) % filtered.length
                onSelectDetectionId(filtered[prev].detection_id)
              }}
              className="p-1 rounded text-[#64748B] hover:text-[#2563EB] hover:bg-white disabled:opacity-40"
              title="Previous Defect"
              aria-label="Previous Defect"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <span className="font-mono text-xs px-2 text-[#172B4D] font-semibold">
              {filtered.length ? `Record ${activeIndex + 1} / ${filtered.length}` : '0 / 0'}
            </span>
            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={() => {
                const next = (activeIndex + 1) % filtered.length
                onSelectDetectionId(filtered[next].detection_id)
              }}
              className="p-1 rounded text-[#64748B] hover:text-[#2563EB] hover:bg-white disabled:opacity-40"
              title="Next Defect"
              aria-label="Next Defect"
            >
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* View Mode: Split Inspect */}
      {viewMode === 'split' && (
        <>
          {activeDetection ? (
            <div className="flex-1 flex flex-col lg:flex-row gap-3 p-3 min-h-0">
              {/* Left Viewport */}
              <div className="flex-1 flex flex-col bg-white rounded-lg border border-[#E2E8F0] overflow-hidden min-w-0">
                <div className="px-3.5 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: classColor(activeDetection.class_name).hex }}
                      aria-hidden="true"
                    />
                    <span className="font-mono text-xs text-[#172B4D] font-bold truncate">
                      {activeDetection.path.split('/').pop()}
                    </span>
                    <span className="font-mono text-[11px] text-[#64748B] hidden sm:inline">
                      {activeDetection.image_width ?? 1280}×{activeDetection.image_height ?? 720}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowBoxes((v) => !v)}
                      className={cx(
                        'flex items-center gap-1.5 px-2.5 py-1 rounded bg-white border border-[#E2E8F0] text-xs font-semibold',
                        showBoxes ? 'text-[#2563EB]' : 'text-[#64748B]'
                      )}
                    >
                      <Square className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{showBoxes ? 'Boxes On' : 'Boxes Off'}</span>
                    </button>
                    <div className="h-4 w-px bg-[#CBD5E1] mx-1" />
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(z + 0.25, 2.5))}
                      className="p-1.5 rounded text-[#434655] hover:bg-white border border-transparent hover:border-[#E2E8F0]"
                      title="Zoom In"
                      aria-label="Zoom In"
                    >
                      <ZoomIn className="w-4 h-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(1)}
                      className="px-1.5 py-1 rounded font-mono text-xs text-[#434655] hover:bg-white"
                      title="Reset Zoom"
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(z - 0.25, 0.75))}
                      className="p-1.5 rounded text-[#434655] hover:bg-white border border-transparent hover:border-[#E2E8F0]"
                      title="Zoom Out"
                      aria-label="Zoom Out"
                    >
                      <ZoomOut className="w-4 h-4" aria-hidden="true" />
                    </button>
                    <div className="h-4 w-px bg-[#CBD5E1] mx-1" />
                    <button
                      type="button"
                      onClick={() => setHighContrast((v) => !v)}
                      className={cx(
                        'p-1.5 rounded border border-transparent hover:border-[#E2E8F0]',
                        highContrast ? 'text-[#2563EB] bg-blue-50' : 'text-[#434655] hover:bg-white'
                      )}
                      title="Toggle High Contrast"
                      aria-label="Toggle High Contrast"
                    >
                      <Contrast className="w-4 h-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => viewportRef.current?.requestFullscreen().catch(() => {})}
                      className="p-1.5 rounded text-[#434655] hover:bg-white border border-transparent hover:border-[#E2E8F0]"
                      title="Fullscreen Frame"
                      aria-label="Fullscreen Frame"
                    >
                      <Maximize2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                    {activeDetection.image_url && (
                      <a
                        href={activeDetection.image_url}
                        download={activeDetection.path.split('/').pop() || 'frame.jpg'}
                        className="p-1.5 rounded text-[#434655] hover:bg-white border border-transparent hover:border-[#E2E8F0]"
                        title="Download Frame"
                        aria-label="Download Frame"
                      >
                        <Download className="w-4 h-4" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>

                {/* Image + Exact Bounding Box Container */}
                <div
                  ref={viewportRef}
                  className="relative flex-1 bg-slate-950 overflow-hidden flex items-center justify-center min-h-[360px]"
                >
                  <div
                    className="relative w-full max-w-4xl max-h-full transition-transform duration-150"
                    style={{
                      aspectRatio: `${activeDetection.image_width ?? 1280} / ${activeDetection.image_height ?? 720}`,
                      transform: `scale(${zoom})`,
                      filter: highContrast ? 'contrast(1.35) brightness(1.06)' : 'none',
                    }}
                  >
                    {activeDetection.image_url && (
                      <img
                        src={activeDetection.image_url}
                        alt={`Road surface inspection frame for ${activeDetection.detection_id}`}
                        className="w-full h-full object-contain block"
                      />
                    )}

                    {/* All boxes on this frame */}
                    {showBoxes &&
                      sameFrameDetections.map((box) => {
                        if (
                          box.x1 == null ||
                          box.y1 == null ||
                          box.x2 == null ||
                          box.y2 == null
                        ) {
                          return null
                        }
                        const imgW = box.image_width ?? 1280
                        const imgH = box.image_height ?? 720
                        const isPrimary = box.detection_id === activeDetection.detection_id
                        const clr = classColor(box.class_name)
                        return (
                          <button
                            key={box.detection_id}
                            type="button"
                            onClick={() => onSelectDetectionId(box.detection_id)}
                            aria-label={`Select ${box.detection_id}`}
                            className="absolute text-left transition-opacity"
                            style={{
                              left: `${(box.x1 / imgW) * 100}%`,
                              top: `${(box.y1 / imgH) * 100}%`,
                              width: `${((box.x2 - box.x1) / imgW) * 100}%`,
                              height: `${((box.y2 - box.y1) / imgH) * 100}%`,
                              border: `${isPrimary ? 2.5 : 1.5}px solid ${clr.hex}`,
                              backgroundColor: isPrimary ? `${clr.hex}24` : `${clr.hex}10`,
                            }}
                          >
                            <span
                              className="absolute -top-6 left-0 px-1.5 py-0.5 rounded font-mono text-[10px] font-bold text-white whitespace-nowrap shadow"
                              style={{ backgroundColor: clr.hex }}
                            >
                              {formatClassShort(box.class_name).toUpperCase()} :{' '}
                              {box.conf != null ? `${(box.conf * 100).toFixed(1)}%` : '—'}
                            </span>
                            {isPrimary && box.area_ratio != null && (
                              <span className="absolute -bottom-5 right-0 bg-slate-900/90 text-white px-1.5 py-0.5 rounded font-mono text-[10px] border border-slate-700 whitespace-nowrap">
                                {(box.area_ratio * 100).toFixed(2)}% frame area
                              </span>
                            )}
                          </button>
                        )
                      })}
                  </div>

                  {/* HUD Telemetry Pill */}
                  <div className="absolute top-3 left-3 bg-slate-950/85 backdrop-blur-md text-white px-3 py-1.5 rounded font-mono text-[11px] flex items-center gap-2.5 border border-white/10 pointer-events-none">
                    <span className="text-cyan-400 font-semibold">CAM-FRONT-01</span>
                    <span className="text-slate-600">|</span>
                    <span>
                      {activeDetection.speed_kmh != null
                        ? `${activeDetection.speed_kmh.toFixed(1)} KM/H`
                        : '— KM/H'}
                    </span>
                    <span className="text-slate-600">|</span>
                    <span>
                      {activeDetection.lat != null && activeDetection.lon != null
                        ? `${activeDetection.lat.toFixed(6)}°N, ${activeDetection.lon.toFixed(6)}°E`
                        : 'No GPS'}
                    </span>
                  </div>

                  <div className="absolute bottom-3 right-3 bg-white/95 px-2.5 py-1.5 rounded border border-[#E2E8F0] shadow-sm flex items-center gap-2 pointer-events-none">
                    <Compass className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
                    <div className="flex flex-col font-mono text-[10px]">
                      <span className="text-[#172B4D] font-bold">
                        {activeDetection.segment_id ?? 'UNMATCHED'}
                      </span>
                      <span className="text-[#64748B]">STD GNSS</span>
                    </div>
                  </div>
                </div>

                {/* Bottom Clip Timeline Strip */}
                <div className="px-3.5 py-2 bg-[#F8FAFC] border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#64748B]">
                  <span>
                    CLIP: <strong className="text-[#172B4D]">{activeDetection.clip_file}</strong>
                  </span>
                  <span>
                    t = <strong className="text-[#2563EB]">{activeDetection.t_s?.toFixed(2) ?? '—'}s</strong>{' '}
                    / {formatUtcToIst(activeDetection.utc_time)}
                  </span>
                </div>
              </div>

              {/* Right Details & Triage Panel */}
              <aside className="w-full lg:w-[400px] xl:w-[430px] bg-white rounded-lg border border-[#E2E8F0] flex flex-col justify-between shrink-0">
                <div className="p-4 flex flex-col gap-4">
                  {/* Header */}
                  <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E2E8F0]">
                    <div className="flex flex-col min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-base font-bold text-[#172B4D]">
                          {activeDetection.detection_id}
                        </span>
                        <span
                          className={cx(
                            'px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase border',
                            classColor(activeDetection.class_name).badgeBg,
                            classColor(activeDetection.class_name).text,
                            classColor(activeDetection.class_name).border
                          )}
                        >
                          {classColor(activeDetection.class_name).priority}
                        </span>
                      </div>
                      <h2 className="text-sm font-semibold text-[#172B4D] mt-1 m-0">
                        {formatClassLabel(activeDetection.class_name)}
                      </h2>
                      <span className="text-xs text-[#64748B]">
                        Segment {activeDetection.segment_id ?? 'Unmatched'} •{' '}
                        {activeDetection.gps_quality} GPS
                      </span>
                    </div>

                    <div className="flex flex-col items-end bg-blue-50 border border-blue-200 px-3 py-1.5 rounded-md shrink-0">
                      <span className="text-[9px] font-bold uppercase tracking-wider text-[#2563EB]">
                        Model Score
                      </span>
                      <span className="font-mono text-sm font-bold text-[#2563EB]">
                        {activeDetection.conf != null
                          ? `${(activeDetection.conf * 100).toFixed(1)}%`
                          : '—'}
                      </span>
                      <span className="text-[9px] text-[#64748B] font-mono">Uncalibrated</span>
                    </div>
                  </div>

                  {/* GNSS & Physical Parameters */}
                  <div className="bg-[#F8FAFC] rounded-lg p-3.5 border border-[#E2E8F0] flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                        GNSS &amp; Telemetry
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#434655] font-mono text-[10px] font-semibold">
                        Standard GNSS (RTK N/A)
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-[#94A3B8]">
                          Coordinates
                        </span>
                        <span className="font-mono text-[#172B4D] font-semibold mt-0.5">
                          {activeDetection.lat?.toFixed(6) ?? '—'}°N
                        </span>
                        <span className="font-mono text-[#64748B] text-[11px]">
                          {activeDetection.lon?.toFixed(6) ?? '—'}°E
                        </span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-[#94A3B8]">
                          BBox (1280×720)
                        </span>
                        <span className="font-mono text-[#172B4D] font-semibold mt-0.5">
                          [{Math.round(activeDetection.x1 ?? 0)}, {Math.round(activeDetection.y1 ?? 0)}]
                        </span>
                        <span className="font-mono text-[#64748B] text-[11px]">
                          → [{Math.round(activeDetection.x2 ?? 0)}, {Math.round(activeDetection.y2 ?? 0)}]
                        </span>
                      </div>
                    </div>

                    <div className="h-px bg-[#E2E8F0]" />

                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-[#94A3B8]">
                          Surface Area
                        </span>
                        <span className="text-[#92400E] font-semibold mt-0.5">Not available</span>
                        <span className="text-[10px] text-[#64748B]">
                          Field measurement required
                        </span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-[10px] uppercase font-bold text-[#94A3B8]">
                          Physical Depth
                        </span>
                        <span className="text-[#92400E] font-semibold mt-0.5">Not available</span>
                        <span className="text-[10px] text-[#64748B]">
                          Monocular camera only
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Spatial Context Mini-Map */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] uppercase font-bold text-[#64748B] tracking-wider">
                        Spatial Context Map
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenInMap(activeDetection.detection_id)}
                        className="text-[11px] text-[#2563EB] hover:underline font-semibold flex items-center gap-1"
                      >
                        <span>View in GIS Map</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="w-full h-24 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] relative overflow-hidden">
                      {miniMapData && (
                        <svg viewBox="0 0 300 96" className="w-full h-full">
                          <path
                            d={miniMapData.path}
                            fill="none"
                            stroke="#0891B2"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                          />
                          {miniMapData.pin && (
                            <g transform={`translate(${miniMapData.pin[0]}, ${miniMapData.pin[1]})`}>
                              <circle r="8" fill="#DC2626" fillOpacity="0.2" />
                              <circle r="4.5" fill="#DC2626" stroke="#fff" strokeWidth="1.5" />
                            </g>
                          )}
                        </svg>
                      )}
                      <span className="absolute bottom-1.5 left-2 bg-white/90 border border-[#E2E8F0] text-[#172B4D] px-1.5 py-0.5 rounded font-mono text-[9px]">
                        {activeDetection.segment_id ?? 'Corridor Track'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Action Triage Footer */}
                <div className="p-4 border-t border-[#E2E8F0] bg-white flex flex-col gap-2">
                  {onOpenInPotholeIntelligence && (
                    <button
                      type="button"
                      onClick={() => onOpenInPotholeIntelligence(activeDetection.detection_id)}
                      className="w-full py-2 px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-2 transition-colors bg-[#0891B2] hover:bg-[#0E7490] text-white"
                    >
                      <Box className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Open in Pothole Intelligence (3D)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSetTriage(activeDetection.detection_id, 'work_order')}
                    className={cx(
                      'w-full py-2 px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-2 transition-colors',
                      triageMap[activeDetection.detection_id] === 'work_order'
                        ? 'bg-[#D97706] text-white'
                        : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                    )}
                  >
                    <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {triageMap[activeDetection.detection_id] === 'work_order'
                        ? 'Flagged for Maintenance Verification'
                        : 'Flag for Maintenance Work Order'}
                    </span>
                  </button>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => onSetTriage(activeDetection.detection_id, 'verified')}
                      className={cx(
                        'py-1.5 px-2 border rounded-md text-xs font-semibold flex items-center justify-center gap-1 transition-colors',
                        triageMap[activeDetection.detection_id] === 'verified'
                          ? 'bg-emerald-50 border-emerald-300 text-[#16A34A]'
                          : 'bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#172B4D] border-[#E2E8F0]'
                      )}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" aria-hidden="true" />
                      <span>Verify</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetTriage(activeDetection.detection_id, 'false_positive')}
                      className={cx(
                        'py-1.5 px-2 border rounded-md text-xs font-semibold flex items-center justify-center gap-1 transition-colors',
                        triageMap[activeDetection.detection_id] === 'false_positive'
                          ? 'bg-red-50 border-red-300 text-[#DC2626]'
                          : 'bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#DC2626] border-[#E2E8F0]'
                      )}
                    >
                      <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>False Pos</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportSingle(activeDetection)}
                      className="py-1.5 px-2 bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[#172B4D] border border-[#E2E8F0] rounded-md text-xs font-semibold flex items-center justify-center gap-1 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
                      <span>Export</span>
                    </button>
                  </div>
                </div>
              </aside>
            </div>
          ) : (
            <div className="p-10 text-center text-sm text-[#64748B]">
              No detections match the current filter criteria.
            </div>
          )}

          {/* Adjacent Detection Queue */}
          <div className="bg-white border-t border-[#E2E8F0] px-4 py-3 shrink-0 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-[#172B4D]">Adjacent Detection Queue</span>
                <span className="font-mono text-[10px] bg-[#F1F5F9] border border-[#E2E8F0] text-[#64748B] px-2 py-0.5 rounded-full font-semibold">
                  Showing {queueWindow.length} of {filtered.length} Anomalies
                </span>
              </div>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className="text-xs text-[#2563EB] font-semibold hover:underline flex items-center gap-1"
              >
                <span>View All in Full Table</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2.5">
              {queueWindow.map((item) => {
                const isSelected = activeDetection?.detection_id === item.detection_id
                const clr = classColor(item.class_name)
                return (
                  <button
                    key={item.detection_id}
                    type="button"
                    onClick={() => onSelectDetectionId(item.detection_id)}
                    className={cx(
                      'text-left p-2 rounded-md border transition-all flex flex-col gap-1.5',
                      isSelected
                        ? 'bg-blue-50/70 ring-2 ring-[#2563EB] border-blue-200'
                        : 'bg-[#F8FAFC] hover:bg-white border-[#E2E8F0]'
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-[#172B4D]">
                        {item.detection_id}
                      </span>
                      <span className="font-mono text-[10px] font-semibold" style={{ color: clr.hex }}>
                        {item.conf != null ? `${(item.conf * 100).toFixed(1)}%` : '—'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="w-10 h-10 rounded border border-[#E2E8F0] bg-slate-900 shrink-0 overflow-hidden">
                        {item.image_url && (
                          <img
                            src={item.image_url}
                            alt=""
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        )}
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="text-xs font-semibold text-[#172B4D] truncate">
                          {formatClassShort(item.class_name)}
                        </span>
                        <span className="font-mono text-[10px] text-[#64748B]">
                          {item.segment_id ?? 'Unmatched'} • {item.t_s?.toFixed(1) ?? '—'}s
                        </span>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        </>
      )}

      {/* View Mode: Grid Deck */}
      {viewMode === 'grid' && (
        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.slice(0, 60).map((item) => {
            const clr = classColor(item.class_name)
            return (
              <button
                key={item.detection_id}
                type="button"
                onClick={() => {
                  onSelectDetectionId(item.detection_id)
                  setViewMode('split')
                }}
                className="text-left bg-white rounded-lg border border-[#E2E8F0] overflow-hidden hover:border-[#2563EB] transition-colors flex flex-col"
              >
                <div className="relative aspect-video bg-slate-900">
                  {item.image_url && (
                    <img
                      src={item.image_url}
                      alt={item.detection_id}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                  )}
                  <span
                    className="absolute top-2 left-2 px-2 py-0.5 rounded font-mono text-[10px] font-bold text-white"
                    style={{ backgroundColor: clr.hex }}
                  >
                    {formatClassShort(item.class_name)}
                  </span>
                  <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-slate-950/80 text-white font-mono text-[10px]">
                    {item.conf != null ? `${(item.conf * 100).toFixed(1)}%` : '—'}
                  </span>
                </div>
                <div className="p-3 flex items-center justify-between text-xs">
                  <span className="font-mono font-bold text-[#172B4D]">{item.detection_id}</span>
                  <span className="font-mono text-[#64748B]">{item.segment_id ?? '—'}</span>
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* View Mode: Full Semantic Table */}
      {viewMode === 'table' && (
        <div className="p-5">
          <div className="bg-white rounded-lg border border-[#E2E8F0] overflow-hidden">
            <div
              tabIndex={0}
              role="region"
              aria-label="Field detections table"
              className="overflow-auto max-h-[70vh]"
            >
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#F8FAFC] border-b border-[#E2E8F0] z-10">
                  <tr className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                    <th scope="col" className="py-3 px-4">ID</th>
                    <th scope="col" className="py-3 px-4">Defect Class</th>
                    <th scope="col" className="py-3 px-4">Conf (Uncal.)</th>
                    <th scope="col" className="py-3 px-4">Segment</th>
                    <th scope="col" className="py-3 px-4">Coordinates</th>
                    <th scope="col" className="py-3 px-4">Clip</th>
                    <th scope="col" className="py-3 px-4">Triage</th>
                    <th scope="col" className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {filtered.map((item) => {
                    const clr = classColor(item.class_name)
                    const triage = triageMap[item.detection_id]
                    return (
                      <tr key={item.detection_id} className="hover:bg-[#F8FAFC]">
                        <th scope="row" className="py-2.5 px-4 font-mono font-bold text-[#172B4D]">
                          {item.detection_id}
                        </th>
                        <td className="py-2.5 px-4">
                          <span className="font-medium" style={{ color: clr.hex }}>
                            {formatClassLabel(item.class_name)}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 font-mono">
                          {item.conf != null ? `${(item.conf * 100).toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[#434655]">
                          {item.segment_id ?? 'Unmatched'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[#64748B]">
                          {item.lat != null && item.lon != null
                            ? `${item.lat.toFixed(5)}, ${item.lon.toFixed(5)}`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[#64748B] max-w-[200px] truncate">
                          {item.clip_file}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px]">
                          {triage ? triage.replace('_', ' ') : 'Pending'}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectDetectionId(item.detection_id)
                              setViewMode('split')
                            }}
                            className="px-2.5 py-1 bg-[#2563EB] text-white rounded text-[11px] font-semibold hover:bg-[#1D4ED8]"
                          >
                            Inspect
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
