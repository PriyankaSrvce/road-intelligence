import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Box,
  CheckCircle2,
  Clock,
  FileVideo,
  Image as ImageIcon,
  Layers,
  Map as MapIcon,
  MapPin,
  Plus,
  RefreshCw,
  Route as RouteIcon,
  Save,
  ScanSearch,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react'
import RoutePreviewMap from '../components/RoutePreviewMap'
import {
  createAreaCorridor,
  createInspection,
  deleteInspectionFile,
  getInspectionCorridors,
  getInspectionPreview,
  getInspectionResults,
  getInspectionStatus,
  listInspections,
  startInspection,
  updateInspectionPairings,
  uploadInspectionFiles,
} from '../services/api'
import type {
  CorridorOption,
  InspectionPreviewResponse,
  InspectionRecord,
  InspectionResultsResponse,
} from '../types'
import { classCode, classColor, cx, formatClassLabel, formatUtcToIst } from '../lib/utils'

interface RoadInspectionProps {
  onOpenInMap: (results: InspectionResultsResponse) => void
  onOpenInExplorer: (results: InspectionResultsResponse) => void
  onOpenInPotholeIntelligence?: (detectionId: string, results: InspectionResultsResponse) => void
  onInspectionCompleted?: () => void
}

interface StagedMediaFile {
  localId: string
  file: File
  kind: 'image' | 'video'
  previewUrl: string | null
}

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png'])
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.avi'])
const MAX_IMAGE_BYTES = 25 * 1024 * 1024
const MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024
const MAX_GPX_BYTES = 20 * 1024 * 1024

function extOf(name: string): string {
  const idx = name.lastIndexOf('.')
  return idx >= 0 ? name.slice(idx).toLowerCase() : ''
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export default function RoadInspection({
  onOpenInMap,
  onOpenInExplorer,
  onOpenInPotholeIntelligence,
  onInspectionCompleted,
}: RoadInspectionProps) {
  // Area & Survey state
  const [name, setName] = useState('')
  const [corridors, setCorridors] = useState<CorridorOption[]>([])
  const [corridorMode, setCorridorMode] = useState<string>('RT_20261015_AM')
  const [showAddArea, setShowAddArea] = useState(false)
  const [newAreaName, setNewAreaName] = useState('')
  const [newAreaNotes, setNewAreaNotes] = useState('')
  const [addingArea, setAddingArea] = useState(false)
  const [selectedSurveyId, setSelectedSurveyId] = useState<string>('__new__')
  const [inspectionDate, setInspectionDate] = useState(
    () => new Date().toISOString().slice(0, 10)
  )
  const [manualLat, setManualLat] = useState('')
  const [manualLon, setManualLon] = useState('')
  const [gpsNote, setGpsNote] = useState('')

  // File queue state (supports multiple videos, images, and multiple GPX/TXT GPS files)
  const [stagedFiles, setStagedFiles] = useState<StagedMediaFile[]>([])
  const [gpsFiles, setGpsFiles] = useState<File[]>([])
  const [dragActive, setDragActive] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  // Staged Preview & Pairing state (before Run / Process Survey)
  const [preview, setPreview] = useState<InspectionPreviewResponse | null>(null)
  const [pairingDraft, setPairingDraft] = useState<
    Record<string, { paired_gps_file_id: string; gps_offset_s: number; video_start_utc: string }>
  >({})
  const [savingPairings, setSavingPairings] = useState(false)
  const [pairingNotice, setPairingNotice] = useState<string | null>(null)

  // Submission & polling state
  const [submitting, setSubmitting] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<number>(0)
  const [activeStatus, setActiveStatus] = useState<InspectionRecord | null>(null)
  const [results, setResults] = useState<InspectionResultsResponse | null>(null)
  const [history, setHistory] = useState<InspectionRecord[]>([])
  const [frameViewMode, setFrameViewMode] = useState<'annotated' | 'original' | 'side_by_side'>(
    'side_by_side'
  )
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null)

  const mediaInputRef = useRef<HTMLInputElement>(null)
  const gpxInputRef = useRef<HTMLInputElement>(null)
  const stagedRef = useRef<StagedMediaFile[]>([])
  stagedRef.current = stagedFiles

  // Load available areas and inspections for the selected area
  const refreshMeta = (areaId = corridorMode) => {
    getInspectionCorridors()
      .then((res) => {
        setCorridors(res.items)
        if (res.items.length > 0 && !res.items.some((c) => c.corridor_id === areaId)) {
          setCorridorMode(res.items[0].corridor_id)
        }
      })
      .catch(() => {})
    listInspections(areaId)
      .then((res) => setHistory(res.items))
      .catch(() => {})
  }

  useEffect(() => {
    refreshMeta(corridorMode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [corridorMode])

  useEffect(() => {
    return () => {
      for (const item of stagedRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
      }
    }
  }, [])

  const syncDraftFromPreview = (pv: InspectionPreviewResponse) => {
    setPreview(pv)
    const nextDraft: Record<
      string,
      { paired_gps_file_id: string; gps_offset_s: number; video_start_utc: string }
    > = {}
    for (const m of pv.media_files) {
      nextDraft[m.file_id] = {
        paired_gps_file_id: m.paired_gps_file_id || '',
        gps_offset_s: m.gps_offset_s || 0,
        video_start_utc: m.video_start_utc || '',
      }
    }
    setPairingDraft(nextDraft)
  }

  // Poll status while queued/processing
  useEffect(() => {
    if (!activeStatus) return
    if (activeStatus.status !== 'queued' && activeStatus.status !== 'processing') return

    const timer = window.setInterval(async () => {
      try {
        const next = await getInspectionStatus(activeStatus.inspection_id)
        setActiveStatus(next)
        if (next.status === 'completed') {
          window.clearInterval(timer)
          const full = await getInspectionResults(next.inspection_id)
          setResults(full)
          setSelectedFrameId(full.frames[0]?.frame_id ?? null)
          setSubmitting(false)
          refreshMeta()
          onInspectionCompleted?.()
        } else if (next.status === 'failed') {
          window.clearInterval(timer)
          setSubmitting(false)
          setFormError(next.error_message || 'Inspection processing failed.')
          refreshMeta()
        }
      } catch {
        // Keep polling on transient network glitch
      }
    }, 800)

    return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStatus?.inspection_id, activeStatus?.status])

  const addCandidateFiles = (fileList: FileList | File[]) => {
    setFormError(null)
    const incoming = Array.from(fileList)
    const nextMedia: StagedMediaFile[] = []
    const errors: string[] = []

    for (const file of incoming) {
      const ext = extOf(file.name)
      if (ext === '.gpx' || ext === '.txt') {
        if (file.size === 0) {
          errors.push(`"${file.name}" is empty.`)
        } else if (file.size > MAX_GPX_BYTES) {
          errors.push(`"${file.name}" exceeds 20 MB GPS log limit.`)
        } else {
          setGpsFiles((prev) => [...prev, file])
        }
        continue
      }

      if (IMAGE_EXTS.has(ext)) {
        if (file.size === 0) {
          errors.push(`"${file.name}" is empty.`)
          continue
        }
        if (file.size > MAX_IMAGE_BYTES) {
          errors.push(`"${file.name}" exceeds 25 MB image limit.`)
          continue
        }
        nextMedia.push({
          localId: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`,
          file,
          kind: 'image',
          previewUrl: URL.createObjectURL(file),
        })
        continue
      }

      if (VIDEO_EXTS.has(ext)) {
        if (file.size === 0) {
          errors.push(`"${file.name}" is empty.`)
          continue
        }
        if (file.size > MAX_VIDEO_BYTES) {
          errors.push(`"${file.name}" exceeds 4 GB video limit.`)
          continue
        }
        nextMedia.push({
          localId: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`,
          file,
          kind: 'video',
          previewUrl: null,
        })
        continue
      }

      errors.push(
        `Unsupported file "${file.name}". Allowed: JPG, JPEG, PNG images; MP4, MOV, AVI videos; GPX or TXT GPS logs.`
      )
    }

    if (nextMedia.length > 0) {
      setStagedFiles((prev) => [...prev, ...nextMedia])
    }
    if (errors.length > 0) {
      setFormError(errors.join(' '))
    }
  }

  const removeStagedFile = (localId: string) => {
    setStagedFiles((prev) => {
      const target = prev.find((f) => f.localId === localId)
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
      return prev.filter((f) => f.localId !== localId)
    })
  }

  const handleGpsSelect = (fileList: FileList | null) => {
    if (!fileList?.length) return
    setFormError(null)
    const valid: File[] = []
    const errs: string[] = []
    for (const file of Array.from(fileList)) {
      const ext = extOf(file.name)
      if (ext !== '.gpx' && ext !== '.txt') {
        errs.push(`"${file.name}" must be a .gpx or .txt GPS recording.`)
        continue
      }
      if (file.size === 0 || file.size > MAX_GPX_BYTES) {
        errs.push(`"${file.name}" must be between 1 byte and 20 MB.`)
        continue
      }
      valid.push(file)
    }
    if (valid.length) setGpsFiles((prev) => [...prev, ...valid])
    if (errs.length) setFormError(errs.join(' '))
  }

  const handleCreateArea = async () => {
    if (!newAreaName.trim()) {
      setFormError('Enter an area name (e.g., Indiranagar or Whitefield).')
      return
    }
    setAddingArea(true)
    setFormError(null)
    try {
      const created = await createAreaCorridor({
        name: newAreaName.trim(),
        notes: newAreaNotes.trim() || undefined,
      })
      setCorridorMode(created.corridor_id)
      setSelectedSurveyId('__new__')
      setNewAreaName('')
      setNewAreaNotes('')
      setShowAddArea(false)
      refreshMeta(created.corridor_id)
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to create area.')
    } finally {
      setAddingArea(false)
    }
  }

  const handleStageAndPreview = async (): Promise<string | null> => {
    setFormError(null)
    setPairingNotice(null)
    const usingExisting = selectedSurveyId !== '__new__'
    if (!usingExisting && !name.trim()) {
      setFormError('Please enter a survey name or select an existing survey for this area.')
      return null
    }
    if (stagedFiles.length === 0 && gpsFiles.length === 0 && !preview?.media_files.length) {
      setFormError('Please upload at least one road video (MP4/MOV/AVI) or image (JPG/PNG).')
      return null
    }

    const latStr = manualLat.trim()
    const lonStr = manualLon.trim()
    let parsedLat: number | null = null
    let parsedLon: number | null = null
    if (!usingExisting && (latStr !== '' || lonStr !== '')) {
      if (latStr === '' || lonStr === '') {
        setFormError('Enter both Latitude and Longitude, or leave both blank.')
        return null
      }
      parsedLat = Number(latStr)
      parsedLon = Number(lonStr)
      if (
        Number.isNaN(parsedLat) ||
        Number.isNaN(parsedLon) ||
        parsedLat < -90 ||
        parsedLat > 90 ||
        parsedLon < -180 ||
        parsedLon > 180
      ) {
        setFormError('Coordinates must be valid WGS84 numbers (lat -90..90, lon -180..180).')
        return null
      }
    }

    setSubmitting(true)
    setUploadProgress(0)
    setResults(null)
    try {
      let targetId = usingExisting ? selectedSurveyId : preview?.inspection.inspection_id
      if (!targetId) {
        const created = await createInspection({
          name: name.trim(),
          corridor_id: corridorMode,
          inspection_date: inspectionDate,
          manual_lat: parsedLat,
          manual_lon: parsedLon,
          gps_note: gpsNote.trim() || null,
        })
        targetId = created.inspection_id
        setSelectedSurveyId(targetId)
        setActiveStatus(created)
      }

      const filesToSend = [...stagedFiles.map((s) => s.file), ...gpsFiles]
      if (filesToSend.length > 0) {
        await uploadInspectionFiles(targetId, filesToSend, null, (pct) => setUploadProgress(pct))
        setUploadProgress(100)
        for (const item of stagedFiles) {
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
        }
        setStagedFiles([])
        setGpsFiles([])
      }

      const pv = await getInspectionPreview(targetId)
      syncDraftFromPreview(pv)
      setSubmitting(false)
      refreshMeta(corridorMode)
      return targetId
    } catch (err: unknown) {
      setSubmitting(false)
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      setFormError(
        detail || (err instanceof Error ? err.message : 'Failed to stage files and load route preview.')
      )
      return null
    }
  }

  const handleSavePairings = async () => {
    if (!preview) return
    setSavingPairings(true)
    setPairingNotice(null)
    setFormError(null)
    try {
      const payload = Object.entries(pairingDraft).map(([file_id, v]) => ({
        file_id,
        paired_gps_file_id: v.paired_gps_file_id || null,
        gps_offset_s: Number(v.gps_offset_s) || 0,
        video_start_utc: v.video_start_utc.trim() || null,
      }))
      const updated = await updateInspectionPairings(preview.inspection.inspection_id, payload)
      syncDraftFromPreview(updated)
      setPairingNotice('Video-GPS pairings and timestamp offsets saved.')
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      setFormError(detail || 'Failed to save video-GPS pairings.')
    } finally {
      setSavingPairings(false)
    }
  }

  const handleStartInspection = async () => {
    setFormError(null)
    setPairingNotice(null)
    let targetId = preview?.inspection.inspection_id ?? (selectedSurveyId !== '__new__' ? selectedSurveyId : null)

    if (!targetId || stagedFiles.length > 0 || gpsFiles.length > 0) {
      targetId = await handleStageAndPreview()
      if (!targetId) return
    }

    setSubmitting(true)
    try {
      if (Object.keys(pairingDraft).length > 0) {
        const payload = Object.entries(pairingDraft).map(([file_id, v]) => ({
          file_id,
          paired_gps_file_id: v.paired_gps_file_id || null,
          gps_offset_s: Number(v.gps_offset_s) || 0,
          video_start_utc: v.video_start_utc.trim() || null,
        }))
        await updateInspectionPairings(targetId, payload)
      }

      await startInspection(targetId)
      const latest = await getInspectionStatus(targetId)
      setActiveStatus(latest)

      if (latest.status === 'completed') {
        const full = await getInspectionResults(latest.inspection_id)
        setResults(full)
        setSelectedFrameId(full.frames[0]?.frame_id ?? null)
        setSubmitting(false)
        refreshMeta(corridorMode)
        onInspectionCompleted?.()
      } else if (latest.status === 'failed') {
        setSubmitting(false)
        setFormError(latest.error_message || 'Inspection processing failed.')
        refreshMeta(corridorMode)
      }
    } catch (err: unknown) {
      setSubmitting(false)
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      setFormError(
        detail || (err instanceof Error ? err.message : 'Failed to run inspection workflow.')
      )
    }
  }

  const handleLoadPastInspection = async (inspectionId: string) => {
    setFormError(null)
    setSelectedSurveyId(inspectionId)
    try {
      const status = await getInspectionStatus(inspectionId)
      setActiveStatus(status)
      const pv = await getInspectionPreview(inspectionId)
      syncDraftFromPreview(pv)
      if (status.status === 'completed') {
        const full = await getInspectionResults(inspectionId)
        setResults(full)
        setSelectedFrameId(full.frames[0]?.frame_id ?? null)
      } else {
        setResults(null)
      }
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Could not load inspection.')
    }
  }

  const handleResetToNew = () => {
    for (const item of stagedFiles) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
    }
    setStagedFiles([])
    setGpsFiles([])
    setSelectedSurveyId('__new__')
    setPreview(null)
    setPairingDraft({})
    setPairingNotice(null)
    setActiveStatus(null)
    setResults(null)
    setUploadProgress(0)
    setFormError(null)
  }

  const selectedFrame = useMemo(() => {
    if (!results?.frames.length) return null
    return results.frames.find((f) => f.frame_id === selectedFrameId) ?? results.frames[0]
  }, [results, selectedFrameId])

  const selectedFrameDetections = useMemo(() => {
    if (!results || !selectedFrame) return []
    return results.detections.filter((d) => d.frame_id === selectedFrame.frame_id)
  }, [results, selectedFrame])

  return (
    <div className="flex flex-col w-full bg-[#F5F7FA]">
      {/* Page Sub-Header */}
      <div className="bg-white px-6 py-4 border-b border-[#E2E8F0] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap mb-1">
            <h1 className="text-xl font-bold text-[#172B4D] tracking-tight m-0">
              Road Inspection Upload
            </h1>
            <span className="px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 font-mono text-[11px] text-[#2563EB] font-semibold">
              YOLOv8s • conf ≥ 0.143 • Schema 1.0
            </span>
          </div>
          <p className="text-xs text-[#64748B] max-w-3xl m-0">
            Upload road survey videos or images with optional GPX telemetry to extract frames,
            detect surface defects, match road segments, and inspect results.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {results && (
            <button
              type="button"
              onClick={handleResetToNew}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-[#172B4D] text-xs font-medium"
            >
              <Plus className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
              <span>New Inspection</span>
            </button>
          )}
        </div>
      </div>

      <div className="p-6 flex flex-col gap-6">
        {formError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-4 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-xs"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex-1">{formError}</div>
            <button
              type="button"
              onClick={() => setFormError(null)}
              className="text-[#991B1B] hover:opacity-75"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Active Processing Status Banner */}
        {activeStatus && (activeStatus.status === 'queued' || activeStatus.status === 'processing') && (
          <section className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <RefreshCw className="w-4 h-4 text-[#2563EB] animate-spin" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-bold text-[#172B4D] m-0">
                    {activeStatus.name} ({activeStatus.inspection_id})
                  </h2>
                  <p className="text-xs text-[#64748B] m-0 mt-0.5">
                    {activeStatus.status_message || 'Processing road media...'}
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-sky-50 border border-sky-200 font-mono text-[11px] font-semibold text-[#0891B2] uppercase">
                {activeStatus.status} • {activeStatus.progress_pct}%
              </span>
            </div>

            <div className="w-full h-2.5 bg-[#E2E8F0] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#2563EB] rounded-full transition-all duration-300"
                style={{ width: `${activeStatus.progress_pct}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between text-xs font-mono text-[#64748B]">
              <span>
                Upload: {uploadProgress}% • Frames: {activeStatus.processed_frames} /{' '}
                {activeStatus.total_frames || '—'}
              </span>
              <span>Detections found so far: {activeStatus.total_detections}</span>
            </div>
          </section>
        )}

        {/* Upload & Metadata Workspace (shown when no completed results are currently active) */}
        {!results && (
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
            {/* Left 2 Columns: Drag-and-Drop Media Upload + Queue */}
            <div className="xl:col-span-2 flex flex-col gap-6">
              <section className="bg-white rounded-lg border border-[#E2E8F0] p-6 flex flex-col gap-5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                      Media Ingestion
                    </span>
                    <h2 className="text-base font-bold text-[#172B4D] m-0">
                      Upload Road Videos &amp; Images
                    </h2>
                  </div>
                  <span className="font-mono text-[11px] text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1 rounded">
                    MP4 • MOV • AVI • JPG • PNG
                  </span>
                </div>

                {/* Dropzone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault()
                    setDragActive(true)
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    setDragActive(false)
                    if (e.dataTransfer.files?.length) {
                      addCandidateFiles(e.dataTransfer.files)
                    }
                  }}
                  className={cx(
                    'border-2 border-dashed rounded-lg p-8 text-center transition-colors flex flex-col items-center justify-center gap-3',
                    dragActive
                      ? 'border-[#2563EB] bg-blue-50/50'
                      : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#2563EB]'
                  )}
                >
                  <div className="w-11 h-11 rounded-lg bg-blue-50 border border-blue-100 text-[#2563EB] flex items-center justify-center">
                    <UploadCloud className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-[#172B4D] m-0">
                      Drag and drop road videos or multiple images here
                    </p>
                    <p className="text-xs text-[#64748B] mt-1 m-0">
                      Images up to 25 MB each (JPG, JPEG, PNG) • Videos up to 4 GB (MP4, MOV, AVI)
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 mt-1">
                    <button
                      type="button"
                      onClick={() => mediaInputRef.current?.click()}
                      disabled={submitting}
                      className="px-4 py-2 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Browse Road Media
                    </button>
                    <button
                      type="button"
                      onClick={() => gpxInputRef.current?.click()}
                      disabled={submitting}
                      className="px-3.5 py-2 rounded-md bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] text-[#172B4D] text-xs font-medium disabled:opacity-50"
                    >
                      Attach GPS (.GPX / .TXT)
                    </button>
                  </div>

                  <input
                    ref={mediaInputRef}
                    type="file"
                    multiple
                    accept=".jpg,.jpeg,.png,.mp4,.mov,.avi,image/jpeg,image/png,video/mp4,video/quicktime,video/x-msvideo"
                    className="sr-only"
                    onChange={(e) => {
                      if (e.target.files?.length) addCandidateFiles(e.target.files)
                      e.target.value = ''
                    }}
                  />
                  <input
                    ref={gpxInputRef}
                    type="file"
                    multiple
                    accept=".gpx,.txt,text/plain,application/gpx+xml"
                    className="sr-only"
                    onChange={(e) => {
                      handleGpsSelect(e.target.files)
                      e.target.value = ''
                    }}
                  />
                </div>

                {/* Staged File Queue */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#172B4D]">
                      Staged Files ({stagedFiles.length})
                    </span>
                    {submitting && (
                      <span className="font-mono text-[#2563EB] font-semibold">
                        Upload progress: {uploadProgress}%
                      </span>
                    )}
                  </div>

                  {submitting && (
                    <div className="w-full h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0891B2] transition-all"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  )}

                  {stagedFiles.length === 0 ? (
                    <div className="p-4 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#64748B] text-center">
                      No media files queued yet. Add road images or survey video clips above.
                    </div>
                  ) : (
                    <ul className="flex flex-col gap-2 list-none m-0 p-0 max-h-80 overflow-y-auto">
                      {stagedFiles.map((item) => (
                        <li
                          key={item.localId}
                          className="flex items-center justify-between gap-3 p-2.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC]"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-12 h-12 rounded border border-[#E2E8F0] bg-white overflow-hidden flex items-center justify-center shrink-0">
                              {item.previewUrl ? (
                                <img
                                  src={item.previewUrl}
                                  alt={item.file.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <FileVideo className="w-5 h-5 text-[#0891B2]" aria-hidden="true" />
                              )}
                            </div>
                            <div className="flex flex-col min-w-0">
                              <span className="text-xs font-semibold text-[#172B4D] truncate">
                                {item.file.name}
                              </span>
                              <div className="flex items-center gap-2 font-mono text-[11px] text-[#64748B]">
                                <span className="uppercase">{item.kind}</span>
                                <span>•</span>
                                <span>{formatBytes(item.file.size)}</span>
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => removeStagedFile(item.localId)}
                            className="p-1.5 rounded text-[#64748B] hover:text-[#DC2626] hover:bg-red-50 disabled:opacity-40"
                            title="Remove file"
                            aria-label={`Remove ${item.file.name}`}
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                    <button
                      type="button"
                      onClick={handleStageAndPreview}
                      disabled={submitting || (stagedFiles.length === 0 && gpsFiles.length === 0)}
                      className="mt-2 py-2 px-3 rounded-md bg-white border border-[#2563EB] text-[#2563EB] hover:bg-blue-50 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
                    >
                      <RouteIcon className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Upload Staged Files &amp; Preview Route</span>
                    </button>
                </div>
              </section>

              {/* Pre-Processing Video-GPS Pairing, Timestamp Sync & Route Preview */}
              {preview && (
                <section className="bg-white rounded-lg border border-[#E2E8F0] p-6 flex flex-col gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#0891B2]">
                        Pre-Processing Sync &amp; Route Check
                      </span>
                      <h2 className="text-base font-bold text-[#172B4D] m-0">
                        Video-to-GPS Pairing &amp; Route Preview ({preview.inspection.name})
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={handleSavePairings}
                      disabled={savingPairings || preview.media_files.length === 0}
                      className="px-3 py-1.5 rounded bg-[#0891B2] hover:bg-[#0E7490] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{savingPairings ? 'Saving...' : 'Save Sync Pairings'}</span>
                    </button>
                  </div>

                  {pairingNotice && (
                    <div className="px-3 py-2 rounded bg-emerald-50 border border-emerald-200 text-xs text-[#166534] font-mono">
                      {pairingNotice}
                    </div>
                  )}

                  <RoutePreviewMap tracks={preview.gps_tracks} bounds={preview.bounds} />

                  {preview.gps_tracks.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {preview.gps_tracks.map((tr) => (
                        <span
                          key={tr.track_id}
                          className="px-2.5 py-1 rounded bg-sky-50 border border-sky-200 font-mono text-[11px] text-[#0891B2]"
                        >
                          {tr.original_filename} ({tr.file_format.toUpperCase()}) • {tr.point_count} pts •{' '}
                          {tr.distance_km} km
                          {tr.start_time ? ` • ${formatUtcToIst(tr.start_time)}` : ''}
                        </span>
                      ))}
                    </div>
                  )}

                  {preview.media_files.length > 0 && (
                    <div className="overflow-x-auto rounded border border-[#E2E8F0]">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[10px] font-semibold uppercase text-[#64748B]">
                            <th className="py-2 px-3">Media File</th>
                            <th className="py-2 px-3">Paired GPS (.gpx / .txt)</th>
                            <th className="py-2 px-3">Video Start UTC (optional)</th>
                            <th className="py-2 px-3">Offset (s)</th>
                            <th className="py-2 px-3 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F5F9]">
                          {preview.media_files.map((mf) => {
                            const draft = pairingDraft[mf.file_id] || {
                              paired_gps_file_id: '',
                              gps_offset_s: 0,
                              video_start_utc: '',
                            }
                            return (
                              <tr key={mf.file_id}>
                                <td className="py-2 px-3 font-mono text-[11px] text-[#172B4D]">
                                  <div className="font-semibold">{mf.original_filename}</div>
                                  <div className="text-[10px] text-[#64748B]">
                                    {mf.file_kind.toUpperCase()}
                                    {mf.video_duration_s ? ` • ${mf.video_duration_s}s` : ''} •{' '}
                                    {mf.sync_status}
                                  </div>
                                </td>
                                <td className="py-2 px-3">
                                  {mf.file_kind === 'video' ? (
                                    <select
                                      aria-label={`GPS track for ${mf.original_filename}`}
                                      value={draft.paired_gps_file_id}
                                      onChange={(e) =>
                                        setPairingDraft((prev) => ({
                                          ...prev,
                                          [mf.file_id]: {
                                            ...draft,
                                            paired_gps_file_id: e.target.value,
                                          },
                                        }))
                                      }
                                      className="h-8 px-2 rounded border border-[#E2E8F0] bg-white text-xs text-[#172B4D] max-w-[200px]"
                                    >
                                      <option value="">— No GPS paired —</option>
                                      {preview.gps_tracks.map((tr) => (
                                        <option key={tr.file_id} value={tr.file_id}>
                                          {tr.original_filename} ({tr.point_count} pts)
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span className="font-mono text-[11px] text-[#64748B]">
                                      EXIF / Manual
                                    </span>
                                  )}
                                </td>
                                <td className="py-2 px-3">
                                  {mf.file_kind === 'video' ? (
                                    <input
                                      type="text"
                                      placeholder="2026-10-15T03:24:35Z"
                                      value={draft.video_start_utc}
                                      onChange={(e) =>
                                        setPairingDraft((prev) => ({
                                          ...prev,
                                          [mf.file_id]: {
                                            ...draft,
                                            video_start_utc: e.target.value,
                                          },
                                        }))
                                      }
                                      className="h-8 px-2 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] w-44"
                                    />
                                  ) : (
                                    '—'
                                  )}
                                </td>
                                <td className="py-2 px-3">
                                  {mf.file_kind === 'video' ? (
                                    <input
                                      type="number"
                                      step={0.5}
                                      value={draft.gps_offset_s}
                                      onChange={(e) =>
                                        setPairingDraft((prev) => ({
                                          ...prev,
                                          [mf.file_id]: {
                                            ...draft,
                                            gps_offset_s: Number(e.target.value),
                                          },
                                        }))
                                      }
                                      className="h-8 px-2 rounded border border-[#E2E8F0] bg-white font-mono text-[11px] w-20"
                                    />
                                  ) : (
                                    '—'
                                  )}
                                </td>
                                <td className="py-2 px-3 text-right">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await deleteInspectionFile(
                                        preview.inspection.inspection_id,
                                        mf.file_id
                                      )
                                      const pv = await getInspectionPreview(
                                        preview.inspection.inspection_id
                                      )
                                      syncDraftFromPreview(pv)
                                    }}
                                    className="p-1 text-[#64748B] hover:text-[#DC2626]"
                                    title="Remove uploaded file"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}
            </div>

            {/* Right Column: Inspection Metadata + Submit */}
            <div className="flex flex-col gap-6">
              <section className="bg-white rounded-lg border border-[#E2E8F0] p-6 flex flex-col gap-4">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                    Survey Metadata
                  </span>
                  <h2 className="text-base font-bold text-[#172B4D] m-0">
                    Inspection Configuration
                  </h2>
                </div>

                <div className="flex flex-col gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label
                        htmlFor="insp-corridor"
                        className="block text-[11px] font-semibold uppercase tracking-wider text-[#64748B]"
                      >
                        Road Survey Area / Corridor
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowAddArea((v) => !v)}
                        className="text-[11px] font-semibold text-[#2563EB] hover:underline flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3" aria-hidden="true" />
                        <span>{showAddArea ? 'Cancel' : 'Add Area'}</span>
                      </button>
                    </div>
                    <select
                      id="insp-corridor"
                      value={corridorMode}
                      onChange={(e) => {
                        setCorridorMode(e.target.value)
                        setSelectedSurveyId('__new__')
                        setPreview(null)
                      }}
                      className="w-full h-9 px-3 rounded border border-[#E2E8F0] bg-white text-xs text-[#172B4D] focus:border-[#2563EB] focus:outline-none"
                    >
                      {corridors.map((c) => (
                        <option key={c.corridor_id} value={c.corridor_id}>
                          {c.name} ({c.corridor_id})
                        </option>
                      ))}
                    </select>
                  </div>

                  {showAddArea && (
                    <div className="p-3 rounded-md bg-[#F8FAFC] border border-[#CBD5E1] flex flex-col gap-2">
                      <input
                        type="text"
                        value={newAreaName}
                        onChange={(e) => setNewAreaName(e.target.value)}
                        placeholder="New Area Name (e.g., Indiranagar 100ft Rd)"
                        className="w-full h-8 px-2.5 rounded border border-[#E2E8F0] bg-white text-xs text-[#172B4D]"
                      />
                      <input
                        type="text"
                        value={newAreaNotes}
                        onChange={(e) => setNewAreaNotes(e.target.value)}
                        placeholder="Optional area notes"
                        className="w-full h-8 px-2.5 rounded border border-[#E2E8F0] bg-white text-xs text-[#172B4D]"
                      />
                      <button
                        type="button"
                        disabled={addingArea || !newAreaName.trim()}
                        onClick={handleCreateArea}
                        className="py-1.5 px-3 rounded bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
                      >
                        {addingArea ? 'Creating...' : 'Save New Area'}
                      </button>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="insp-survey-select"
                      className="block text-[11px] font-semibold uppercase tracking-wider text-[#64748B] mb-1"
                    >
                      Target Survey in Area
                    </label>
                    <select
                      id="insp-survey-select"
                      value={selectedSurveyId}
                      onChange={async (e) => {
                        const val = e.target.value
                        setSelectedSurveyId(val)
                        if (val === '__new__') {
                          setPreview(null)
                          setPairingDraft({})
                        } else {
                          const pv = await getInspectionPreview(val)
                          syncDraftFromPreview(pv)
                        }
                      }}
                      className="w-full h-9 px-3 rounded border border-[#E2E8F0] bg-white text-xs text-[#172B4D] focus:border-[#2563EB] focus:outline-none"
                    >
                      <option value="__new__">+ Create New Survey in This Area</option>
                      {history.map((h) => (
                        <option key={h.inspection_id} value={h.inspection_id}>
                          {h.name} ({h.inspection_date} • {h.status})
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedSurveyId === '__new__' && (
                    <>
                      <div>
                        <label
                          htmlFor="insp-name"
                          className="block text-[11px] font-semibold uppercase tracking-wider text-[#64748B] mb-1"
                        >
                          New Survey Name *
                        </label>
                        <input
                          id="insp-name"
                          type="text"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="e.g., Uttarahalli Main Rd Run 1"
                          className="w-full h-9 px-3 rounded border border-[#E2E8F0] bg-white text-xs text-[#172B4D] focus:border-[#2563EB] focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="insp-date"
                          className="block text-[11px] font-semibold uppercase tracking-wider text-[#64748B] mb-1"
                        >
                          Survey Date
                        </label>
                        <input
                          id="insp-date"
                          type="date"
                          value={inspectionDate}
                          onChange={(e) => setInspectionDate(e.target.value)}
                          className="w-full h-9 px-3 rounded border border-[#E2E8F0] bg-white font-mono text-xs text-[#172B4D] focus:border-[#2563EB] focus:outline-none"
                        />
                      </div>
                    </>
                  )}

                  <div className="pt-2 border-t border-[#F1F5F9]">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                        GPS Recordings (.gpx / .txt)
                      </span>
                      <button
                        type="button"
                        onClick={() => gpxInputRef.current?.click()}
                        className="text-[11px] font-semibold text-[#0891B2] hover:underline"
                      >
                        + Add GPS File(s)
                      </button>
                    </div>
                    {gpsFiles.length > 0 ? (
                      <div className="flex flex-col gap-1.5">
                        {gpsFiles.map((gf, idx) => (
                          <div
                            key={`${gf.name}-${idx}`}
                            className="flex items-center justify-between p-2 rounded border border-cyan-200 bg-sky-50 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <MapPin className="w-3.5 h-3.5 text-[#0891B2] shrink-0" aria-hidden="true" />
                              <span className="font-mono text-[#172B4D] truncate text-[11px]">
                                {gf.name} ({formatBytes(gf.size)})
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setGpsFiles((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="text-[#64748B] hover:text-[#DC2626]"
                              aria-label={`Remove ${gf.name}`}
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => gpxInputRef.current?.click()}
                        className="w-full py-2 px-3 rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-medium text-[#172B4D] text-left flex items-center justify-between"
                      >
                        <span>Attach GPX or TXT GPS tracks (multiple supported)</span>
                        <span className="font-mono text-[10px] text-[#0891B2]">.GPX / .TXT</span>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="insp-lat"
                        className="block text-[10px] font-semibold uppercase tracking-wider text-[#64748B] mb-1"
                      >
                        Optional LAT (WGS84)
                      </label>
                      <input
                        id="insp-lat"
                        type="text"
                        value={manualLat}
                        onChange={(e) => setManualLat(e.target.value)}
                        placeholder="12.9237"
                        className="w-full h-8 px-2.5 rounded border border-[#E2E8F0] bg-white font-mono text-xs text-[#172B4D] focus:border-[#2563EB] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="insp-lon"
                        className="block text-[10px] font-semibold uppercase tracking-wider text-[#64748B] mb-1"
                      >
                        Optional LNG (WGS84)
                      </label>
                      <input
                        id="insp-lon"
                        type="text"
                        value={manualLon}
                        onChange={(e) => setManualLon(e.target.value)}
                        placeholder="77.4987"
                        className="w-full h-8 px-2.5 rounded border border-[#E2E8F0] bg-white font-mono text-xs text-[#172B4D] focus:border-[#2563EB] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="insp-note"
                      className="block text-[11px] font-semibold uppercase tracking-wider text-[#64748B] mb-1"
                    >
                      Optional GPS / Survey Note
                    </label>
                    <input
                      id="insp-note"
                      type="text"
                      value={gpsNote}
                      onChange={(e) => setGpsNote(e.target.value)}
                      placeholder="e.g., Dashcam mount, outer lane"
                      className="w-full h-8 px-2.5 rounded border border-[#E2E8F0] bg-white text-xs text-[#172B4D] focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="p-3 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[11px] text-[#92400E] leading-relaxed">
                  <strong>GPS Integrity Policy:</strong> You may proceed without GPX or manual GPS.
                  Any detections without verifiable coordinates will be clearly marked{' '}
                  <span className="font-mono font-semibold">Not Geotagged</span> and will never
                  use fabricated coordinates.
                </div>

                <button
                  type="button"
                  disabled={
                    submitting ||
                    (stagedFiles.length === 0 && !(preview && preview.media_files.length > 0)) ||
                    (selectedSurveyId === '__new__' && !name.trim())
                  }
                  onClick={handleStartInspection}
                  className="w-full py-2.5 px-4 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
                >
                  <ScanSearch className="w-4 h-4" aria-hidden="true" />
                  <span>{submitting ? 'Processing Survey...' : 'Run / Process Survey (YOLOv8s)'}</span>
                </button>
              </section>

              {/* Recent Inspections History */}
              {history.length > 0 && (
                <section className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[#172B4D] m-0">Recent Inspections</h3>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      {history.length} saved
                    </span>
                  </div>
                  <div className="flex flex-col gap-2 max-h-60 overflow-y-auto">
                    {history.slice(0, 8).map((item) => (
                      <button
                        key={item.inspection_id}
                        type="button"
                        onClick={() => handleLoadPastInspection(item.inspection_id)}
                        className="text-left p-2.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-white hover:border-[#2563EB] transition-colors flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#172B4D] truncate">
                            {item.name}
                          </div>
                          <div className="font-mono text-[10px] text-[#64748B]">
                            {item.inspection_id} • {item.total_detections} dets
                          </div>
                        </div>
                        <span
                          className={cx(
                            'px-2 py-0.5 rounded font-mono text-[10px] font-semibold uppercase shrink-0',
                            item.status === 'completed'
                              ? 'bg-emerald-50 text-[#16A34A] border border-emerald-200'
                              : item.status === 'failed'
                              ? 'bg-red-50 text-[#DC2626] border border-red-200'
                              : 'bg-blue-50 text-[#2563EB] border border-blue-200'
                          )}
                        >
                          {item.status}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        )}

        {/* Completed Results View */}
        {results && (
          <div className="flex flex-col gap-6">
            {/* Results Action Banner */}
            <section className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[#16A34A] font-mono text-[11px] font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    COMPLETED
                  </span>
                  <span className="font-mono text-xs text-[#64748B]">
                    {results.inspection.inspection_id}
                  </span>
                  <span className="font-mono text-xs text-[#64748B]">
                    • {results.inspection.inspection_date}
                  </span>
                </div>
                <h2 className="text-lg font-bold text-[#172B4D] mt-1 m-0">
                  {results.inspection.name}
                </h2>
                <p className="text-xs text-[#64748B] m-0 mt-0.5">
                  Model: <code className="font-mono">{results.model.weights}</code> (
                  {results.model.model_version}, conf ≥ {results.model.conf_threshold})
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenInMap(results)}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-[#172B4D] text-xs font-semibold"
                >
                  <MapIcon className="w-3.5 h-3.5 text-[#0891B2]" aria-hidden="true" />
                  <span>Open in Geospatial Map</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenInExplorer(results)}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
                >
                  <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open in Detection Explorer</span>
                </button>
              </div>
            </section>

            {/* 4 Results KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="bg-white p-5 rounded-lg border border-[#E2E8F0]">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Uploaded Files
                </span>
                <div className="font-mono text-3xl font-bold text-[#172B4D] my-2">
                  {results.summary.total_files}
                </div>
                <span className="text-xs text-[#64748B]">
                  {results.inspection.has_gpx ? 'GPX track attached' : 'No GPX track attached'}
                </span>
              </div>

              <div className="bg-white p-5 rounded-lg border border-[#E2E8F0]">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Frames Processed
                </span>
                <div className="font-mono text-3xl font-bold text-[#172B4D] my-2">
                  {results.summary.processed_frames}
                </div>
                <span className="text-xs text-[#64748B]">
                  {results.summary.geotagged_frames} geotagged •{' '}
                  {results.summary.ungeotagged_frames} not geotagged
                </span>
              </div>

              <div className="bg-white p-5 rounded-lg border border-[#E2E8F0]">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Total Detections
                </span>
                <div className="font-mono text-3xl font-bold text-[#DC2626] my-2">
                  {results.summary.total_detections}
                </div>
                <span className="text-xs text-[#64748B]">
                  Schema {results.model.schema_version} • 4 defect classes
                </span>
              </div>

              <div className="bg-white p-5 rounded-lg border border-[#E2E8F0]">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  GPS-Tagged Detections
                </span>
                <div className="font-mono text-3xl font-bold text-[#0891B2] my-2">
                  {results.summary.geotagged_detections}
                </div>
                <span className="text-xs text-[#92400E] font-medium">
                  {results.summary.ungeotagged_detections} without GPS coordinates
                </span>
              </div>
            </div>

            {/* Class Distribution & Segment Associations */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-3">
                <h3 className="text-base font-bold text-[#172B4D] m-0">
                  Defect Class Distribution
                </h3>
                {results.class_distribution.length === 0 ? (
                  <p className="text-xs text-[#64748B] m-0">
                    No defects detected above confidence threshold {results.model.conf_threshold}.
                  </p>
                ) : (
                  <div className="flex flex-col gap-3">
                    {results.class_distribution.map((cls) => {
                      const clr = classColor(cls.class_name)
                      return (
                        <div
                          key={cls.class_name}
                          className="p-3 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]"
                        >
                          <div className="flex items-center justify-between text-xs mb-1.5">
                            <span className="font-semibold text-[#172B4D]">
                              {formatClassLabel(cls.class_name)}
                            </span>
                            <span className="font-mono text-[#434655]">
                              Mean Conf: <strong>{(cls.mean_conf * 100).toFixed(1)}%</strong> •{' '}
                              <strong style={{ color: clr.hex }}>{cls.count}</strong> ({cls.pct}%)
                            </span>
                          </div>
                          <div className="w-full h-2 bg-[#E2E8F0] rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${cls.pct}%`, backgroundColor: clr.hex }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>

              <section className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-[#172B4D] m-0">
                    Road Segment Associations
                  </h3>
                  <Layers className="w-4 h-4 text-[#0891B2]" aria-hidden="true" />
                </div>
                {results.summary.matched_segments.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {results.summary.matched_segments.map((seg) => (
                      <span
                        key={seg.segment_id}
                        className="px-3 py-1.5 rounded-md bg-sky-50 border border-sky-200 font-mono text-xs text-[#0891B2] font-semibold"
                      >
                        {seg.segment_id}: {seg.detections} detection(s)
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#64748B] m-0 leading-relaxed">
                    No road segments matched within 50 m (either frames have no GPS coordinates or
                    coordinates lie outside mapped corridor segments).
                  </p>
                )}

                {results.summary.ungeotagged_detections > 0 && (
                  <div className="mt-auto p-3 rounded bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E]">
                    <strong>{results.summary.ungeotagged_detections} detection(s)</strong> could not
                    be geotagged because no GPX match, image EXIF GPS, or manual coordinates were
                    available.
                  </div>
                )}
              </section>
            </div>

            {/* Frame-by-Frame Annotated & Original Viewer */}
            <section className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
                <div>
                  <h3 className="text-base font-bold text-[#172B4D] m-0">
                    Processed Frames &amp; Detections ({results.frames.length})
                  </h3>
                  <p className="text-xs text-[#64748B] m-0 mt-0.5">
                    Compare original and annotated frames, verify timestamps, GPS status, and
                    Schema 1.0 bounding boxes.
                  </p>
                </div>

                <div className="flex items-center bg-[#F1F5F9] p-0.5 rounded-md border border-[#E2E8F0] text-xs">
                  {(
                    [
                      { key: 'side_by_side', label: 'Side by Side' },
                      { key: 'annotated', label: 'Annotated Only' },
                      { key: 'original', label: 'Original Only' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setFrameViewMode(tab.key)}
                      className={cx(
                        'px-2.5 py-1 rounded text-xs',
                        frameViewMode === tab.key
                          ? 'bg-white text-[#2563EB] font-semibold shadow-sm'
                          : 'text-[#64748B]'
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Frame Selector Strip */}
              <div className="flex gap-2 overflow-x-auto pb-1">
                {results.frames.map((fr) => {
                  const isSel = selectedFrame?.frame_id === fr.frame_id
                  return (
                    <button
                      key={fr.frame_id}
                      type="button"
                      onClick={() => setSelectedFrameId(fr.frame_id)}
                      className={cx(
                        'shrink-0 p-2 rounded-md border text-left w-44 transition-colors',
                        isSel
                          ? 'bg-blue-50 border-[#2563EB] ring-1 ring-[#2563EB]'
                          : 'bg-[#F8FAFC] border-[#E2E8F0] hover:bg-white'
                      )}
                    >
                      <div className="aspect-video bg-slate-900 rounded overflow-hidden mb-1.5">
                        {fr.annotated_url && (
                          <img
                            src={fr.annotated_url}
                            alt={fr.frame_id}
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        )}
                      </div>
                      <div className="flex items-center justify-between font-mono text-[10px]">
                        <span className="font-bold text-[#172B4D]">
                          #{fr.frame_index + 1}
                          {fr.t_s != null ? ` (${fr.t_s}s)` : ''}
                        </span>
                        <span className="text-[#DC2626] font-semibold">
                          {fr.num_detections} det
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>

              {selectedFrame && (
                <div className="flex flex-col gap-4">
                  {/* Selected Frame Metadata */}
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md px-3.5 py-2.5 text-xs font-mono">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-bold text-[#172B4D]">{selectedFrame.frame_id}</span>
                      <span>
                        {selectedFrame.image_width}×{selectedFrame.image_height}
                      </span>
                      {selectedFrame.t_s != null && (
                        <span className="inline-flex items-center gap-1 text-[#2563EB]">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />t ={' '}
                          {selectedFrame.t_s.toFixed(2)}s
                        </span>
                      )}
                      <span>{formatUtcToIst(selectedFrame.captured_at)}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      {selectedFrame.gps_tagged &&
                      selectedFrame.lat != null &&
                      selectedFrame.lon != null ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[#166534] font-semibold">
                          {selectedFrame.lat.toFixed(5)}°N, {selectedFrame.lon.toFixed(5)}°E (
                          {selectedFrame.gps_source})
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] font-semibold">
                          Not Geotagged
                        </span>
                      )}
                      {selectedFrame.segment_id && (
                        <span className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-[#0891B2] font-semibold">
                          {selectedFrame.segment_id}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Image Display */}
                  <div
                    className={cx(
                      'grid gap-4',
                      frameViewMode === 'side_by_side' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
                    )}
                  >
                    {(frameViewMode === 'side_by_side' || frameViewMode === 'original') && (
                      <div className="border border-[#E2E8F0] rounded-lg overflow-hidden bg-slate-950">
                        <div className="px-3 py-1.5 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] flex items-center gap-1.5">
                          <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Original Frame</span>
                        </div>
                        {selectedFrame.original_url && (
                          <img
                            src={selectedFrame.original_url}
                            alt={`Original ${selectedFrame.frame_id}`}
                            className="w-full max-h-[380px] object-contain mx-auto block"
                          />
                        )}
                      </div>
                    )}

                    {(frameViewMode === 'side_by_side' || frameViewMode === 'annotated') && (
                      <div className="border border-[#E2E8F0] rounded-lg overflow-hidden bg-slate-950">
                        <div className="px-3 py-1.5 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#2563EB] flex items-center gap-1.5">
                          <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Annotated YOLOv8s Prediction</span>
                        </div>
                        {selectedFrame.annotated_url && (
                          <img
                            src={selectedFrame.annotated_url}
                            alt={`Annotated ${selectedFrame.frame_id}`}
                            className="w-full max-h-[380px] object-contain mx-auto block"
                          />
                        )}
                      </div>
                    )}
                  </div>

                  {/* Detections Table for Selected Frame */}
                  <div className="overflow-x-auto rounded border border-[#E2E8F0]">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                          <th scope="col" className="py-2.5 px-3">Detection ID</th>
                          <th scope="col" className="py-2.5 px-3">Class</th>
                          <th scope="col" className="py-2.5 px-3">Confidence</th>
                          <th scope="col" className="py-2.5 px-3">BBox [x1, y1, x2, y2]</th>
                          <th scope="col" className="py-2.5 px-3">Area Ratio</th>
                          <th scope="col" className="py-2.5 px-3">GPS Status</th>
                          <th scope="col" className="py-2.5 px-3">Segment</th>
                          <th scope="col" className="py-2.5 px-3 text-right">3D Analysis</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9] font-mono text-[11px]">
                        {selectedFrameDetections.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-4 px-3 text-center text-[#64748B] font-sans">
                              No defects detected on this frame at confidence ≥{' '}
                              {results.model.conf_threshold}.
                            </td>
                          </tr>
                        ) : (
                          selectedFrameDetections.map((d) => {
                            const clr = classColor(d.class_name)
                            return (
                              <tr key={d.detection_id} className="hover:bg-[#F8FAFC]">
                                <th scope="row" className="py-2 px-3 font-bold text-[#172B4D]">
                                  {d.detection_id}
                                </th>
                                <td className="py-2 px-3 font-sans font-semibold" style={{ color: clr.hex }}>
                                  {classCode(d.class_name)} • {d.class_name}
                                </td>
                                <td className="py-2 px-3 font-bold text-[#172B4D]">
                                  {(d.confidence * 100).toFixed(1)}%
                                </td>
                                <td className="py-2 px-3 text-[#434655]">
                                  [{d.x_min}, {d.y_min}, {d.x_max}, {d.y_max}]
                                </td>
                                <td className="py-2 px-3 text-[#434655]">
                                  {(d.area_ratio * 100).toFixed(3)}%
                                </td>
                                <td className="py-2 px-3">
                                  {d.gps_tagged && d.lat != null && d.lon != null ? (
                                    <span className="text-[#16A34A]">
                                      {d.lat.toFixed(5)}, {d.lon.toFixed(5)}
                                    </span>
                                  ) : (
                                    <span className="text-[#92400E]">Not Geotagged</span>
                                  )}
                                </td>
                                <td className="py-2 px-3 text-[#0891B2]">
                                  {d.segment_id ?? '—'}
                                </td>
                                <td className="py-2 px-3 text-right font-sans">
                                  {onOpenInPotholeIntelligence && results && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenInPotholeIntelligence(d.detection_id, results)
                                      }
                                      className={cx(
                                        'inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold border transition-colors',
                                        d.class_name === 'pothole'
                                          ? 'bg-[#0891B2] text-white border-[#0891B2] hover:bg-[#0E7490]'
                                          : 'bg-white text-[#2563EB] border-[#E2E8F0] hover:bg-blue-50'
                                      )}
                                    >
                                      <Box className="w-3 h-3" aria-hidden="true" />
                                      <span>3D Cavity</span>
                                    </button>
                                  )}
                                </td>
                              </tr>
                            )
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  )
}
