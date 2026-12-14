import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  Download,
  Flag,
  Layers,
  Maximize2,
  Minimize2,
  Minus,
  Navigation,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Satellite,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
} from 'lucide-react'
import type {
  FieldDetection,
  FieldRouteResponse,
  FieldSummary,
  PageKey,
} from '../types'
import {
  bandStyle,
  classColor,
  cx,
  downloadBlob,
  formatClassShort,
  formatUtcToIst,
} from '../lib/utils'

interface MapViewProps {
  summary: FieldSummary | null
  route: FieldRouteResponse | null
  detections: FieldDetection[]
  selectedDetectionId: string | null
  onSelectDetectionId: (id: string) => void
  onOpenInExplorer: (id: string) => void
  onFlagWorkOrder: (id: string) => void
  flaggedIds: Set<string>
  onNavigate?: (page: PageKey) => void
  inspectionScope?: {
    inspectionId: string
    name: string
    onClear: () => void
  } | null
}

type BasemapMode = 'light' | 'positron' | 'slate'

export default function MapView({
  summary,
  route,
  detections,
  selectedDetectionId,
  onSelectDetectionId,
  onOpenInExplorer,
  onFlagWorkOrder,
  flaggedIds,
  inspectionScope,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [basemap, setBasemap] = useState<BasemapMode>('light')
  const [minConf, setMinConf] = useState<number>(14)
  const [showConfPopover, setShowConfPopover] = useState(false)
  const [layersOpen, setLayersOpen] = useState(true)
  const [showRoute, setShowRoute] = useState(true)
  const [showSegments, setShowSegments] = useState(true)
  const [enabledClasses, setEnabledClasses] = useState<Record<string, boolean>>({
    pothole: true,
    alligator_crack: true,
    longitudinal_crack: true,
    transverse_crack: true,
  })
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragStart = useRef({ x: 0, y: 0, panX: 0, panY: 0 })
  const [isPlaying, setIsPlaying] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)

  // Filter detections by confidence & enabled class layers
  const filteredDetections = useMemo(() => {
    return detections.filter((d) => {
      const confPct = (d.conf ?? 0) * 100
      if (confPct < minConf) return false
      return enabledClasses[d.class_name] ?? true
    })
  }, [detections, minConf, enabledClasses])

  // Ensure a valid selected detection
  const activeDetection = useMemo(() => {
    if (!filteredDetections.length) return detections[0] ?? null
    return (
      filteredDetections.find((d) => d.detection_id === selectedDetectionId) ??
      filteredDetections[0]
    )
  }, [filteredDetections, detections, selectedDetectionId])

  const activeIndex = useMemo(() => {
    if (!activeDetection) return 0
    const idx = filteredDetections.findIndex(
      (d) => d.detection_id === activeDetection.detection_id
    )
    return idx >= 0 ? idx : 0
  }, [filteredDetections, activeDetection])

  // Playback timer along detection timeline
  useEffect(() => {
    if (!isPlaying || filteredDetections.length === 0) return
    const timer = window.setInterval(() => {
      const next = (activeIndex + 1) % filteredDetections.length
      onSelectDetectionId(filteredDetections[next].detection_id)
    }, 1300)
    return () => window.clearInterval(timer)
  }, [isPlaying, activeIndex, filteredDetections, onSelectDetectionId])

  // Coordinate projection from WGS84 lat/lon to 1200x800 SVG space
  const projection = useMemo(() => {
    const coords = route?.geojson.geometry.coordinates ?? []
    const lons = coords.map((c) => c[0])
    const lats = coords.map((c) => c[1])
    const minLon = route?.bounds?.min_lon ?? (lons.length ? Math.min(...lons) : 77.48)
    const maxLon = route?.bounds?.max_lon ?? (lons.length ? Math.max(...lons) : 77.50)
    const minLat = route?.bounds?.min_lat ?? (lats.length ? Math.min(...lats) : 12.92)
    const maxLat = route?.bounds?.max_lat ?? (lats.length ? Math.max(...lats) : 12.97)

    const padX = 110
    const padY = 95
    const width = 1200
    const height = 800
    const spanLon = Math.max(maxLon - minLon, 0.001)
    const spanLat = Math.max(maxLat - minLat, 0.001)

    // Preserve aspect ratio at Bengaluru latitude (~12.94 deg)
    const cosLat = Math.cos((12.94 * Math.PI) / 180)
    const scaleX = (width - padX * 2) / (spanLon * cosLat)
    const scaleY = (height - padY * 2) / spanLat
    const scale = Math.min(scaleX, scaleY)

    const drawW = spanLon * cosLat * scale
    const drawH = spanLat * scale
    const offsetX = (width - drawW) / 2
    const offsetY = (height - drawH) / 2

    const toXY = (lon: number, lat: number): [number, number] => {
      const x = offsetX + (lon - minLon) * cosLat * scale
      const y = offsetY + (maxLat - lat) * scale
      return [x, y]
    }
    return { toXY }
  }, [route])

  const routePathD = useMemo(() => {
    const coords = route?.geojson.geometry.coordinates ?? []
    if (coords.length < 2) return ''
    return coords
      .map(([lon, lat], i) => {
        const [x, y] = projection.toXY(lon, lat)
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`
      })
      .join(' ')
  }, [route, projection])

  const classCounts = useMemo(() => {
    const map: Record<string, number> = {}
    for (const d of detections) {
      map[d.class_name] = (map[d.class_name] || 0) + 1
    }
    return map
  }, [detections])

  const fitCorridor = () => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }

  const handleToggleFullscreen = () => {
    if (!containerRef.current) return
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {})
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {})
    }
  }

  const handleExportGeoJSON = () => {
    const fc = {
      type: 'FeatureCollection',
      features: [
        ...(route ? [route.geojson] : []),
        ...filteredDetections
          .filter((d) => d.lat != null && d.lon != null)
          .map((d) => ({
            type: 'Feature',
            properties: {
              detection_id: d.detection_id,
              class_name: d.class_name,
              conf: d.conf,
              segment_id: d.segment_id,
              clip_file: d.clip_file,
              t_s: d.t_s,
              utc_time: d.utc_time,
            },
            geometry: {
              type: 'Point',
              coordinates: [d.lon, d.lat],
            },
          })),
      ],
    }
    downloadBlob('urbanroadai_corridor_map.geojson', JSON.stringify(fc, null, 2), 'application/geo+json')
  }

  const activeBbox = useMemo(() => {
    if (
      !activeDetection ||
      activeDetection.x1 == null ||
      activeDetection.y1 == null ||
      activeDetection.x2 == null ||
      activeDetection.y2 == null
    ) {
      return null
    }
    const imgW = activeDetection.image_width ?? 1280
    const imgH = activeDetection.image_height ?? 720
    return {
      leftPct: (activeDetection.x1 / imgW) * 100,
      topPct: (activeDetection.y1 / imgH) * 100,
      widthPct: ((activeDetection.x2 - activeDetection.x1) / imgW) * 100,
      heightPct: ((activeDetection.y2 - activeDetection.y1) / imgH) * 100,
    }
  }, [activeDetection])

  const activeSegment = useMemo(() => {
    if (!activeDetection?.segment_id || !summary?.segments) return null
    return summary.segments.find((s) => s.segment_id === activeDetection.segment_id) ?? null
  }, [activeDetection, summary])

  const canvasBg =
    basemap === 'slate'
      ? 'bg-[#0F172A]'
      : basemap === 'positron'
      ? 'bg-[#FFFFFF]'
      : 'bg-[#F8FAFC]'
  const gridLineColor = basemap === 'slate' ? '#1E293B' : '#E2E8F0'
  const activeLayerCount =
    (showRoute ? 1 : 0) +
    (showSegments ? 1 : 0) +
    Object.values(enabledClasses).filter(Boolean).length

  return (
    <div
      ref={containerRef}
      className="flex-1 flex flex-col lg:flex-row min-h-[calc(100dvh-4rem)] lg:h-[calc(100dvh-4rem)] overflow-hidden bg-[#F5F7FA]"
    >
      {/* Map Canvas & Overlays */}
      <div className={cx('relative flex-1 min-h-[520px] overflow-hidden select-none', canvasBg)}>
        {/* Coordinate Grid */}
        <div
          className="absolute inset-0 opacity-60 pointer-events-none"
          style={{
            backgroundSize: '40px 40px',
            backgroundImage: `linear-gradient(to right, ${gridLineColor} 1px, transparent 1px), linear-gradient(to bottom, ${gridLineColor} 1px, transparent 1px)`,
          }}
        />

        {/* Top Floating HUD */}
        <div className="absolute top-4 left-4 right-4 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
          {/* Corridor Status Pill */}
          <div className="pointer-events-auto flex flex-wrap items-center gap-3 bg-white/95 backdrop-blur-md px-3.5 py-2 rounded-lg border border-[#E2E8F0] shadow-sm">
            <div className="flex items-center gap-2.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#0891B2] shrink-0" aria-hidden="true" />
              <div className="flex flex-col">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-xs text-[#172B4D]">
                    {inspectionScope ? inspectionScope.name : 'Jnana Ganga → RVCE Corridor'}
                  </span>
                  <span className="font-mono text-[10px] text-[#2563EB] bg-blue-50 px-1.5 py-0.5 rounded border border-blue-100 font-medium">
                    WGS84 EPSG:4326
                  </span>
                  {inspectionScope && (
                    <button
                      type="button"
                      onClick={inspectionScope.onClear}
                      className="font-mono text-[10px] text-[#DC2626] bg-red-50 px-1.5 py-0.5 rounded border border-red-200 hover:bg-red-100"
                    >
                      Reset to Corridor
                    </button>
                  )}
                </div>
                <span className="font-mono text-[10px] text-[#64748B]">
                  {summary?.corridor.corridor_id ?? 'RT_20261015_AM'} •{' '}
                  {route?.distance_km.toFixed(2) ?? '8.33'} KM SURVEY
                </span>
              </div>
            </div>
            <div className="hidden sm:block h-6 w-px bg-[#E2E8F0]" />
            <div className="flex items-center gap-2 font-mono text-xs px-2 py-1 bg-[#F8FAFC] rounded border border-[#E2E8F0]">
              <Satellite className="w-3.5 h-3.5 text-[#0891B2]" aria-hidden="true" />
              <span className="text-[#434655]">
                <strong className="text-[#0891B2]">
                  {route?.point_count.toLocaleString() ?? '1,777'}
                </strong>{' '}
                GPS Pts
              </span>
              <span className="text-[#CBD5E1]">•</span>
              <span className="text-[#434655]">
                <strong className="text-[#DC2626]">{filteredDetections.length}</strong> Shown
              </span>
            </div>
            <button
              type="button"
              onClick={fitCorridor}
              className="flex items-center gap-1.5 px-3 py-1 bg-[#2563EB] text-white text-xs font-semibold rounded-md hover:bg-[#1D4ED8] transition-colors"
            >
              <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Fit Corridor</span>
            </button>
          </div>

          {/* Right Controls: Confidence + Basemap + Fullscreen */}
          <div className="pointer-events-auto flex items-center gap-2 relative">
            <button
              type="button"
              onClick={() => setShowConfPopover((v) => !v)}
              className="flex items-center gap-2 bg-white/95 backdrop-blur-md px-3 py-1.5 rounded-lg border border-[#E2E8F0] shadow-sm text-xs"
            >
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                Confidence
              </span>
              <span className="font-mono text-[#0891B2] font-semibold">≥ {minConf}%</span>
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
            </button>

            {showConfPopover && (
              <div className="absolute top-11 left-0 bg-white border border-[#CBD5E1] rounded-lg shadow-lg p-3 w-56 z-30">
                <label className="flex items-center justify-between text-xs font-semibold text-[#172B4D] mb-2">
                  <span>Min Confidence</span>
                  <span className="font-mono text-[#2563EB]">{minConf}%</span>
                </label>
                <input
                  type="range"
                  min={14}
                  max={85}
                  step={1}
                  value={minConf}
                  onChange={(e) => setMinConf(Number(e.target.value))}
                  className="w-full accent-[#2563EB]"
                />
                <div className="flex justify-between font-mono text-[10px] text-[#64748B] mt-1">
                  <span>14% (All)</span>
                  <span>85%</span>
                </div>
              </div>
            )}

            <div className="flex items-center bg-white p-0.5 rounded-lg border border-[#E2E8F0] shadow-sm text-xs font-medium">
              {(['light', 'positron', 'slate'] as BasemapMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setBasemap(mode)}
                  className={cx(
                    'px-2.5 py-1 rounded-md text-[11px] transition-all capitalize',
                    basemap === mode
                      ? 'bg-blue-50 text-[#2563EB] font-semibold'
                      : 'text-[#64748B] hover:text-[#172B4D]'
                  )}
                >
                  {mode === 'light' ? 'Light Gray' : mode === 'positron' ? 'Positron' : 'Night Slate'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleToggleFullscreen}
              className="p-2 bg-white/95 hover:bg-[#F1F5F9] text-[#434655] rounded-lg border border-[#E2E8F0] shadow-sm transition-colors"
              title="Toggle Fullscreen"
              aria-label="Toggle Fullscreen"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Maximize2 className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Interactive Vector GIS SVG Canvas */}
        <div
          className="w-full h-full cursor-grab active:cursor-grabbing"
          onMouseDown={(e) => {
            setDragging(true)
            dragStart.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y }
          }}
          onMouseMove={(e) => {
            if (!dragging) return
            setPan({
              x: dragStart.current.panX + (e.clientX - dragStart.current.x),
              y: dragStart.current.panY + (e.clientY - dragStart.current.y),
            })
          }}
          onMouseUp={() => setDragging(false)}
          onMouseLeave={() => setDragging(false)}
          onWheel={(e) => {
            e.preventDefault()
            const delta = e.deltaY < 0 ? 0.15 : -0.15
            setZoom((z) => Math.min(Math.max(z + delta, 0.7), 6))
          }}
        >
          <svg
            className="w-full h-full"
            viewBox="0 0 1200 800"
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="Interactive geospatial corridor map of Jnana Ganga Nagar to RVCE survey"
          >
            <g
              transform={`translate(${600 + pan.x}, ${400 + pan.y}) scale(${zoom}) translate(-600, -400)`}
            >
              {/* Start & End Landmark Labels */}
              {route?.geojson.geometry.coordinates &&
                route.geojson.geometry.coordinates.length > 0 && (() => {
                  const first = route.geojson.geometry.coordinates[0]
                  const last =
                    route.geojson.geometry.coordinates[
                      route.geojson.geometry.coordinates.length - 1
                    ]
                  const [sx, sy] = projection.toXY(first[0], first[1])
                  const [ex, ey] = projection.toXY(last[0], last[1])
                  const labelFill = basemap === 'slate' ? '#CBD5E1' : '#172B4D'
                  return (
                    <g>
                      <circle cx={sx} cy={sy} r={6 / zoom} fill="#16A34A" stroke="#fff" strokeWidth={2 / zoom} />
                      <text
                        x={sx + 10 / zoom}
                        y={sy - 8 / zoom}
                        fill={labelFill}
                        fontSize={12 / zoom}
                        fontWeight="700"
                        fontFamily="Inter"
                      >
                        Start: Jnana Ganga Nagar
                      </text>
                      <circle cx={ex} cy={ey} r={6 / zoom} fill="#2563EB" stroke="#fff" strokeWidth={2 / zoom} />
                      <text
                        x={ex - 12 / zoom}
                        y={ey + 18 / zoom}
                        fill={labelFill}
                        fontSize={12 / zoom}
                        fontWeight="700"
                        fontFamily="Inter"
                        textAnchor="end"
                      >
                        End: RVCE Campus
                      </text>
                    </g>
                  )
                })()}

              {/* Road Segments (100m chunks colored by condition band) */}
              {showSegments &&
                (summary?.segments ?? []).map((seg) => {
                  if (seg.coordinates.length < 2) return null
                  const dStr = seg.coordinates
                    .map(([lon, lat], i) => {
                      const [x, y] = projection.toXY(lon, lat)
                      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`
                    })
                    .join(' ')
                  const st = bandStyle(seg.band)
                  return (
                    <path
                      key={seg.segment_id}
                      d={dStr}
                      fill="none"
                      stroke={st.hex}
                      strokeOpacity={0.78}
                      strokeWidth={7 / zoom}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <title>
                        {seg.segment_id} ({seg.start_km.toFixed(2)}–{seg.end_km.toFixed(2)} km) •{' '}
                        {st.label} • {seg.n_defects} defects
                      </title>
                    </path>
                  )
                })}

              {/* Full GPX Survey Track */}
              {showRoute && routePathD && (
                <path
                  d={routePathD}
                  fill="none"
                  stroke="#0891B2"
                  strokeWidth={2.5 / zoom}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {/* Detection Markers */}
              {filteredDetections.map((d) => {
                if (d.lat == null || d.lon == null) return null
                const [x, y] = projection.toXY(d.lon, d.lat)
                const clr = classColor(d.class_name)
                const isSelected = activeDetection?.detection_id === d.detection_id
                if (isSelected) return null
                return (
                  <g
                    key={d.detection_id}
                    transform={`translate(${x}, ${y})`}
                    className="cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation()
                      onSelectDetectionId(d.detection_id)
                    }}
                  >
                    <circle
                      r={4.2 / zoom}
                      fill={clr.hex}
                      fillOpacity={0.88}
                      stroke="#FFFFFF"
                      strokeWidth={1.2 / zoom}
                    />
                    <title>
                      {d.detection_id} • {formatClassShort(d.class_name)} (
                      {d.conf != null ? `${(d.conf * 100).toFixed(1)}%` : '—'})
                    </title>
                  </g>
                )
              })}

              {/* Active Detection Reticle */}
              {activeDetection &&
                activeDetection.lat != null &&
                activeDetection.lon != null && (() => {
                  const [x, y] = projection.toXY(activeDetection.lon, activeDetection.lat)
                  const clr = classColor(activeDetection.class_name)
                  return (
                    <g transform={`translate(${x}, ${y}) scale(${1 / zoom})`}>
                      <circle r={20} fill={clr.hex} fillOpacity={0.16} stroke={clr.hex} strokeWidth={1.5} />
                      <circle
                        r={13}
                        fill="none"
                        stroke={clr.hex}
                        strokeDasharray="3,3"
                        strokeWidth={1.5}
                      />
                      <line x1={-22} x2={-9} y1={0} y2={0} stroke={clr.hex} strokeWidth={2} />
                      <line x1={9} x2={22} y1={0} y2={0} stroke={clr.hex} strokeWidth={2} />
                      <line x1={0} x2={0} y1={-22} y2={-9} stroke={clr.hex} strokeWidth={2} />
                      <line x1={0} x2={0} y1={9} y2={22} stroke={clr.hex} strokeWidth={2} />
                      <circle r={6.5} fill={clr.hex} stroke="#FFFFFF" strokeWidth={2} />
                      <g transform="translate(18, -28)">
                        <rect
                          width="178"
                          height="26"
                          rx="5"
                          fill="#FFFFFF"
                          stroke={clr.hex}
                          strokeWidth="1.5"
                        />
                        <circle cx="12" cy="13" r="4" fill={clr.hex} />
                        <text
                          x="22"
                          y="17"
                          fill="#172B4D"
                          fontFamily="JetBrains Mono"
                          fontSize="10.5"
                          fontWeight="700"
                        >
                          {activeDetection.detection_id}
                        </text>
                        <text
                          x="88"
                          y="17"
                          fill="#64748B"
                          fontFamily="JetBrains Mono"
                          fontSize="10"
                        >
                          {activeDetection.segment_id ?? '—'}
                        </text>
                        <text
                          x="138"
                          y="17"
                          fill={clr.hex}
                          fontFamily="JetBrains Mono"
                          fontSize="10"
                          fontWeight="700"
                        >
                          {activeDetection.conf != null
                            ? `${Math.round(activeDetection.conf * 100)}%`
                            : '—'}
                        </text>
                      </g>
                    </g>
                  )
                })()}
            </g>
          </svg>
        </div>

        {/* Top-Right Zoom / Compass Controls */}
        <div className="absolute top-20 right-4 z-10 flex flex-col gap-1 bg-white/95 backdrop-blur-md p-1 rounded-lg border border-[#E2E8F0] shadow-sm">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(z * 1.3, 6))}
            className="p-1.5 text-[#434655] hover:text-[#2563EB] hover:bg-blue-50 rounded transition-colors"
            title="Zoom In"
            aria-label="Zoom In"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(z / 1.3, 0.7))}
            className="p-1.5 text-[#434655] hover:text-[#2563EB] hover:bg-blue-50 rounded transition-colors"
            title="Zoom Out"
            aria-label="Zoom Out"
          >
            <Minus className="w-4 h-4" aria-hidden="true" />
          </button>
          <div className="h-px bg-[#E2E8F0] my-0.5" />
          <button
            type="button"
            onClick={fitCorridor}
            className="p-1.5 text-[#0891B2] hover:bg-cyan-50 rounded transition-colors"
            title="Reset View"
            aria-label="Reset View"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Bottom-Left Collapsible Layer Topology & Filters */}
        <div className="absolute bottom-4 left-4 z-10 bg-white/95 backdrop-blur-md rounded-lg border border-[#E2E8F0] shadow-md w-64 overflow-hidden">
          <button
            type="button"
            onClick={() => setLayersOpen((v) => !v)}
            aria-expanded={layersOpen}
            className="w-full flex items-center justify-between px-3.5 py-2.5 hover:bg-[#F8FAFC] transition-colors border-b border-[#F1F5F9]"
          >
            <span className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#64748B]" aria-hidden="true" />
              <span className="text-xs font-semibold text-[#172B4D]">
                Layer Topology &amp; Filters
              </span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="px-1.5 py-0.5 bg-blue-50 text-[#2563EB] font-mono text-[10px] font-semibold rounded">
                {activeLayerCount} Active
              </span>
              <ChevronDown
                className={cx('w-3.5 h-3.5 text-[#64748B] transition-transform', layersOpen && 'rotate-180')}
                aria-hidden="true"
              />
            </span>
          </button>

          {layersOpen && (
            <div className="p-3 flex flex-col gap-1 text-xs bg-white">
              <label className="flex items-center justify-between cursor-pointer hover:bg-[#F8FAFC] px-2 py-1 rounded">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={showRoute}
                    onChange={(e) => setShowRoute(e.target.checked)}
                    className="accent-[#0891B2]"
                  />
                  <span className="w-3 h-0.5 bg-[#0891B2] rounded-full" />
                  <span className="text-[#172B4D] font-medium">GPX Survey Route</span>
                </span>
                <span className="font-mono text-[#64748B] text-[11px]">
                  {route?.distance_km.toFixed(2) ?? '8.33'} km
                </span>
              </label>

              <label className="flex items-center justify-between cursor-pointer hover:bg-[#F8FAFC] px-2 py-1 rounded">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={showSegments}
                    onChange={(e) => setShowSegments(e.target.checked)}
                    className="accent-[#16A34A]"
                  />
                  <span className="w-3 h-1.5 bg-[#16A34A] rounded-full" />
                  <span className="text-[#172B4D] font-medium">100m Condition Bands</span>
                </span>
                <span className="font-mono text-[#64748B] text-[11px]">
                  {summary?.counts.segments ?? 84}
                </span>
              </label>

              {[
                { key: 'pothole', label: 'Potholes (D40)' },
                { key: 'alligator_crack', label: 'Alligator Cracks (D20)' },
                { key: 'longitudinal_crack', label: 'Longitudinal (D00)' },
                { key: 'transverse_crack', label: 'Transverse (D10)' },
              ].map((item) => {
                const clr = classColor(item.key)
                return (
                  <label
                    key={item.key}
                    className="flex items-center justify-between cursor-pointer hover:bg-[#F8FAFC] px-2 py-1 rounded"
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={enabledClasses[item.key]}
                        onChange={(e) =>
                          setEnabledClasses((prev) => ({ ...prev, [item.key]: e.target.checked }))
                        }
                        className="accent-[#2563EB]"
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: clr.hex }}
                      />
                      <span className="text-[#434655]">{item.label}</span>
                    </span>
                    <span className="font-mono text-[11px] font-semibold" style={{ color: clr.hex }}>
                      {classCounts[item.key] ?? 0}
                    </span>
                  </label>
                )
              })}

              <div className="pt-2 mt-1 border-t border-[#F1F5F9] flex items-center justify-between text-[#94A3B8] font-mono text-[10px]">
                <span>Zoom: {(zoom * 100).toFixed(0)}%</span>
                <span>Datum: WGS 84</span>
              </div>
            </div>
          )}
        </div>

        {/* Bottom Floating Timeline Player */}
        <div className="hidden md:flex absolute bottom-4 left-1/2 -translate-x-1/2 z-10 items-center gap-3 bg-white/95 backdrop-blur-md px-4 py-2 rounded-lg border border-[#E2E8F0] shadow-sm">
          <button
            type="button"
            onClick={() => {
              if (!filteredDetections.length) return
              const prev =
                (activeIndex - 1 + filteredDetections.length) % filteredDetections.length
              onSelectDetectionId(filteredDetections[prev].detection_id)
            }}
            className="p-1 text-[#64748B] hover:text-[#172B4D] rounded hover:bg-[#F1F5F9]"
            title="Previous Detection"
            aria-label="Previous Detection"
          >
            <SkipBack className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            className="p-1.5 bg-[#2563EB] text-white rounded-md hover:bg-[#1D4ED8] transition-colors"
            title={isPlaying ? 'Pause Playback' : 'Play Corridor Detections'}
            aria-label={isPlaying ? 'Pause Playback' : 'Play Corridor Detections'}
          >
            {isPlaying ? (
              <Pause className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Play className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (!filteredDetections.length) return
              const next = (activeIndex + 1) % filteredDetections.length
              onSelectDetectionId(filteredDetections[next].detection_id)
            }}
            className="p-1 text-[#64748B] hover:text-[#172B4D] rounded hover:bg-[#F1F5F9]"
            title="Next Detection"
            aria-label="Next Detection"
          >
            <SkipForward className="w-4 h-4" aria-hidden="true" />
          </button>

          <div className="flex flex-col w-56 gap-1">
            <div className="flex items-center justify-between font-mono text-[11px]">
              <span className="text-[#434655] font-medium">
                {activeSegment ? `KM ${activeSegment.start_km.toFixed(2)}` : 'Corridor'} /{' '}
                {route?.distance_km.toFixed(2) ?? '8.33'}
              </span>
              <span className="text-[#2563EB] font-semibold">
                {activeIndex + 1} / {filteredDetections.length}
              </span>
            </div>
            <div className="w-full bg-[#F1F5F9] h-1.5 rounded-full overflow-hidden border border-[#E2E8F0]">
              <div
                className="bg-[#2563EB] h-full rounded-full transition-all"
                style={{
                  width: `${
                    filteredDetections.length
                      ? ((activeIndex + 1) / filteredDetections.length) * 100
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Right-Side Docked Inspection View Panel */}
      <aside className="w-full lg:w-[390px] xl:w-[420px] bg-white border-t lg:border-t-0 lg:border-l border-[#E2E8F0] flex flex-col h-auto lg:h-full overflow-y-auto shrink-0">
        {activeDetection ? (
          <>
            <div className="p-4 border-b border-[#E2E8F0] bg-white sticky top-0 z-10 flex items-center justify-between gap-2">
              <div className="flex flex-col min-w-0">
                <div className="flex items-center gap-2 font-mono text-[11px] text-[#64748B]">
                  <span className="uppercase font-semibold">Inspection View</span>
                  <span>•</span>
                  <span>t = {activeDetection.t_s != null ? `${activeDetection.t_s.toFixed(2)}s` : '—'}</span>
                </div>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <h2 className="font-mono font-bold text-base text-[#172B4D] m-0">
                    {activeDetection.detection_id}
                  </h2>
                  <span
                    className={cx(
                      'px-2 py-0.5 rounded border text-[11px] font-semibold font-mono',
                      classColor(activeDetection.class_name).badgeBg,
                      classColor(activeDetection.class_name).border,
                      classColor(activeDetection.class_name).text
                    )}
                  >
                    {formatClassShort(activeDetection.class_name)}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenInExplorer(activeDetection.detection_id)}
                className="px-2.5 py-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-semibold text-[#2563EB] inline-flex items-center gap-1 shrink-0"
              >
                <span>Inspect</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-4 flex flex-col gap-4 flex-1">
              {/* Dashcam Frame + Scaled Bounding Box */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#172B4D]">
                    Dashcam &amp; AI Inference
                  </span>
                  <span className="px-2 py-0.5 bg-[#F8FAFC] text-[#434655] font-mono text-[11px] rounded border border-[#E2E8F0]">
                    YOLOv8s:{' '}
                    {activeDetection.conf != null
                      ? `${(activeDetection.conf * 100).toFixed(1)}%`
                      : '—'}{' '}
                    (Uncalibrated)
                  </span>
                </div>

                <div className="relative w-full aspect-video bg-slate-900 rounded-lg overflow-hidden border border-[#E2E8F0]">
                  {activeDetection.image_url && (
                    <img
                      src={activeDetection.image_url}
                      alt={`${activeDetection.detection_id} dashcam frame`}
                      className="w-full h-full object-cover"
                    />
                  )}
                  {activeBbox && (
                    <div
                      className="absolute border-2 pointer-events-none"
                      style={{
                        left: `${activeBbox.leftPct}%`,
                        top: `${activeBbox.topPct}%`,
                        width: `${activeBbox.widthPct}%`,
                        height: `${activeBbox.heightPct}%`,
                        borderColor: classColor(activeDetection.class_name).hex,
                        backgroundColor: `${classColor(activeDetection.class_name).hex}22`,
                      }}
                    >
                      <span
                        className="absolute -top-5 left-0 px-1.5 py-0.5 text-[10px] font-mono font-bold text-white rounded-sm whitespace-nowrap"
                        style={{ backgroundColor: classColor(activeDetection.class_name).hex }}
                      >
                        {formatClassShort(activeDetection.class_name)}{' '}
                        {activeDetection.conf != null
                          ? `${(activeDetection.conf * 100).toFixed(1)}%`
                          : ''}
                      </span>
                    </div>
                  )}
                  <div className="absolute bottom-2 left-2 px-2 py-0.5 bg-slate-950/75 rounded font-mono text-[10px] text-white">
                    1280×720 • {activeDetection.speed_kmh ?? '—'} km/h
                  </div>
                </div>
              </div>

              {/* Spatial & Physical Parameters */}
              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold text-[#172B4D]">
                  Spatial &amp; Physical Parameters
                </span>
                <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3.5 flex flex-col gap-2.5 text-xs">
                  <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0]">
                    <span className="text-[#64748B]">GPS Coordinates</span>
                    <span className="font-mono text-[#172B4D] font-semibold">
                      {activeDetection.lat != null && activeDetection.lon != null
                        ? `${activeDetection.lat.toFixed(6)}° N, ${activeDetection.lon.toFixed(6)}° E`
                        : 'Not available'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0]">
                    <span className="text-[#64748B]">Corridor Segment</span>
                    <span className="font-mono text-[#172B4D] font-semibold">
                      {activeDetection.segment_id ?? 'Unmatched'}{' '}
                      {activeSegment ? `(km ${activeSegment.start_km.toFixed(2)})` : ''}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0]">
                    <span className="text-[#64748B]">GNSS Integrity</span>
                    <span className="font-mono text-[#172B4D] text-[11px]">
                      Standard GNSS (RTK N/A)
                    </span>
                  </div>
                  <div className="flex items-start justify-between pb-2 border-b border-[#E2E8F0] gap-2">
                    <span className="text-[#64748B] shrink-0">Est. Surface Area</span>
                    <div className="text-right">
                      <span className="font-mono text-[#92400E] font-semibold block">
                        Not available
                      </span>
                      <span className="text-[10px] text-[#64748B]">
                        Monocular dashcam (bbox ratio:{' '}
                        {activeDetection.area_ratio != null
                          ? `${(activeDetection.area_ratio * 100).toFixed(2)}%`
                          : '—'}
                        )
                      </span>
                    </div>
                  </div>
                  <div className="flex items-start justify-between pb-2 border-b border-[#E2E8F0] gap-2">
                    <span className="text-[#64748B] shrink-0">Physical Depth</span>
                    <div className="text-right">
                      <span className="font-mono text-[#92400E] font-semibold block">
                        Not available
                      </span>
                      <span className="text-[10px] text-[#64748B]">
                        Field measurement required
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0]">
                    <span className="text-[#64748B]">Survey Clip</span>
                    <span className="font-mono text-[#2563EB] truncate max-w-[190px]">
                      {activeDetection.clip_file}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#64748B]">Logged At</span>
                    <span className="font-mono text-[#172B4D] text-[11px]">
                      {formatUtcToIst(activeDetection.utc_time)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Advisory Note */}
              <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-lg flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-[11px] text-[#92400E] m-0 leading-relaxed">
                  <strong>Field Verification Advisory:</strong> Uncalibrated YOLO detection on
                  monocular dashcam imagery. Confirm physical dimensions on-site before work order
                  dispatch.
                </p>
              </div>

              {/* Actions */}
              <div className="flex flex-col gap-2 mt-auto pt-1">
                <button
                  type="button"
                  onClick={() => onFlagWorkOrder(activeDetection.detection_id)}
                  className={cx(
                    'w-full py-2 px-4 text-xs font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors',
                    flaggedIds.has(activeDetection.detection_id)
                      ? 'bg-[#16A34A] text-white'
                      : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                  )}
                >
                  <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {flaggedIds.has(activeDetection.detection_id)
                      ? 'Flagged for Field Verification'
                      : 'Flag for Maintenance Verification'}
                  </span>
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleExportGeoJSON}
                    className="py-2 px-3 bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] text-[#172B4D] text-xs font-medium rounded-lg flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
                    <span>Export GeoJSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!filteredDetections.length) return
                      const next = (activeIndex + 1) % filteredDetections.length
                      onSelectDetectionId(filteredDetections[next].detection_id)
                    }}
                    className="py-2 px-3 bg-white hover:bg-blue-50 border border-[#E2E8F0] text-[#2563EB] text-xs font-semibold rounded-lg flex items-center justify-center gap-1"
                  >
                    <span>Next Defect</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="p-6 text-xs text-[#64748B]">
            No detections match the current map filters.
          </div>
        )}
      </aside>
    </div>
  )
}
