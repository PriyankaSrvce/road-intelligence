import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Box,
  Camera,
  CheckCircle2,
  Cpu,
  Layers,
  MapPin,
  Ruler,
  ShieldAlert,
  Sliders,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react'
import PotholeThreeScene from '../components/PotholeThreeScene'
import {
  calibrateCheckerboard,
  calibrateManual,
  calibrateReferenceMarker,
  deleteCalibration,
  getCalibrations,
  getFieldGisScope,
  getPotholeCatalog,
  getPotholeDetail,
  reconstructPothole,
  uploadAndAnalyzePothole,
} from '../services/api'
import {
  bandStyle,
  classColor,
  cx,
  formatClassLabel,
  formatUtcToIst,
} from '../lib/utils'
import type {
  CameraCalibration,
  CorridorOption,
  GisScopeSurveyOption,
  PotholeCatalogItem,
  PotholeDetailResponse,
  PotholeReconstructResponse,
  PotholeReconstructionResult,
  PotholeSeverityAssessment,
  PotholeUploadAnalyzeResponse,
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
  zGrid,
  maxDepth,
  spanX,
  spanY,
  xyUnit,
  zUnit,
}: {
  zGrid: number[][]
  maxDepth: number
  spanX: number
  spanY: number
  xyUnit: 'px' | 'cm'
  zUnit: 'rel' | 'cm'
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !zGrid.length) return
    const ny = zGrid.length
    const nx = zGrid[0]?.length || 0
    if (!nx) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const imgData = ctx.createImageData(nx, ny)
    const safeMax = maxDepth > 0 ? maxDepth : 1
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const d = zGrid[iy][ix] ?? 0
        const r = Math.min(Math.max(d / safeMax, 0), 1)
        let red = 100
        let green = 116
        let blue = 139
        if (r > 0.02) {
          if (r < 0.45) {
            const t = r / 0.45
            red = Math.round(56 + t * (245 - 56))
            green = Math.round(189 + t * (158 - 189))
            blue = Math.round(248 + t * (11 - 248))
          } else {
            const t = (r - 0.45) / 0.55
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
  }, [zGrid, maxDepth])

  return (
    <div className="flex flex-col gap-2">
      <div className="relative rounded border border-[#E2E8F0] overflow-hidden bg-slate-900">
        <canvas ref={canvasRef} width={360} height={210} className="w-full h-44 block" />
        <div className="absolute bottom-2 left-2 px-2 py-0.5 bg-slate-950/85 text-white font-mono text-[10px] rounded">
          Cavity Residual Heatmap ({spanX.toFixed(1)} × {spanY.toFixed(1)} {xyUnit})
        </div>
      </div>
      <div className="flex items-center justify-between font-mono text-[10px] text-[#64748B]">
        <span>0.0 {zUnit} (Road Plane)</span>
        <div className="h-2 flex-1 mx-3 rounded bg-gradient-to-r from-[#38BDF8] via-[#F59E0B] to-[#DC2626]" />
        <span>
          {maxDepth.toFixed(zUnit === 'cm' ? 2 : 4)} {zUnit} (Max)
        </span>
      </div>
    </div>
  )
}

function CrossSectionChart({
  pointsX,
  pointsY,
  maxDepth,
  xyUnit,
  zUnit,
}: {
  pointsX: Array<{ pos: number; depth: number }>
  pointsY: Array<{ pos: number; depth: number }>
  maxDepth: number
  xyUnit: 'px' | 'cm'
  zUnit: 'rel' | 'cm'
}) {
  const [axis, setAxis] = useState<'x' | 'y'>('x')
  const pts = axis === 'x' ? pointsX : pointsY

  const W = 420
  const H = 176
  const padL = 42
  const padR = 14
  const padT = 18
  const padB = 28

  const safeDepth = maxDepth > 0 ? maxDepth : 0.05
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const minPos = pts.length ? pts[0].pos : -1
  const maxPos = pts.length ? pts[pts.length - 1].pos : 1
  const span = Math.max(maxPos - minPos, 1)

  const pathD = useMemo(() => {
    if (!pts.length) return ''
    return pts
      .map((p, idx) => {
        const xNorm = (p.pos - minPos) / span
        const px = padL + xNorm * plotW
        const py = padT + Math.min(1, Math.max(0, p.depth / safeDepth)) * plotH
        return `${idx === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)}`
      })
      .join(' ')
  }, [pts, minPos, span, safeDepth, plotW, plotH])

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

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-44 bg-[#F8FAFC] rounded border border-[#E2E8F0]">
        <line x1={padL} y1={padT} x2={padL + plotW} y2={padT} stroke="#64748B" strokeDasharray="4 3" />
        <line x1={padL} y1={padT + plotH * 0.5} x2={padL + plotW} y2={padT + plotH * 0.5} stroke="#E2E8F0" />
        <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="#CBD5E1" />
        {areaD && <path d={areaD} fill="rgba(220, 38, 38, 0.14)" />}
        {pathD && <path d={pathD} fill="none" stroke="#DC2626" strokeWidth={2.2} />}
        <text x={6} y={padT + 4} className="fill-[#64748B] text-[9px] font-mono">
          0
        </text>
        <text x={6} y={padT + plotH} className="fill-[#DC2626] text-[9px] font-mono">
          {maxDepth.toFixed(zUnit === 'cm' ? 1 : 3)}
        </text>
        <text x={padL} y={H - 8} className="fill-[#64748B] text-[9px] font-mono">
          {minPos.toFixed(1)} {xyUnit}
        </text>
        <text x={padL + plotW / 2 - 14} y={H - 8} className="fill-[#64748B] text-[9px] font-mono">
          0 {xyUnit}
        </text>
        <text x={padL + plotW - 42} y={H - 8} className="fill-[#64748B] text-[9px] font-mono">
          +{maxPos.toFixed(1)} {xyUnit}
        </text>
      </svg>
    </div>
  )
}

function severityBadgeClass(level: string | undefined): string {
  if (level === 'critical') return 'bg-red-50 text-red-700 border-red-200'
  if (level === 'high') return 'bg-orange-50 text-orange-700 border-orange-200'
  if (level === 'moderate') return 'bg-amber-50 text-amber-800 border-amber-200'
  if (level === 'low') return 'bg-emerald-50 text-emerald-700 border-emerald-200'
  return 'bg-slate-100 text-slate-700 border-slate-200'
}

export default function PotholeIntelligence({
  selectedDetectionId,
  onSelectDetectionId,
  onOpenInMap,
  selectedAreaId = 'all',
  selectedSurveyId = 'all',
  onChangeAreaId,
  onChangeSurveyId,
}: PotholeIntelligenceProps) {
  const [catalog, setCatalog] = useState<PotholeCatalogItem[]>([])
  const [areaOptions, setAreaOptions] = useState<CorridorOption[]>([])
  const [surveyOptions, setSurveyOptions] = useState<GisScopeSurveyOption[]>([])
  const [detail, setDetail] = useState<PotholeDetailResponse | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [imageTab, setImageTab] = useState<'sbs' | 'seg' | 'annotated' | 'original'>('sbs')

  // Calibrations
  const [calibrations, setCalibrations] = useState<CameraCalibration[]>([])
  const [activeCalibrationId, setActiveCalibrationId] = useState<string>('')
  const [showCalibrationPanel, setShowCalibrationPanel] = useState(false)
  const [calTab, setCalTab] = useState<'reference' | 'checkerboard' | 'manual'>('reference')
  const [calSaving, setCalSaving] = useState(false)
  const [calMessage, setCalMessage] = useState<string | null>(null)
  const [calError, setCalError] = useState<string | null>(null)

  // Calibration form states
  const [refName, setRefName] = useState('A4 Road Reference Target')
  const [refWidthCm, setRefWidthCm] = useState(29.7)
  const [refPixelWidth, setRefPixelWidth] = useState(148)
  const [refDepthScaleCm, setRefDepthScaleCm] = useState<string>('')

  const [cbName, setCbName] = useState('Dashcam 9x6 Checkerboard')
  const [cbCols, setCbCols] = useState(9)
  const [cbRows, setCbRows] = useState(6)
  const [cbSquareCm, setCbSquareCm] = useState(2.5)
  const [cbFiles, setCbFiles] = useState<File[]>([])

  const [manName, setManName] = useState('Manual Dashcam Profile')
  const [manFx, setManFx] = useState(950)
  const [manFy, setManFy] = useState(950)
  const [manCx, setManCx] = useState(640)
  const [manCy, setManCy] = useState(360)
  const [manCmPerPx, setManCmPerPx] = useState<string>('')
  const [manDepthScaleCm, setManDepthScaleCm] = useState<string>('')

  // Reconstruction state (for survey detection OR direct upload)
  const [preferredModel, setPreferredModel] = useState<'depth_anything_v2_small' | 'midas_small'>(
    'depth_anything_v2_small'
  )
  const [reconLoading, setReconLoading] = useState(false)
  const [reconError, setReconError] = useState<string | null>(null)
  const [reconData, setReconData] = useState<PotholeReconstructResponse | null>(null)

  // Direct image upload state
  const [uploadLoading, setUploadLoading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [uploadResult, setUploadResult] = useState<PotholeUploadAnalyzeResponse | null>(null)
  const uploadInputRef = useRef<HTMLInputElement>(null)

  const refreshCalibrations = async () => {
    try {
      const res = await getCalibrations()
      setCalibrations(res.items || [])
    } catch {
      // keep existing
    }
  }

  // Load area/survey scopes + calibrations
  useEffect(() => {
    getFieldGisScope({
      corridor_id: selectedAreaId,
      inspection_id: selectedSurveyId,
    })
      .then((scope) => {
        setAreaOptions(scope.areas || [])
        setSurveyOptions(scope.surveys || [])
      })
      .catch(() => {})
    refreshCalibrations()
  }, [selectedAreaId, selectedSurveyId])

  // Load pothole catalog
  useEffect(() => {
    getPotholeCatalog({
      corridor_id: selectedAreaId !== 'all' ? selectedAreaId : undefined,
      inspection_id: selectedSurveyId !== 'all' ? selectedSurveyId : undefined,
      limit: 200,
    }).then((res) => {
      const items = res.items || []
      setCatalog(items)
      const currentValid = selectedDetectionId && items.some((it) => it.detection_id === selectedDetectionId)
      if (!currentValid) {
        const firstPothole = items.find((it) => it.class_name === 'pothole') || items[0]
        if (firstPothole) {
          onSelectDetectionId(firstPothole.detection_id)
        } else {
          onSelectDetectionId(null)
        }
      }
    })
  }, [selectedDetectionId, selectedAreaId, selectedSurveyId, onSelectDetectionId])

  // Fetch detection detail & automatically run/restore 3D reconstruction
  useEffect(() => {
    if (!selectedDetectionId) {
      setDetail(null)
      return
    }
    let cancelled = false
    setLoadingDetail(true)
    setReconError(null)
    getPotholeDetail(selectedDetectionId)
      .then((res) => {
        if (cancelled) return
        setDetail(res)
        if (res.calibrations) {
          setCalibrations(res.calibrations)
        }
        // Clear stale upload override when user picks a survey detection
        setUploadResult(null)
        setReconData(null)
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedDetectionId])

  const handleRunReconstruction = async () => {
    if (!selectedDetectionId) return
    setReconLoading(true)
    setReconError(null)
    try {
      const res = await reconstructPothole(selectedDetectionId, {
        preferred_model: preferredModel,
        calibration_id: activeCalibrationId || null,
        mesh_resolution: 44,
      })
      setReconData(res)
      setUploadResult(null)
      setImageTab('sbs')
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        '3D reconstruction failed for this detection.'
      setReconError(msg)
    } finally {
      setReconLoading(false)
    }
  }

  const handleUploadImage = async (file: File) => {
    setUploadLoading(true)
    setUploadError(null)
    try {
      const res = await uploadAndAnalyzePothole({
        image: file,
        preferredModel,
        calibrationId: activeCalibrationId || null,
        meshResolution: 44,
      })
      setUploadResult(res)
      setReconData(null)
      setImageTab(res.side_by_side_url ? 'sbs' : 'annotated')
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Failed to analyze uploaded road image.'
      setUploadError(msg)
    } finally {
      setUploadLoading(false)
    }
  }

  const handleSaveReferenceCalibration = async () => {
    setCalSaving(true)
    setCalError(null)
    setCalMessage(null)
    try {
      const created = await calibrateReferenceMarker({
        name: refName,
        ref_width_cm: refWidthCm,
        ref_pixel_width: refPixelWidth,
        depth_scale_cm: refDepthScaleCm ? Number(refDepthScaleCm) : null,
      })
      await refreshCalibrations()
      setActiveCalibrationId(created.calibration_id)
      setCalMessage(`Saved reference calibration "${created.name}" (${created.cm_per_px} cm/px).`)
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Reference marker calibration failed.'
      setCalError(msg)
    } finally {
      setCalSaving(false)
    }
  }

  const handleSaveCheckerboardCalibration = async () => {
    if (!cbFiles.length) {
      setCalError('Select one or more checkerboard images first.')
      return
    }
    setCalSaving(true)
    setCalError(null)
    setCalMessage(null)
    try {
      const created = await calibrateCheckerboard({
        name: cbName,
        cols: cbCols,
        rows: cbRows,
        squareSizeCm: cbSquareCm,
        files: cbFiles,
      })
      await refreshCalibrations()
      setActiveCalibrationId(created.calibration_id)
      setCalMessage(
        `Checkerboard calibrated (${created.reprojection_error_px} px RMS).`
      )
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Checkerboard calibration failed.'
      setCalError(msg)
    } finally {
      setCalSaving(false)
    }
  }

  const handleSaveManualCalibration = async () => {
    setCalSaving(true)
    setCalError(null)
    setCalMessage(null)
    try {
      const created = await calibrateManual({
        name: manName,
        fx: manFx,
        fy: manFy,
        cx: manCx,
        cy: manCy,
        cm_per_px: manCmPerPx ? Number(manCmPerPx) : null,
        depth_scale_cm: manDepthScaleCm ? Number(manDepthScaleCm) : null,
      })
      await refreshCalibrations()
      setActiveCalibrationId(created.calibration_id)
      setCalMessage(`Saved manual calibration "${created.name}".`)
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Manual calibration failed.'
      setCalError(msg)
    } finally {
      setCalSaving(false)
    }
  }

  const handleDeleteCalibration = async (id: string) => {
    try {
      await deleteCalibration(id)
      if (activeCalibrationId === id) setActiveCalibrationId('')
      await refreshCalibrations()
    } catch {
      // ignore
    }
  }

  const activeCalibration = useMemo(
    () => calibrations.find((c) => c.calibration_id === activeCalibrationId) || null,
    [calibrations, activeCalibrationId]
  )

  const activeRecon: PotholeReconstructionResult | null =
    uploadResult?.reconstruction || reconData?.reconstruction || null
  const activeSeverity: PotholeSeverityAssessment | null =
    uploadResult?.severity || reconData?.severity || null

  const activeSbsUrl = uploadResult?.side_by_side_url || reconData?.side_by_side_url || null
  const activeSegUrl = uploadResult?.seg_overlay_url || reconData?.seg_overlay_url || null
  const activeAnnotatedUrl =
    uploadResult?.yolo.annotated_image_url || detail?.detection.annotated_url || null
  const activeOriginalUrl =
    uploadResult?.image_url || detail?.detection.original_url || null

  const displayedImageUrl =
    imageTab === 'sbs'
      ? activeSbsUrl || activeAnnotatedUrl || activeOriginalUrl
      : imageTab === 'seg'
        ? activeSegUrl || activeAnnotatedUrl
        : imageTab === 'annotated'
          ? activeAnnotatedUrl || activeOriginalUrl
          : activeOriginalUrl || activeAnnotatedUrl

  const activeClassName =
    uploadResult?.selected_detection?.class_name || detail?.detection.class_name || 'pothole'
  const activeConfidence =
    uploadResult?.selected_detection?.confidence ?? detail?.detection.confidence ?? null
  const activeBbox =
    uploadResult?.selected_detection?.bbox ||
    (detail?.detection &&
    detail.detection.x_min !== null &&
    detail.detection.y_min !== null &&
    detail.detection.x_max !== null &&
    detail.detection.y_max !== null
      ? {
          x_min: detail.detection.x_min,
          y_min: detail.detection.y_min,
          x_max: detail.detection.x_max,
          y_max: detail.detection.y_max,
        }
      : null)

  const geom = activeRecon?.geometry
  const maxGridDepth =
    geom?.z_unit === 'cm' ? geom.max_depth_cm ?? 0.05 : geom?.max_rel_depth ?? 0.05
  const spanX =
    geom?.xy_unit === 'cm' && geom.length_cm !== null ? geom.length_cm : geom?.span_x_px ?? 100
  const spanY =
    geom?.xy_unit === 'cm' && geom.width_cm !== null ? geom.width_cm : geom?.span_y_px ?? 80

  return (
    <div className="p-4 lg:p-6 flex flex-col gap-5">
      {/* Header & Selection Bar */}
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Box className="w-4 h-4 text-[#2563EB]" />
              <h1 className="text-base font-bold text-[#172B4D]">
                Pothole Intelligence — Monocular 3D Reconstruction & Severity Workspace
              </h1>
            </div>
            <p className="text-xs text-[#64748B] mt-0.5">
              Real-image YOLOv8s detection, GrabCut segmentation, Depth Anything V2 Small surface
              reconstruction, OpenCV camera calibration, and geometry-based severity grading.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={uploadInputRef}
              type="file"
              accept="image/jpeg,image/png,image/jpg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) handleUploadImage(f)
                e.currentTarget.value = ''
              }}
            />
            <button
              type="button"
              onClick={() => uploadInputRef.current?.click()}
              disabled={uploadLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#0891B2] hover:bg-cyan-700 disabled:opacity-60 text-white text-xs font-semibold"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploadLoading ? 'Analyzing Image...' : 'Upload Road Image'}
            </button>

            <button
              type="button"
              onClick={() => setShowCalibrationPanel((v) => !v)}
              className={cx(
                'inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-semibold',
                activeCalibration?.metric_scale_validated
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-white border-[#CBD5E1] text-[#172B4D] hover:bg-slate-50'
              )}
            >
              <Camera className="w-3.5 h-3.5" />
              {activeCalibration
                ? `Calibrated: ${activeCalibration.name}`
                : 'Camera Calibration'}
            </button>

            {detail?.detection && !uploadResult && (
              <button
                type="button"
                onClick={() => onOpenInMap(detail.detection.detection_id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#2563EB] bg-blue-50 text-[#2563EB] hover:bg-blue-100 text-xs font-semibold"
              >
                <MapPin className="w-3.5 h-3.5" />
                Open in GIS Map
              </button>
            )}
          </div>
        </div>

        {/* Area / Survey / Detection Filter Row */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E2E8F0]">
          <select
            value={selectedAreaId}
            onChange={(e) => {
              onChangeAreaId?.(e.target.value)
              onChangeSurveyId?.('all')
            }}
            className="text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded px-2.5 py-1.5 text-[#172B4D] font-medium"
          >
            <option value="all">All Survey Areas</option>
            {areaOptions.map((area) => (
              <option key={area.corridor_id} value={area.corridor_id}>
                {area.name}
              </option>
            ))}
          </select>

          <select
            value={selectedSurveyId}
            onChange={(e) => onChangeSurveyId?.(e.target.value)}
            className="text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded px-2.5 py-1.5 text-[#172B4D] font-medium max-w-[220px]"
          >
            <option value="all">All Surveys</option>
            {surveyOptions.map((sv) => (
              <option key={sv.inspection_id} value={sv.inspection_id}>
                {sv.name} ({sv.total_detections})
              </option>
            ))}
          </select>

          <select
            value={selectedDetectionId || ''}
            onChange={(e) => onSelectDetectionId(e.target.value || null)}
            className="text-xs font-mono bg-[#F8FAFC] border border-[#CBD5E1] rounded px-2.5 py-1.5 text-[#172B4D] min-w-[260px]"
          >
            {catalog.map((item) => (
              <option key={item.detection_id} value={item.detection_id}>
                {item.detection_id} • {formatClassLabel(item.class_name)} (
                {((item.confidence ?? 0) * 100).toFixed(1)}%)
              </option>
            ))}
          </select>

          <select
            value={activeCalibrationId}
            onChange={(e) => setActiveCalibrationId(e.target.value)}
            className="text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded px-2.5 py-1.5 text-[#172B4D]"
          >
            <option value="">Uncalibrated Monocular RGB (Relative Only)</option>
            {calibrations.map((c) => (
              <option key={c.calibration_id} value={c.calibration_id}>
                {c.name} ({c.metric_scale_validated ? 'Metric Scale' : 'Intrinsics Only'})
              </option>
            ))}
          </select>

          <select
            value={preferredModel}
            onChange={(e) =>
              setPreferredModel(e.target.value as 'depth_anything_v2_small' | 'midas_small')
            }
            className="text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded px-2.5 py-1.5 text-[#172B4D]"
          >
            <option value="depth_anything_v2_small">Depth Anything V2 Small (Offline)</option>
            <option value="midas_small">MiDaS Small</option>
          </select>

          <button
            type="button"
            onClick={handleRunReconstruction}
            disabled={reconLoading || !selectedDetectionId}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold"
          >
            <Cpu className="w-3.5 h-3.5" />
            {reconLoading ? 'Reconstructing 3D...' : 'Run 3D Reconstruction'}
          </button>
        </div>

        {(uploadError || reconError) && (
          <div className="p-2.5 rounded border border-red-200 bg-red-50 text-xs text-red-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{uploadError || reconError}</span>
          </div>
        )}
      </div>

      {/* Expandable OpenCV Camera Calibration Panel */}
      {showCalibrationPanel && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2">
            <div className="flex items-center gap-2">
              <Ruler className="w-4 h-4 text-[#2563EB]" />
              <h2 className="text-sm font-bold text-[#172B4D]">
                OpenCV Camera & Metric Scale Calibration
              </h2>
            </div>
            <div className="flex items-center bg-[#F1F5F9] p-0.5 rounded border border-[#E2E8F0] text-xs">
              {(
                [
                  ['reference', 'Reference Marker'],
                  ['checkerboard', 'Checkerboard Intrinsics'],
                  ['manual', 'Manual Intrinsics'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setCalTab(id)}
                  className={cx(
                    'px-2.5 py-1 rounded font-medium',
                    calTab === id ? 'bg-white text-[#2563EB] shadow-sm' : 'text-[#64748B]'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 flex flex-col gap-3">
              {calTab === 'reference' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="sm:col-span-2">
                    <label className="text-[#64748B] font-medium block mb-1">Profile Name</label>
                    <input
                      type="text"
                      value={refName}
                      onChange={(e) => setRefName(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="text-[#64748B] font-medium block mb-1">
                      Reference Width (cm)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      value={refWidthCm}
                      onChange={(e) => setRefWidthCm(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 border border-[#CBD5E1] rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[#64748B] font-medium block mb-1">
                      Measured Pixel Width (px)
                    </label>
                    <input
                      type="number"
                      step="1"
                      value={refPixelWidth}
                      onChange={(e) => setRefPixelWidth(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 border border-[#CBD5E1] rounded font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-[#64748B] font-medium block mb-1">
                      Optional Vertical Depth Scale (cm per unit rel-depth)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="Leave blank unless calibrated against physical depth gauge"
                      value={refDepthScaleCm}
                      onChange={(e) => setRefDepthScaleCm(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-[#CBD5E1] rounded font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2 flex justify-end">
                    <button
                      type="button"
                      onClick={handleSaveReferenceCalibration}
                      disabled={calSaving}
                      className="px-3 py-1.5 rounded bg-[#2563EB] text-white font-semibold"
                    >
                      {calSaving ? 'Saving...' : 'Compute & Save Reference Scale'}
                    </button>
                  </div>
                </div>
              )}

              {calTab === 'checkerboard' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="sm:col-span-3">
                    <label className="text-[#64748B] font-medium block mb-1">Profile Name</label>
                    <input
                      type="text"
                      value={cbName}
                      onChange={(e) => setCbName(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="text-[#64748B] font-medium block mb-1">Inner Cols</label>
                    <input
                      type="number"
                      value={cbCols}
                      onChange={(e) => setCbCols(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 border border-[#CBD5E1] rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[#64748B] font-medium block mb-1">Inner Rows</label>
                    <input
                      type="number"
                      value={cbRows}
                      onChange={(e) => setCbRows(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 border border-[#CBD5E1] rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[#64748B] font-medium block mb-1">Square (cm)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={cbSquareCm}
                      onChange={(e) => setCbSquareCm(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 border border-[#CBD5E1] rounded font-mono"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="text-[#64748B] font-medium block mb-1">
                      Checkerboard Images (PNG/JPG)
                    </label>
                    <input
                      type="file"
                      multiple
                      accept="image/*"
                      onChange={(e) => setCbFiles(Array.from(e.target.files || []))}
                      className="w-full text-xs"
                    />
                  </div>
                  <div className="sm:col-span-3 flex justify-end">
                    <button
                      type="button"
                      onClick={handleSaveCheckerboardCalibration}
                      disabled={calSaving}
                      className="px-3 py-1.5 rounded bg-[#2563EB] text-white font-semibold"
                    >
                      {calSaving ? 'Calibrating...' : 'Run OpenCV Checkerboard Calibration'}
                    </button>
                  </div>
                </div>
              )}

              {calTab === 'manual' && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="col-span-2 sm:col-span-4">
                    <label className="text-[#64748B] font-medium block mb-1">Profile Name</label>
                    <input
                      type="text"
                      value={manName}
                      onChange={(e) => setManName(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="text-[#64748B] font-medium block mb-1">fx</label>
                    <input
                      type="number"
                      value={manFx}
                      onChange={(e) => setManFx(Number(e.target.value))}
                      className="w-full px-2 py-1 border border-[#CBD5E1] rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[#64748B] font-medium block mb-1">fy</label>
                    <input
                      type="number"
                      value={manFy}
                      onChange={(e) => setManFy(Number(e.target.value))}
                      className="w-full px-2 py-1 border border-[#CBD5E1] rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[#64748B] font-medium block mb-1">cx</label>
                    <input
                      type="number"
                      value={manCx}
                      onChange={(e) => setManCx(Number(e.target.value))}
                      className="w-full px-2 py-1 border border-[#CBD5E1] rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[#64748B] font-medium block mb-1">cy</label>
                    <input
                      type="number"
                      value={manCy}
                      onChange={(e) => setManCy(Number(e.target.value))}
                      className="w-full px-2 py-1 border border-[#CBD5E1] rounded font-mono"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="text-[#64748B] font-medium block mb-1">
                      cm / px (optional)
                    </label>
                    <input
                      type="number"
                      step="0.001"
                      value={manCmPerPx}
                      onChange={(e) => setManCmPerPx(e.target.value)}
                      className="w-full px-2 py-1 border border-[#CBD5E1] rounded font-mono"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="text-[#64748B] font-medium block mb-1">
                      Depth scale cm (optional)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      value={manDepthScaleCm}
                      onChange={(e) => setManDepthScaleCm(e.target.value)}
                      className="w-full px-2 py-1 border border-[#CBD5E1] rounded font-mono"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-4 flex justify-end">
                    <button
                      type="button"
                      onClick={handleSaveManualCalibration}
                      disabled={calSaving}
                      className="px-3 py-1.5 rounded bg-[#2563EB] text-white font-semibold"
                    >
                      {calSaving ? 'Saving...' : 'Save Manual Calibration'}
                    </button>
                  </div>
                </div>
              )}

              {calMessage && (
                <div className="p-2 rounded bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  {calMessage}
                </div>
              )}
              {calError && (
                <div className="p-2 rounded bg-red-50 border border-red-200 text-xs text-red-700">
                  {calError}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 border-t lg:border-t-0 lg:border-l border-[#E2E8F0] pt-3 lg:pt-0 lg:pl-4">
              <h3 className="text-xs font-semibold text-[#172B4D] mb-2">
                Saved Calibration Profiles ({calibrations.length})
              </h3>
              {calibrations.length === 0 ? (
                <p className="text-xs text-[#64748B]">
                  No camera calibrations saved yet. Uncalibrated mode reports relative depth only.
                </p>
              ) : (
                <div className="flex flex-col gap-2 max-h-48 overflow-y-auto">
                  {calibrations.map((c) => (
                    <div
                      key={c.calibration_id}
                      className={cx(
                        'p-2 rounded border text-xs flex items-start justify-between gap-2',
                        activeCalibrationId === c.calibration_id
                          ? 'bg-blue-50 border-[#2563EB]'
                          : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveCalibrationId(c.calibration_id)}
                        className="text-left flex-1"
                      >
                        <div className="font-semibold text-[#172B4D]">{c.name}</div>
                        <div className="font-mono text-[10px] text-[#64748B]">
                          {c.method} • {c.cm_per_px ? `${c.cm_per_px} cm/px` : 'intrinsics only'}
                          {c.uncertainty_pct ? ` • ±${c.uncertainty_pct}%` : ''}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCalibration(c.calibration_id)}
                        className="text-[#64748B] hover:text-red-600 p-1"
                        title="Delete calibration"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main 2-Column Engineering Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* LEFT COLUMN: Imagery + Geometry + Calibration Status */}
        <div className="xl:col-span-5 flex flex-col gap-4">
          {/* RGB / Segmentation / Side-by-Side Depth Viewer */}
          <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: classColor(activeClassName).hex }}
                />
                <span className="text-xs font-bold text-[#172B4D]">
                  {uploadResult
                    ? `Uploaded Image (${uploadResult.yolo.detection_count} YOLO detections)`
                    : detail?.detection.detection_id || 'Detection Imagery'}
                </span>
              </div>

              <div className="flex items-center bg-[#F1F5F9] p-0.5 rounded border border-[#E2E8F0] text-[10px]">
                {(
                  [
                    ['sbs', 'RGB + Depth'],
                    ['seg', 'Mask'],
                    ['annotated', 'YOLO Box'],
                    ['original', 'RGB'],
                  ] as const
                ).map(([tab, label]) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setImageTab(tab)}
                    className={cx(
                      'px-2 py-0.5 rounded',
                      imageTab === tab
                        ? 'bg-white text-[#2563EB] font-semibold shadow-sm'
                        : 'text-[#64748B]'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-3 bg-slate-950">
              {loadingDetail || uploadLoading || reconLoading ? (
                <div className="h-56 flex items-center justify-center text-xs text-slate-300 font-mono">
                  {uploadLoading
                    ? 'Running YOLOv8s + GrabCut + Depth Anything V2...'
                    : reconLoading
                      ? 'Reconstructing 3D pothole surface...'
                      : 'Loading detection imagery...'}
                </div>
              ) : displayedImageUrl ? (
                <img
                  src={displayedImageUrl}
                  alt="Road inspection pothole analysis"
                  className="w-full h-56 object-contain rounded"
                />
              ) : (
                <div className="h-56 flex items-center justify-center text-xs text-slate-400">
                  Run 3D Reconstruction or upload a road image to view depth & segmentation overlays.
                </div>
              )}
            </div>

            <div className="px-4 py-3 grid grid-cols-2 gap-2 text-xs border-t border-[#E2E8F0] bg-[#F8FAFC]">
              <div>
                <span className="text-[#64748B]">Defect Class:</span>{' '}
                <span className="font-semibold text-[#172B4D]">
                  {formatClassLabel(activeClassName)}
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">YOLO Confidence:</span>{' '}
                <span className="font-mono font-semibold text-[#172B4D]">
                  {activeConfidence !== null ? `${(activeConfidence * 100).toFixed(1)}%` : 'N/A'}
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">Bounding Box:</span>{' '}
                <span className="font-mono text-[#172B4D]">
                  {activeBbox
                    ? `${Math.round(activeBbox.x_max - activeBbox.x_min)} × ${Math.round(
                        activeBbox.y_max - activeBbox.y_min
                      )} px`
                    : 'N/A'}
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">Timestamp:</span>{' '}
                <span className="font-mono text-[#172B4D]">
                  {detail?.detection.captured_at
                    ? formatUtcToIst(detail.detection.captured_at)
                    : 'Uploaded frame'}
                </span>
              </div>
            </div>
          </div>

          {/* Geometry Statistics & Physical vs Experimental Gating */}
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-[#2563EB]" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#172B4D]">
                  Extracted Pothole Geometry
                </h2>
              </div>
              <span
                className={cx(
                  'font-mono text-[10px] px-2 py-0.5 rounded border font-semibold',
                  activeRecon?.metric_calibrated
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-200 text-[#92400E]'
                )}
              >
                {activeRecon?.metric_calibrated
                  ? 'CALIBRATED METRIC'
                  : 'EXPERIMENTAL RELATIVE'}
              </span>
            </div>

            {activeRecon ? (
              <>
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="p-2.5 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="text-[11px] text-[#64748B]">Segmented Area</div>
                    <div className="font-mono font-bold text-[#172B4D] mt-0.5">
                      {activeRecon.geometry.surface_area_px.toLocaleString()} px²
                    </div>
                    <div className="font-mono text-[10px] text-[#64748B]">
                      {activeRecon.geometry.surface_area_cm2 !== null
                        ? `${activeRecon.geometry.surface_area_cm2.toFixed(1)} cm²`
                        : 'cm² unavailable (uncalibrated)'}
                    </div>
                  </div>

                  <div className="p-2.5 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="text-[11px] text-[#64748B]">Max Cavity Depth</div>
                    <div className="font-mono font-bold text-[#DC2626] mt-0.5">
                      {activeRecon.geometry.max_rel_depth.toFixed(4)} rel
                    </div>
                    <div className="font-mono text-[10px] text-[#64748B]">
                      {activeRecon.geometry.max_depth_cm !== null
                        ? `${activeRecon.geometry.max_depth_cm.toFixed(2)} cm`
                        : 'cm unavailable (no metric depth scale)'}
                    </div>
                  </div>

                  <div className="p-2.5 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="text-[11px] text-[#64748B]">Surface Irregularity (RMS)</div>
                    <div className="font-mono font-bold text-[#172B4D] mt-0.5">
                      {activeRecon.geometry.surface_irregularity.toFixed(4)}
                    </div>
                    <div className="font-mono text-[10px] text-[#64748B]">
                      Plane fit RMS: {activeRecon.geometry.road_plane_fit_rms.toFixed(4)}
                    </div>
                  </div>

                  <div className="p-2.5 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="text-[11px] text-[#64748B]">Estimated Volume</div>
                    <div className="font-mono font-bold text-[#172B4D] mt-0.5">
                      {activeRecon.geometry.volume_liters !== null
                        ? `${activeRecon.geometry.volume_liters.toFixed(2)} L`
                        : 'Unavailable'}
                    </div>
                    <div className="font-mono text-[10px] text-[#64748B]">
                      {activeRecon.geometry.volume_cm3 !== null
                        ? `${activeRecon.geometry.volume_cm3.toFixed(1)} cm³`
                        : 'Requires validated metric calibration'}
                    </div>
                  </div>
                </div>

                <div className="p-2.5 rounded bg-amber-50/70 border border-amber-200 text-[11px] text-[#92400E]">
                  <span className="font-semibold">Calibration & Uncertainty:</span>{' '}
                  {activeRecon.uncertainty.note} Segmentation quality:{' '}
                  <span className="font-mono font-semibold">
                    {(activeRecon.segmentation.segmentation_quality * 100).toFixed(1)}%
                  </span>{' '}
                  • Measurement confidence:{' '}
                  <span className="font-mono font-semibold">
                    {(activeRecon.measurement_confidence * 100).toFixed(1)}%
                  </span>
                  .
                </div>
              </>
            ) : (
              <div className="p-4 rounded bg-[#F8FAFC] border border-dashed border-[#CBD5E1] text-xs text-[#64748B] text-center">
                Click <span className="font-semibold text-[#172B4D]">Run 3D Reconstruction</span>{' '}
                or <span className="font-semibold text-[#172B4D]">Upload Road Image</span> to
                extract real segmentation mask, Depth Anything V2 surface, and cavity geometry.
              </div>
            )}
          </div>

          {/* Geometry-Based Severity Assessment */}
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#2563EB]" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#172B4D]">
                  Geometry-Based Severity Assessment
                </h2>
              </div>
              {activeSeverity && (
                <span
                  className={cx(
                    'text-[10px] font-mono uppercase px-2 py-0.5 rounded border font-bold',
                    severityBadgeClass(activeSeverity.severity_level)
                  )}
                >
                  {activeSeverity.severity_level}
                  {activeSeverity.severity_index !== null
                    ? ` (${activeSeverity.severity_index}/100)`
                    : ''}
                </span>
              )}
            </div>

            {activeSeverity ? (
              <div className="flex flex-col gap-2 text-xs">
                <div className="text-[#172B4D] font-medium">{activeSeverity.recommended_action}</div>
                <div className="text-[11px] text-[#64748B]">{activeSeverity.rationale}</div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <div className="p-2 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="text-[10px] font-semibold uppercase text-emerald-700 flex items-center gap-1 mb-1">
                      <CheckCircle2 className="w-3 h-3" />
                      Available Signals
                    </div>
                    <div className="flex flex-col gap-0.5 font-mono text-[10px] text-[#172B4D]">
                      {Object.entries(activeSeverity.available_signals).map(([k, v]) => (
                        <div key={k} className="flex justify-between">
                          <span className="text-[#64748B]">{k}:</span>
                          <span>{v}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="p-2 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="text-[10px] font-semibold uppercase text-amber-700 flex items-center gap-1 mb-1">
                      <AlertTriangle className="w-3 h-3" />
                      Missing Signals (Not Zero)
                    </div>
                    {activeSeverity.missing_signals.length === 0 ? (
                      <div className="text-[10px] text-emerald-700 font-mono">None missing</div>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {activeSeverity.missing_signals.map((sig) => (
                          <span
                            key={sig}
                            className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[#92400E] font-mono text-[10px]"
                          >
                            {sig}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#64748B]">
                Severity assessment is computed after 3D reconstruction extracts area, depth residual,
                and surface irregularity (keeping missing measurements distinct from zero).
              </p>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: 3D Surface Mesh + Cross-Section + Heatmap + Segment Context */}
        <div className="xl:col-span-7 flex flex-col gap-4">
          {activeRecon ? (
            <PotholeThreeScene
              xCoords={activeRecon.mesh.x_coords}
              yCoords={activeRecon.mesh.y_coords}
              zGrid={activeRecon.mesh.z_grid}
              maskGrid={activeRecon.mesh.mask_grid}
              pointCloud={activeRecon.mesh.point_cloud}
              maxDepth={maxGridDepth}
              xyUnit={activeRecon.geometry.xy_unit}
              zUnit={activeRecon.geometry.z_unit}
              isExperimental={activeRecon.is_experimental}
            />
          ) : (
            <div className="h-[400px] border border-[#E2E8F0] rounded-lg bg-slate-950 flex flex-col items-center justify-center gap-3 p-6 text-center">
              <Box className="w-10 h-10 text-slate-500" />
              <div className="text-sm font-semibold text-slate-200">
                Interactive 3D Surface Reconstruction Ready
              </div>
              <p className="text-xs text-slate-400 max-w-md">
                Select a detection or upload a road image to generate the GrabCut pothole mask,
                Depth Anything V2 surface mesh, and 3D cavity point cloud.
              </p>
              <button
                type="button"
                onClick={handleRunReconstruction}
                disabled={reconLoading || !selectedDetectionId}
                className="px-4 py-2 rounded bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold"
              >
                {reconLoading ? 'Reconstructing...' : 'Reconstruct Selected Detection'}
              </button>
            </div>
          )}

          {/* Heatmap & Side Cross-Section */}
          {activeRecon && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-white border border-[#E2E8F0] rounded-lg p-4">
              <DepthHeatmapCanvas
                zGrid={activeRecon.mesh.z_grid}
                maxDepth={maxGridDepth}
                spanX={spanX}
                spanY={spanY}
                xyUnit={activeRecon.geometry.xy_unit}
                zUnit={activeRecon.geometry.z_unit}
              />
              <CrossSectionChart
                pointsX={activeRecon.cross_sections.longitudinal_x}
                pointsY={activeRecon.cross_sections.transverse_y}
                maxDepth={maxGridDepth}
                xyUnit={activeRecon.geometry.xy_unit}
                zUnit={activeRecon.geometry.z_unit}
              />
            </div>
          )}

          {/* Geospatial Segment & Maintenance Context */}
          {detail && !uploadResult && (
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-[#2563EB]" />
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#172B4D]">
                    Geospatial Maintenance Context
                  </h2>
                </div>
                {detail.segment?.band && (
                  <span
                    className={cx(
                      'text-[10px] font-mono px-2 py-0.5 rounded border font-semibold',
                      bandStyle(detail.segment.band).badgeClass
                    )}
                  >
                    {detail.segment.band} ({detail.segment.score ?? 'N/A'})
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="p-2.5 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                  <div className="text-[11px] text-[#64748B]">Road Segment</div>
                  <div className="font-semibold text-[#172B4D] mt-0.5">
                    {detail.segment?.road_name || detail.segment?.segment_id || 'Unmatched'}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                  <div className="text-[11px] text-[#64748B]">Nearby Defects</div>
                  <div className="font-mono font-bold text-[#172B4D] mt-0.5">
                    {detail.nearby_defects_count}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                  <div className="text-[11px] text-[#64748B]">Priority</div>
                  <div className="font-semibold text-[#172B4D] mt-0.5">
                    {detail.maintenance.priority}
                  </div>
                </div>
              </div>

              <div className="p-2.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#172B4D]">
                <div className="font-semibold flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-[#0891B2]" />
                  {detail.maintenance.action_title}
                </div>
                {detail.maintenance.recommended_steps?.length > 0 && (
                  <p className="text-[#64748B] mt-1">{detail.maintenance.recommended_steps[0]}</p>
                )}
                <p className="text-[11px] text-[#64748B] mt-1">{detail.maintenance.rationale}</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
