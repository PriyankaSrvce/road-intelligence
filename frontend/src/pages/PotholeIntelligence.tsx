import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Box,
  Cpu,
  Layers,
  MapPin,
  Save,
  ShieldAlert,
  Sliders,
  Wrench,
} from 'lucide-react'
import PotholeThreeScene from '../components/PotholeThreeScene'
import {
  estimatePotholeDepth,
  getFieldGisScope,
  getPotholeCatalog,
  getPotholeDetail,
  simulatePothole,
} from '../services/api'
import {
  bandStyle,
  classColor,
  cx,
  formatClassLabel,
  formatUtcToIst,
} from '../lib/utils'
import type {
  CorridorOption,
  GisScopeSurveyOption,
  PotholeCatalogItem,
  PotholeDepthResult,
  PotholeDetailResponse,
  PotholeSimulationResponse,
  ProfileType,
  SurfaceShape,
} from '../types'

interface PotholeIntelligenceProps {
  selectedDetectionId: string | null
  onSelectDetectionId: (id: string | null) => void
  onOpenInMap: (id: string) => void
  selectedAreaId?: string
  selectedSurveyId?: string
  onChangeAreaId?: (areaId: string) => void
  onChangeSurveyId?: (surveyId: string) => void
}

function DepthHeatmapCanvas({
  depthGridCm,
  maxDepthCm,
  lengthCm,
  widthCm,
}: {
  depthGridCm: number[][]
  maxDepthCm: number
  lengthCm: number
  widthCm: number
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !depthGridCm.length) return
    const ny = depthGridCm.length
    const nx = depthGridCm[0]?.length || 0
    if (!nx) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const imgData = ctx.createImageData(nx, ny)
    const safeMax = maxDepthCm > 0 ? maxDepthCm : 1
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const d = depthGridCm[iy][ix] ?? 0
        const r = Math.min(Math.max(d / safeMax, 0), 1)
        let red = 100
        let green = 116
        let blue = 139
        if (r > 0.01) {
          if (r < 0.5) {
            const t = r / 0.5
            red = Math.round(71 + t * (245 - 71))
            green = Math.round(85 + t * (158 - 85))
            blue = Math.round(105 + t * (11 - 105))
          } else {
            const t = (r - 0.5) / 0.5
            red = Math.round(245 + t * (220 - 245))
            green = Math.round(158 + t * (38 - 158))
            blue = Math.round(11 + t * (38 - 11))
          }
        }
        const idx = (iy * nx + ix) * 4
        imgData.data[idx] = red
        imgData.data[idx + 1] = green
        imgData.data[idx + 2] = blue
        imgData.data[idx + 3] = 255
      }
    }

    const off = document.createElement('canvas')
    off.width = nx
    off.height = ny
    off.getContext('2d')!.putImageData(imgData, 0, 0)

    ctx.imageSmoothingEnabled = true
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height)
  }, [depthGridCm, maxDepthCm])

  return (
    <div className="flex flex-col gap-2">
      <div className="relative rounded border border-[#E2E8F0] overflow-hidden bg-slate-900">
        <canvas ref={canvasRef} width={360} height={220} className="w-full h-48 block" />
        <div className="absolute bottom-2 left-2 px-2 py-0.5 bg-slate-950/80 text-white font-mono text-[10px] rounded">
          Top-Down Depth Map ({lengthCm} × {widthCm} cm)
        </div>
      </div>
      <div className="flex items-center justify-between font-mono text-[10px] text-[#64748B]">
        <span>0.0 cm (Road Surface)</span>
        <div className="h-2 flex-1 mx-3 rounded bg-gradient-to-r from-[#475569] via-[#F59E0B] to-[#DC2626]" />
        <span>{maxDepthCm.toFixed(1)} cm (Max Depth)</span>
      </div>
    </div>
  )
}

function CrossSectionChart({
  pointsX,
  pointsY,
  maxDepthCm,
  lengthCm,
  widthCm,
}: {
  pointsX: Array<{ pos_cm: number; depth_cm: number }>
  pointsY: Array<{ pos_cm: number; depth_cm: number }>
  maxDepthCm: number
  lengthCm: number
  widthCm: number
}) {
  const [axis, setAxis] = useState<'x' | 'y'>('x')
  const pts = axis === 'x' ? pointsX : pointsY
  const span = axis === 'x' ? lengthCm : widthCm

  const W = 420
  const H = 180
  const padL = 38
  const padR = 14
  const padT = 18
  const padB = 28

  const safeDepth = Math.max(maxDepthCm, 1)
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const pathD = useMemo(() => {
    if (!pts.length) return ''
    return pts
      .map((p, idx) => {
        const xNorm = (p.pos_cm + span / 2) / (span || 1)
        const px = padL + xNorm * plotW
        const py = padT + (p.depth_cm / safeDepth) * plotH
        return `${idx === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)}`
      })
      .join(' ')
  }, [pts, span, safeDepth, plotW, plotH])

  const areaD = pathD
    ? `${pathD} L ${(padL + plotW).toFixed(1)} ${padT} L ${padL} ${padT} Z`
    : ''

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-[#172B4D]">Side Cross-Section Profile</span>
        <div className="flex items-center bg-[#F1F5F9] p-0.5 rounded border border-[#E2E8F0] text-[10px]">
          <button
            type="button"
            onClick={() => setAxis('x')}
            className={cx(
              'px-2 py-0.5 rounded',
              axis === 'x' ? 'bg-white text-[#2563EB] font-semibold shadow-sm' : 'text-[#64748B]'
            )}
          >
            Longitudinal (X)
          </button>
          <button
            type="button"
            onClick={() => setAxis('y')}
            className={cx(
              'px-2 py-0.5 rounded',
              axis === 'y' ? 'bg-white text-[#2563EB] font-semibold shadow-sm' : 'text-[#64748B]'
            )}
          >
            Transverse (Y)
          </button>
        </div>
      </div>

      <div className="border border-[#E2E8F0] rounded bg-[#F8FAFC] p-2">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-44">
          <line x1={padL} y1={padT} x2={padL + plotW} y2={padT} stroke="#94A3B8" strokeDasharray="3,3" />
          <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="#CBD5E1" />
          <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#94A3B8" />
          {areaD && <path d={areaD} fill="#DC2626" fillOpacity="0.16" />}
          {pathD && <path d={pathD} fill="none" stroke="#DC2626" strokeWidth="2.2" />}

          <text x={4} y={padT + 4} fill="#64748B" fontSize="9.5" fontFamily="JetBrains Mono">
            0 cm
          </text>
          <text x={4} y={padT + plotH} fill="#DC2626" fontSize="9.5" fontFamily="JetBrains Mono">
            -{safeDepth.toFixed(1)}
          </text>
          <text x={padL} y={H - 8} fill="#64748B" fontSize="9.5" fontFamily="JetBrains Mono">
            -{Math.round(span / 2)} cm
          </text>
          <text
            x={padL + plotW / 2}
            y={H - 8}
            textAnchor="middle"
            fill="#172B4D"
            fontSize="9.5"
            fontFamily="JetBrains Mono"
          >
            0 ({axis.toUpperCase()} centerline)
          </text>
          <text
            x={padL + plotW}
            y={H - 8}
            textAnchor="end"
            fill="#64748B"
            fontSize="9.5"
            fontFamily="JetBrains Mono"
          >
            +{Math.round(span / 2)} cm
          </text>
        </svg>
      </div>
    </div>
  )
}

export default function PotholeIntelligence({
  selectedDetectionId,
  onSelectDetectionId,
  onOpenInMap,
  selectedAreaId = 'ALL',
  selectedSurveyId = 'ALL',
  onChangeAreaId,
  onChangeSurveyId,
}: PotholeIntelligenceProps) {
  const [areas, setAreas] = useState<CorridorOption[]>([])
  const [surveys, setSurveys] = useState<GisScopeSurveyOption[]>([])
  const [catalog, setCatalog] = useState<PotholeCatalogItem[]>([])
  const [includeAllClasses, setIncludeAllClasses] = useState(false)
  const [detail, setDetail] = useState<PotholeDetailResponse | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [imgViewMode, setImgViewMode] = useState<'bbox' | 'original'>('bbox')

  // Mode A: Simulation parameters
  const [lengthCm, setLengthCm] = useState(65)
  const [widthCm, setWidthCm] = useState(48)
  const [maxDepthCm, setMaxDepthCm] = useState(8.5)
  const [surfaceShape, setSurfaceShape] = useState<SurfaceShape>('elliptical')
  const [profileType, setProfileType] = useState<ProfileType>('parabolic')
  const [simResult, setSimResult] = useState<PotholeSimulationResponse | null>(null)
  const [savingSim, setSavingSim] = useState(false)
  const [simBanner, setSimBanner] = useState<string | null>(null)

  // Mode B: Experimental Depth
  const [depthModel, setDepthModel] = useState<'depth_anything_v2_small' | 'midas_small'>(
    'depth_anything_v2_small'
  )
  const [runningDepth, setRunningDepth] = useState(false)
  const [latestDepthResult, setLatestDepthResult] = useState<PotholeDepthResult | null>(null)

  useEffect(() => {
    getFieldGisScope({
      corridor_id: selectedAreaId,
      inspection_id: selectedSurveyId,
    })
      .then((res) => {
        setAreas(res.areas)
        setSurveys(res.surveys)
      })
      .catch(() => {})
  }, [selectedAreaId, selectedSurveyId])

  useEffect(() => {
    getPotholeCatalog({
      class_name: includeAllClasses ? 'all' : 'pothole',
      corridor_id: selectedAreaId !== 'ALL' ? selectedAreaId : undefined,
      inspection_id: selectedSurveyId !== 'ALL' ? selectedSurveyId : undefined,
      limit: 250,
    })
      .then((res) => {
        setCatalog(res.items)
        if (
          res.items.length > 0 &&
          (!selectedDetectionId || !res.items.some((i) => i.detection_id === selectedDetectionId))
        ) {
          onSelectDetectionId(res.items[0].detection_id)
        }
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [includeAllClasses, selectedAreaId, selectedSurveyId])

  const activeId = selectedDetectionId || catalog[0]?.detection_id || null

  useEffect(() => {
    if (!activeId) return
    let cancelled = false
    setLoadingDetail(true)
    setSimBanner(null)
    getPotholeDetail(activeId)
      .then((res) => {
        if (!cancelled) {
          setDetail(res)
          setLatestDepthResult(res.depth_estimation_results[0] ?? null)
          setLoadingDetail(false)
        }
      })
      .catch(() => {
        if (!cancelled) setLoadingDetail(false)
      })
    return () => {
      cancelled = true
    }
  }, [activeId])

  // Live preview of 3D mesh & numerical volume whenever controls change
  useEffect(() => {
    const timer = window.setTimeout(() => {
      simulatePothole({
        detection_id: activeId,
        source_type: detail?.detection.source_type ?? 'manual',
        length_cm: lengthCm,
        width_cm: widthCm,
        max_depth_cm: maxDepthCm,
        surface_shape: surfaceShape,
        profile_type: profileType,
        grid_resolution: 49,
        save: false,
      })
        .then((res) => setSimResult(res))
        .catch(() => {})
    }, 120)
    return () => window.clearTimeout(timer)
  }, [activeId, detail?.detection.source_type, lengthCm, widthCm, maxDepthCm, surfaceShape, profileType])

  const handleSaveSimulation = async () => {
    setSavingSim(true)
    setSimBanner(null)
    try {
      const saved = await simulatePothole({
        detection_id: activeId,
        source_type: detail?.detection.source_type ?? 'manual',
        length_cm: lengthCm,
        width_cm: widthCm,
        max_depth_cm: maxDepthCm,
        surface_shape: surfaceShape,
        profile_type: profileType,
        grid_resolution: 49,
        save: true,
      })
      setSimResult(saved)
      setSimBanner(`Saved simulated record ${saved.simulation_id} to SQLite database.`)
      if (activeId) {
        const refreshed = await getPotholeDetail(activeId)
        setDetail(refreshed)
      }
    } finally {
      setSavingSim(false)
    }
  }

  const handleRunExperimentalDepth = async () => {
    if (!activeId) return
    setRunningDepth(true)
    try {
      const res = await estimatePotholeDepth(activeId, depthModel)
      setLatestDepthResult(res)
      const refreshed = await getPotholeDetail(activeId)
      setDetail(refreshed)
    } finally {
      setRunningDepth(false)
    }
  }

  const det = detail?.detection
  const seg = detail?.segment
  const maintenance = simResult?.maintenance ?? detail?.maintenance

  const bboxPct = useMemo(() => {
    if (!det || det.x_min == null || det.y_min == null || det.x_max == null || det.y_max == null) {
      return null
    }
    const { x_min: x1, y_min: y1, x_max: x2, y_max: y2 } = det
    const w = det.image_width || 1280
    const h = det.image_height || 720
    return {
      left: (x1 / w) * 100,
      top: (y1 / h) * 100,
      width: ((x2 - x1) / w) * 100,
      height: ((y2 - y1) / h) * 100,
    }
  }, [det])

  return (
    <div className="flex flex-col w-full bg-[#F5F7FA] min-h-full">
      {/* Header + Detection Selector */}
      <div className="px-6 pt-6 pb-4 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 font-mono text-[11px] mb-1">
            <span className="text-[#0891B2] uppercase font-bold tracking-wider">
              3D Cavity Modelling &amp; Volume Simulation
            </span>
            <span className="text-[#CBD5E1]">•</span>
            <span className="text-[#92400E] bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded font-semibold">
              Monocular RGB (No LiDAR / Depth Sensor)
            </span>
          </div>
          <h1 className="text-2xl font-bold text-[#172B4D] tracking-tight m-0">
            Pothole Intelligence Workspace
          </h1>
          <p className="text-xs text-[#64748B] m-0 mt-0.5">
            Inspect YOLOv8s detections, configure parametric 3D cavity meshes, run numerical
            volume integration, and evaluate optional relative monocular depth.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter potholes by area"
            value={selectedAreaId}
            onChange={(e) => {
              onChangeAreaId?.(e.target.value)
              onChangeSurveyId?.('ALL')
            }}
            className="h-9 px-2.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#172B4D]"
          >
            <option value="ALL">All Areas</option>
            {areas.map((a) => (
              <option key={a.corridor_id} value={a.corridor_id}>
                {a.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter potholes by survey"
            value={selectedSurveyId}
            onChange={(e) => onChangeSurveyId?.(e.target.value)}
            className="h-9 px-2.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#172B4D] max-w-[210px]"
          >
            <option value="ALL">All Surveys</option>
            {surveys.map((s) => (
              <option key={s.inspection_id} value={s.inspection_id}>
                {s.name}
              </option>
            ))}
          </select>

          <label className="flex items-center gap-1.5 text-xs text-[#64748B] cursor-pointer mr-1">
            <input
              type="checkbox"
              checked={includeAllClasses}
              onChange={(e) => setIncludeAllClasses(e.target.checked)}
              className="accent-[#2563EB]"
            />
            <span>Show all classes</span>
          </label>

          <select
            aria-label="Select pothole detection"
            value={activeId ?? ''}
            onChange={(e) => onSelectDetectionId(e.target.value || null)}
            className="h-9 px-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] font-mono text-xs text-[#172B4D] min-w-[260px] focus:border-[#2563EB] focus:outline-none"
          >
            {catalog.map((item) => (
              <option key={item.detection_id} value={item.detection_id}>
                {item.detection_id} • {item.class_name} ({item.confidence != null ? `${Math.round(item.confidence * 100)}%` : '—'})
                {item.source_type === 'inspection' ? ' [Uploaded]' : ''}
              </option>
            ))}
          </select>

          {det && (
            <button
              type="button"
              onClick={() => onOpenInMap(det.detection_id)}
              className="h-9 px-3 rounded-md border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#2563EB] flex items-center gap-1.5"
            >
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Locate on Map</span>
            </button>
          )}
        </div>
      </div>

      <div className="p-6 flex flex-col gap-6 max-w-[1600px] w-full mx-auto">
        {loadingDetail && !det ? (
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-xs text-[#64748B]">
            Loading pothole detection evidence...
          </div>
        ) : det ? (
          <>
            {/* Row 1: Original Road Image + YOLO Evidence & Limitations */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
              <section className="xl:col-span-7 bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-[#172B4D] m-0">
                      Source Road Frame &amp; YOLOv8s Detection
                    </h2>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      {det.detection_id} • {det.model_version} • {det.image_width ?? 1280}×
                      {det.image_height ?? 720}
                    </span>
                  </div>

                  <div className="flex items-center bg-[#F1F5F9] p-0.5 rounded border border-[#E2E8F0] text-xs">
                    <button
                      type="button"
                      onClick={() => setImgViewMode('bbox')}
                      className={cx(
                        'px-2.5 py-1 rounded',
                        imgViewMode === 'bbox'
                          ? 'bg-white text-[#2563EB] font-semibold shadow-sm'
                          : 'text-[#64748B]'
                      )}
                    >
                      BBox Overlay
                    </button>
                    <button
                      type="button"
                      onClick={() => setImgViewMode('original')}
                      className={cx(
                        'px-2.5 py-1 rounded',
                        imgViewMode === 'original'
                          ? 'bg-white text-[#2563EB] font-semibold shadow-sm'
                          : 'text-[#64748B]'
                      )}
                    >
                      Clean Original
                    </button>
                  </div>
                </div>

                <div className="relative rounded-lg overflow-hidden border border-[#E2E8F0] bg-slate-950 aspect-video">
                  {det.original_url && (
                    <img
                      src={det.original_url}
                      alt={`Road frame for ${det.detection_id}`}
                      className="w-full h-full object-contain block"
                    />
                  )}
                  {imgViewMode === 'bbox' && bboxPct && (
                    <div
                      className="absolute border-2 pointer-events-none"
                      style={{
                        left: `${bboxPct.left}%`,
                        top: `${bboxPct.top}%`,
                        width: `${bboxPct.width}%`,
                        height: `${bboxPct.height}%`,
                        borderColor: classColor(det.class_name).hex,
                        backgroundColor: `${classColor(det.class_name).hex}22`,
                      }}
                    >
                      <span
                        className="absolute -top-5 left-0 px-1.5 py-0.5 rounded-sm font-mono text-[10px] font-bold text-white whitespace-nowrap"
                        style={{ backgroundColor: classColor(det.class_name).hex }}
                      >
                        {formatClassLabel(det.class_name)}{' '}
                        {det.confidence != null ? `${(det.confidence * 100).toFixed(1)}%` : ''}
                      </span>
                    </div>
                  )}
                </div>
              </section>

              <section className="xl:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col gap-4">
                <div className="flex items-start justify-between border-b border-[#E2E8F0] pb-3">
                  <div>
                    <span className="font-mono text-[10px] uppercase font-bold text-[#DC2626]">
                      Measured Telemetry &amp; Limitations
                    </span>
                    <h2 className="text-base font-bold text-[#172B4D] m-0 mt-0.5">
                      {formatClassLabel(det.class_name)}
                    </h2>
                  </div>
                  <span className="font-mono text-lg font-bold text-[#2563EB]">
                    {det.confidence != null ? `${(det.confidence * 100).toFixed(1)}%` : '—'}
                  </span>
                </div>

                <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3.5 text-xs flex flex-col gap-2 font-mono">
                  <div className="flex justify-between">
                    <span className="font-sans text-[#64748B]">BBox Extent (Image %)</span>
                    <span className="font-semibold text-[#172B4D]">
                      {det.area_ratio != null ? `${(det.area_ratio * 100).toFixed(3)}%` : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-sans text-[#64748B]">GPS Coordinates</span>
                    <span className="font-semibold text-[#172B4D]">
                      {det.gps_tagged && det.lat != null && det.lon != null
                        ? `${det.lat.toFixed(6)}, ${det.lon.toFixed(6)}`
                        : 'Not geotagged'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-sans text-[#64748B]">Road Segment</span>
                    <span className="font-semibold text-[#0891B2]">
                      {det.segment_id ?? 'Unmatched'}
                      {seg?.band ? ` (${bandStyle(seg.band).label})` : ''}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-sans text-[#64748B]">Timestamp</span>
                    <span className="text-[#172B4D]">{formatUtcToIst(det.captured_at)}</span>
                  </div>
                </div>

                <div className="p-3.5 bg-[#FFFBEB] border border-[#FDE68A] rounded-lg flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="text-[11px] text-[#92400E] leading-relaxed">
                    <strong>Confidence &amp; Sensor Limitation:</strong>{' '}
                    {detail.measurement_status.confidence_and_limitations}
                  </div>
                </div>

                <div className="bg-slate-50 border border-[#E2E8F0] rounded-lg p-3.5 text-xs">
                  <span className="font-semibold text-[#172B4D] block mb-1">
                    Active Volume Status
                  </span>
                  <div className="font-mono text-[#92400E] font-bold">
                    {simResult?.status_label ?? 'SIMULATED – USER-DEFINED DIMENSIONS'}
                  </div>
                  <p className="text-[11px] text-[#64748B] m-0 mt-1">
                    {simResult?.methodology ??
                      'Configure length, width, depth, and profile below to integrate volume.'}
                  </p>
                </div>
              </section>
            </div>

            {/* Row 2: Mode A — Interactive 3D Pothole Simulation & Numerical Integration */}
            <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col gap-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
                <div className="flex items-center gap-2.5">
                  <Box className="w-5 h-5 text-[#2563EB]" aria-hidden="true" />
                  <div>
                    <h2 className="text-base font-bold text-[#172B4D] m-0">
                      Mode A: Interactive 3D Cavity Simulation &amp; Numerical Volume Integration
                    </h2>
                    <p className="text-xs text-[#64748B] m-0">
                      Adjust cavity geometry parameters and compute surface integration in real
                      time.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 rounded bg-amber-50 border border-amber-300 font-mono text-[11px] font-bold text-[#92400E]">
                    SIMULATED – USER-DEFINED DIMENSIONS
                  </span>
                  <button
                    type="button"
                    onClick={handleSaveSimulation}
                    disabled={savingSim}
                    className="px-3.5 py-1.5 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{savingSim ? 'Saving...' : 'Save Simulation'}</span>
                  </button>
                </div>
              </div>

              {simBanner && (
                <div className="px-3.5 py-2 rounded bg-emerald-50 border border-emerald-200 text-xs font-mono text-[#166534]">
                  {simBanner}
                </div>
              )}

              {/* Simulation Controls + Metrics */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-4 flex flex-col gap-3.5 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-[#172B4D]">
                    <Sliders className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
                    <span>User-Defined Cavity Parameters</span>
                  </div>

                  <div>
                    <div className="flex justify-between mb-1">
                      <label htmlFor="sim-len" className="text-[#434655] font-medium">
                        Length (Longitudinal cm)
                      </label>
                      <span className="font-mono font-bold text-[#172B4D]">{lengthCm} cm</span>
                    </div>
                    <input
                      id="sim-len"
                      type="range"
                      min={15}
                      max={250}
                      step={1}
                      value={lengthCm}
                      onChange={(e) => setLengthCm(Number(e.target.value))}
                      className="w-full accent-[#2563EB]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between mb-1">
                      <label htmlFor="sim-wid" className="text-[#434655] font-medium">
                        Width (Transverse cm)
                      </label>
                      <span className="font-mono font-bold text-[#172B4D]">{widthCm} cm</span>
                    </div>
                    <input
                      id="sim-wid"
                      type="range"
                      min={15}
                      max={250}
                      step={1}
                      value={widthCm}
                      onChange={(e) => setWidthCm(Number(e.target.value))}
                      className="w-full accent-[#2563EB]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between mb-1">
                      <label htmlFor="sim-dep" className="text-[#434655] font-medium">
                        Maximum Depth (cm)
                      </label>
                      <span className="font-mono font-bold text-[#DC2626]">{maxDepthCm} cm</span>
                    </div>
                    <input
                      id="sim-dep"
                      type="range"
                      min={1}
                      max={40}
                      step={0.5}
                      value={maxDepthCm}
                      onChange={(e) => setMaxDepthCm(Number(e.target.value))}
                      className="w-full accent-[#DC2626]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <label
                        htmlFor="sim-shape"
                        className="block text-[10px] font-bold uppercase text-[#64748B] mb-1"
                      >
                        Surface Shape
                      </label>
                      <select
                        id="sim-shape"
                        value={surfaceShape}
                        onChange={(e) => setSurfaceShape(e.target.value as SurfaceShape)}
                        className="w-full h-9 px-2.5 rounded border border-[#E2E8F0] bg-white text-xs text-[#172B4D]"
                      >
                        <option value="elliptical">Elliptical</option>
                        <option value="circular">Circular</option>
                        <option value="irregular">Irregular</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="sim-profile"
                        className="block text-[10px] font-bold uppercase text-[#64748B] mb-1"
                      >
                        Pothole Profile
                      </label>
                      <select
                        id="sim-profile"
                        value={profileType}
                        onChange={(e) => setProfileType(e.target.value as ProfileType)}
                        className="w-full h-9 px-2.5 rounded border border-[#E2E8F0] bg-white text-xs text-[#172B4D]"
                      >
                        <option value="parabolic">Parabolic Bowl</option>
                        <option value="conical">Conical</option>
                        <option value="flat_bottom">Flat-Bottom Frustum</option>
                        <option value="irregular_bowl">Irregular Multi-Lobe</option>
                      </select>
                    </div>
                  </div>

                  {/* Simulated Metrics Summary */}
                  {simResult && (
                    <div className="mt-1 p-3 bg-white border border-amber-200 rounded-lg flex flex-col gap-1.5">
                      <span className="font-mono text-[10px] font-bold text-[#92400E] uppercase">
                        {simResult.status_label}
                      </span>
                      <div className="grid grid-cols-3 gap-2 pt-1 font-mono">
                        <div>
                          <span className="text-[10px] text-[#64748B] block">Volume (cm³)</span>
                          <strong className="text-sm text-[#172B4D]">
                            {simResult.metrics.volume_cm3.toLocaleString()}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[10px] text-[#64748B] block">Litres (L)</span>
                          <strong className="text-sm text-[#2563EB]">
                            {simResult.metrics.volume_liters.toFixed(2)} L
                          </strong>
                        </div>
                        <div>
                          <span className="text-[10px] text-[#64748B] block">Volume (m³)</span>
                          <strong className="text-sm text-[#172B4D]">
                            {simResult.metrics.volume_m3.toFixed(4)}
                          </strong>
                        </div>
                      </div>
                      <div className="flex justify-between pt-1.5 border-t border-[#F1F5F9] font-mono text-[10px] text-[#64748B]">
                        <span>Area: {simResult.metrics.surface_area_cm2.toFixed(0)} cm²</span>
                        <span>Mean Depth: {simResult.metrics.mean_depth_cm.toFixed(2)} cm</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* 3D Canvas */}
                <div className="lg:col-span-8 flex flex-col gap-4">
                  {simResult ? (
                    <PotholeThreeScene
                      xCoordsCm={simResult.mesh.x_coords_cm}
                      yCoordsCm={simResult.mesh.y_coords_cm}
                      depthGridCm={simResult.mesh.depth_grid_cm}
                      maxDepthCm={maxDepthCm}
                    />
                  ) : (
                    <div className="h-[360px] border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] flex items-center justify-center text-xs text-[#64748B]">
                      Generating 3D cavity mesh...
                    </div>
                  )}
                </div>
              </div>

              {/* Top-Down Heatmap & Side Cross-Section */}
              {simResult && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2 border-t border-[#F1F5F9]">
                  <DepthHeatmapCanvas
                    depthGridCm={simResult.mesh.depth_grid_cm}
                    maxDepthCm={maxDepthCm}
                    lengthCm={simResult.inputs.effective_length_cm}
                    widthCm={simResult.inputs.effective_width_cm}
                  />
                  <CrossSectionChart
                    pointsX={simResult.cross_sections.longitudinal_x}
                    pointsY={simResult.cross_sections.transverse_y}
                    maxDepthCm={maxDepthCm}
                    lengthCm={lengthCm}
                    widthCm={widthCm}
                  />
                </div>
              )}
            </section>

            {/* Row 3: Mode B (Experimental Monocular Depth) + Maintenance Intelligence */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-[#0891B2]" aria-hidden="true" />
                    <h2 className="text-base font-bold text-[#172B4D] m-0">
                      Mode B: Experimental Monocular Depth
                    </h2>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-slate-100 border border-[#CBD5E1] font-mono text-[10px] font-bold text-[#434655]">
                    RELATIVE ONLY • NO METRIC SCALE
                  </span>
                </div>

                <p className="text-xs text-[#64748B] m-0 leading-relaxed">
                  Evaluates optional pretrained monocular depth models (Depth Anything V2 / MiDaS)
                  separately from production YOLOv8s. Without camera intrinsics or metric scale
                  calibration, physical centimetres and volumes are intentionally withheld.
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Monocular depth model"
                    value={depthModel}
                    onChange={(e) =>
                      setDepthModel(e.target.value as 'depth_anything_v2_small' | 'midas_small')
                    }
                    className="h-9 px-3 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#172B4D]"
                  >
                    <option value="depth_anything_v2_small">Depth Anything V2 Small</option>
                    <option value="midas_small">MiDaS v2.1 Small</option>
                  </select>

                  <button
                    type="button"
                    onClick={handleRunExperimentalDepth}
                    disabled={runningDepth}
                    className="h-9 px-3.5 rounded bg-[#0891B2] hover:bg-[#0E7490] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {runningDepth ? 'Running Assessment...' : 'Run Experimental Assessment'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                  {detail.capabilities.models.map((m) => (
                    <div
                      key={m.id}
                      className="p-2.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] flex flex-col gap-1"
                    >
                      <span className="font-bold text-[#172B4D]">{m.name}</span>
                      <span className="text-[#64748B]">Backend: {m.backend}</span>
                      <span className={m.ready_offline ? 'text-[#16A34A]' : 'text-[#92400E]'}>
                        {m.ready_offline ? 'Cached & ready offline' : 'Weights / pkg not cached offline'}
                      </span>
                    </div>
                  ))}
                </div>

                {latestDepthResult && (
                  <div className="p-3.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] flex flex-col gap-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-[#172B4D]">
                        {latestDepthResult.status_label}
                      </span>
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-white border border-[#E2E8F0]">
                        {latestDepthResult.status}
                      </span>
                    </div>
                    {latestDepthResult.depth_map_url && (
                      <img
                        src={latestDepthResult.depth_map_url}
                        alt="Relative monocular depth map"
                        className="w-full max-h-52 object-contain rounded border border-[#E2E8F0] bg-slate-950"
                      />
                    )}
                    {latestDepthResult.rel_depth_mean != null && (
                      <div className="font-mono text-[11px] text-[#434655] flex justify-between">
                        <span>Rel Depth Mean: {latestDepthResult.rel_depth_mean}</span>
                        <span>BBox Contrast: {latestDepthResult.bbox_rel_depression ?? '—'}</span>
                      </div>
                    )}
                    <p className="text-[11px] text-[#92400E] m-0 leading-relaxed">
                      {latestDepthResult.limitations}
                    </p>
                  </div>
                )}
              </section>

              {/* Maintenance Intelligence */}
              <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col gap-4">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
                  <div className="flex items-center gap-2">
                    <Wrench className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
                    <h2 className="text-base font-bold text-[#172B4D] m-0">
                      Rule-Based Maintenance Intelligence
                    </h2>
                  </div>
                  {maintenance && (
                    <span
                      className={cx(
                        'px-2.5 py-0.5 rounded border font-mono text-[10px] font-bold uppercase',
                        maintenance.priority === 'high'
                          ? 'bg-red-50 border-red-200 text-[#DC2626]'
                          : maintenance.priority === 'moderate'
                          ? 'bg-orange-50 border-orange-200 text-[#9A3412]'
                          : 'bg-blue-50 border-blue-200 text-[#2563EB]'
                      )}
                    >
                      Priority: {maintenance.priority}
                    </span>
                  )}
                </div>

                {maintenance && (
                  <>
                    <div>
                      <h3 className="text-sm font-bold text-[#172B4D] m-0">
                        {maintenance.action_title}
                      </h3>
                      <p className="text-xs text-[#434655] m-0 mt-1 leading-relaxed">
                        {maintenance.rationale}
                      </p>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                        Recommended Engineering Steps
                      </span>
                      <ul className="m-0 pl-4 text-xs text-[#172B4D] flex flex-col gap-1">
                        {maintenance.recommended_steps.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-3 flex flex-col gap-1">
                      <span className="text-[10px] font-bold uppercase text-[#64748B]">
                        Rule Evidence Triggers
                      </span>
                      {maintenance.triggers.map((t, i) => (
                        <span key={i} className="font-mono text-[11px] text-[#434655]">
                          • {t}
                        </span>
                      ))}
                    </div>

                    {maintenance.simulated_material_note && (
                      <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded text-[11px] text-[#92400E] leading-relaxed">
                        {maintenance.simulated_material_note}
                      </div>
                    )}

                    <p className="text-[10px] text-[#64748B] m-0 mt-auto">
                      {maintenance.disclaimer}
                    </p>
                  </>
                )}
              </section>
            </div>

            {/* Saved Simulations History */}
            {detail.simulations.length > 0 && (
              <section className="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
                  <h3 className="text-sm font-bold text-[#172B4D] m-0">
                    Saved Simulation Records for {det.detection_id}
                  </h3>
                </div>
                <div className="overflow-x-auto rounded border border-[#E2E8F0]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[10px] font-semibold uppercase text-[#64748B]">
                        <th className="py-2 px-3">Simulation ID</th>
                        <th className="py-2 px-3">Dimensions (L×W×D cm)</th>
                        <th className="py-2 px-3">Shape / Profile</th>
                        <th className="py-2 px-3">Volume</th>
                        <th className="py-2 px-3">Provenance Label</th>
                        <th className="py-2 px-3">Created</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9] font-mono text-[11px]">
                      {detail.simulations.map((s) => (
                        <tr key={s.simulation_id}>
                          <td className="py-2 px-3 font-bold text-[#172B4D]">{s.simulation_id}</td>
                          <td className="py-2 px-3">
                            {s.length_cm} × {s.width_cm} × {s.max_depth_cm} cm
                          </td>
                          <td className="py-2 px-3 font-sans">
                            {s.surface_shape} / {s.profile_type}
                          </td>
                          <td className="py-2 px-3 font-bold text-[#2563EB]">
                            {s.volume_liters.toFixed(2)} L ({s.volume_cm3.toFixed(0)} cm³)
                          </td>
                          <td className="py-2 px-3 text-[#92400E]">{s.status_label}</td>
                          <td className="py-2 px-3 text-[#64748B]">
                            {formatUtcToIst(s.created_at)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        ) : (
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-xs text-[#64748B] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#D97706]" aria-hidden="true" />
            <span>
              No pothole detections found. Upload an image/video in Road Inspection or toggle
              &ldquo;Show all classes&rdquo; to inspect other defects.
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
