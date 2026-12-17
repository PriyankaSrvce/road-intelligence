import {
  Download,
  RefreshCw,
  Clock,
  Route,
  ShieldCheck,
  Ruler,
  Radio,
  MapPin,
  ArrowRight,
  AlertCircle,
} from 'lucide-react'
import MetricCard from '../components/MetricCard'
import type { FieldDetection, FieldSummary, PageKey } from '../types'
import {
  bandStyle,
  classCode,
  classColor,
  cx,
  downloadBlob,
  formatClassLabel,
  formatClassShort,
  formatUtcToIst,
} from '../lib/utils'

interface OverviewProps {
  summary: FieldSummary | null
  detections: FieldDetection[]
  loading: boolean
  error: string | null
  online: boolean | null
  onRefresh: () => void
  onNavigate: (page: PageKey) => void
  onSelectDetection: (detectionId: string, page: PageKey) => void
}

export default function Overview({
  summary,
  detections,
  loading,
  error,
  online,
  onRefresh,
  onNavigate,
  onSelectDetection,
}: OverviewProps) {
  const counts = summary?.counts
  const corridor = summary?.corridor
  const survey = summary?.survey
  const meanConfPct =
    summary?.mean_confidence != null ? `${(summary.mean_confidence * 100).toFixed(1)}%` : '—'

  const handleExportDossier = () => {
    if (!summary) return
    const dossier = {
      exported_at: new Date().toISOString(),
      source: summary.source,
      corridor: summary.corridor,
      survey: summary.survey,
      counts: summary.counts,
      defect_density_per_km: summary.defect_density_per_km,
      mean_confidence_uncalibrated: summary.mean_confidence,
      class_distribution: summary.class_distribution,
      condition_distribution: summary.condition_distribution,
      data_integrity: summary.data_integrity,
    }
    downloadBlob(
      `urbanroadai_dossier_${summary.corridor.corridor_id}.json`,
      JSON.stringify(dossier, null, 2),
      'application/json'
    )
  }

  // Compute SVG donut arc segments dynamically from verified condition_distribution
  const radius = 38
  const circumference = 2 * Math.PI * radius
  const totalSegs = counts?.segments || 0
  let cumulativeOffset = 0
  const donutSegments = (summary?.condition_distribution ?? []).map((item) => {
    const fraction = totalSegs > 0 ? item.count / totalSegs : 0
    const dash = fraction * circumference
    const offset = -cumulativeOffset
    cumulativeOffset += dash
    return {
      ...item,
      dash,
      offset,
      style: bandStyle(item.band),
    }
  })

  // Recent / top detections for the Detection Stream
  const streamDetections = detections.slice(0, 4)

  return (
    <div className="flex flex-col w-full">
      {/* Operational Sub-Header & Telemetry Strip */}
      <div className="w-full bg-white px-6 py-4 border-b border-[#E2E8F0]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap mb-1">
              <h1 className="text-xl font-bold text-[#172B4D] tracking-tight m-0">
                Road Intelligence Overview
              </h1>
              <span
                className={cx(
                  'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border font-mono text-[11px] font-semibold',
                  online
                    ? 'bg-sky-50 border-sky-200 text-[#0891B2]'
                    : 'bg-red-50 border-red-200 text-[#DC2626]'
                )}
              >
                <span
                  className={cx(
                    'w-1.5 h-1.5 rounded-full',
                    online ? 'bg-[#0891B2]' : 'bg-[#DC2626]'
                  )}
                  aria-hidden="true"
                />
                {online ? 'LIVE API SYNC' : 'API UNREACHABLE'}
              </span>
            </div>
            <p className="text-xs text-[#64748B] max-w-3xl m-0">
              Spatial monitoring, survey telemetry status, and surface defect indexing across
              verified corridor records. Visible surface defects only — not a structural pavement
              assessment.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-[#172B4D] text-xs font-medium transition-colors"
            >
              <RefreshCw
                className={cx('w-3.5 h-3.5 text-[#0891B2]', loading && 'animate-spin')}
                aria-hidden="true"
              />
              <span>Sync Pipeline</span>
            </button>
            <button
              type="button"
              onClick={handleExportDossier}
              disabled={!summary}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export GIS Dossier</span>
            </button>
          </div>
        </div>

        {/* Corridor Telemetry Strip */}
        <div className="mt-4 pt-3 border-t border-[#F1F5F9] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <Clock className="w-4 h-4 text-[#64748B] shrink-0" aria-hidden="true" />
            <div className="flex flex-col min-w-0">
              <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wide">
                Last Indexed Survey
              </span>
              <span className="font-mono text-xs font-semibold text-[#172B4D] truncate">
                {corridor?.start_time ? formatUtcToIst(corridor.start_time) : survey?.survey_date ?? '—'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <Route className="w-4 h-4 text-[#64748B] shrink-0" aria-hidden="true" />
            <div className="flex flex-col min-w-0">
              <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wide">
                Active Corridor
              </span>
              <span className="text-xs font-semibold text-[#172B4D] truncate" title={corridor?.name}>
                {corridor?.name ?? '—'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <ShieldCheck className="w-4 h-4 text-[#0891B2] shrink-0" aria-hidden="true" />
            <div className="flex flex-col min-w-0">
              <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wide">
                Verification Status
              </span>
              <span className="text-xs font-semibold text-[#0891B2] truncate">
                {summary ? 'Verified Database Records' : error ? 'Backend Error' : 'Loading...'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
            <Ruler className="w-4 h-4 text-[#64748B] shrink-0" aria-hidden="true" />
            <div className="flex flex-col min-w-0">
              <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wide">
                Corridor Extent
              </span>
              <span className="font-mono text-xs font-semibold text-[#172B4D] truncate">
                {corridor
                  ? `${corridor.distance_km.toFixed(2)} km • ${corridor.trackpoints.toLocaleString()} trackpoints`
                  : '—'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="p-6 flex flex-col gap-6">
        {error && (
          <div
            role="alert"
            className="flex items-center gap-3 p-4 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-xs"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Could not reach FastAPI backend ({error}). Start the server with{' '}
              <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-[#FECACA]">
                uvicorn src.api.main:app --port 8000
              </code>
              .
            </span>
          </div>
        )}

        {/* 4 Verified Database KPI Stat Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <MetricCard
            label="Road Segments"
            badge="100m Bins"
            badgeTone="blue"
            value={counts ? String(counts.segments) : '—'}
            unit={counts ? `/ ${counts.segments} Verified` : undefined}
            footerLeft="Coverage extent"
            footerRight={counts ? '100% Indexed' : '—'}
            footerTone="green"
          />
          <MetricCard
            label="Survey Imagery"
            badge="Dashcam"
            badgeTone="cyan"
            value={counts ? String(counts.images) : '—'}
            unit="Frames Ingested"
            footerLeft="Forward dashcam stream"
            footerRight={
              survey ? `${survey.frames_rejected} blur rejected` : 'Verified Ingestion'
            }
            footerTone="cyan"
          />
          <MetricCard
            label="Detected Defects"
            badge="Priority Indexed"
            badgeTone="red"
            value={counts ? String(counts.detections) : '—'}
            valueTone="red"
            unit={summary ? `${summary.defect_density_per_km} def/km` : undefined}
            footerLeft="Mean model confidence"
            footerRight={meanConfPct}
          />
          <MetricCard
            label="Survey Corridor"
            badge="Phase 1"
            badgeTone="amber"
            value={counts ? String(counts.surveys) : '—'}
            unit={corridor?.corridor_id ?? 'Real GPX Run'}
            footerLeft="Total track length"
            footerRight={corridor ? `${corridor.distance_km.toFixed(2)} km` : '—'}
          />
        </div>

        {/* Main Operational Intelligence Layout */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
          {/* Left Column (2/3 width) */}
          <div className="xl:col-span-2 flex flex-col gap-6">
            {/* Defect Class Distribution */}
            <section className="bg-white rounded-lg border border-[#E2E8F0] p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
                <div className="flex flex-col">
                  <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                    Classification Breakdown
                  </span>
                  <h2 className="text-base font-bold text-[#172B4D] m-0">
                    Defect Class Distribution
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                  <span className="px-3 py-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md text-[#64748B]">
                    Total:{' '}
                    <strong className="text-[#172B4D] font-semibold">
                      {counts?.detections ?? '—'} detections
                    </strong>
                  </span>
                  <span className="px-3 py-1 bg-sky-50 border border-sky-100 rounded-md text-[#0891B2]">
                    Uncalibrated Model Score (Mean Conf:{' '}
                    <strong className="font-semibold">{meanConfPct}</strong>)
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-3.5">
                {(summary?.class_distribution ?? []).map((cls) => {
                  const clr = classColor(cls.class_name)
                  const confStr =
                    cls.mean_conf != null ? `${(cls.mean_conf * 100).toFixed(1)}%` : '—'
                  return (
                    <div
                      key={cls.class_name}
                      className="p-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg hover:bg-white transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="w-3 h-3 rounded-sm shrink-0"
                            style={{ backgroundColor: clr.hex }}
                            aria-hidden="true"
                          />
                          <span className="text-xs font-semibold text-[#172B4D]">
                            {formatClassLabel(cls.class_name)}
                          </span>
                          <span
                            className={cx(
                              'px-2 py-0.5 rounded text-[10px] font-semibold uppercase',
                              clr.badgeBg,
                              clr.text
                            )}
                          >
                            {clr.priority}
                          </span>
                        </div>
                        <div className="flex items-center gap-4 font-mono text-xs">
                          <span className="text-[#64748B]">
                            Conf: <strong className="text-[#172B4D]">{confStr}</strong>
                          </span>
                          <span className={cx('font-bold', clr.text)}>
                            {cls.count} detections
                          </span>
                          <span className="text-[#64748B] font-semibold w-12 text-right">
                            {cls.pct.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                      <div className="w-full bg-[#E2E8F0] h-2.5 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{ width: `${cls.pct}%`, backgroundColor: clr.hex }}
                        />
                      </div>
                    </div>
                  )
                })}
                {!summary && !error && (
                  <div className="text-xs text-[#64748B] py-6 text-center">
                    Loading classification distribution...
                  </div>
                )}
              </div>
            </section>

            {/* GNSS & Hardware Status */}
            <section className="bg-white rounded-lg border border-[#E2E8F0] p-6">
              <div className="flex items-center justify-between mb-4">
                <div className="flex flex-col">
                  <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                    Field Sync Integrity
                  </span>
                  <h2 className="text-base font-bold text-[#172B4D] m-0">
                    GNSS &amp; Hardware Status
                  </h2>
                </div>
                <span className="px-2.5 py-0.5 rounded bg-sky-50 font-mono text-xs text-[#0891B2] font-semibold border border-sky-100">
                  Standard GNSS
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                    Track Points
                  </span>
                  <span className="font-mono text-base text-[#172B4D] font-bold">
                    {corridor ? corridor.trackpoints.toLocaleString() : '—'}
                  </span>
                  <span className="text-[#64748B] text-xs flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0891B2]" aria-hidden="true" />
                    Standard 1 Hz GPX Fix (RTK not available)
                  </span>
                </div>

                <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                    RTK Telemetry
                  </span>
                  <span className="text-xs text-[#92400E] font-semibold">Not available</span>
                  <span className="text-[#64748B] text-[11px]">
                    Single-receiver GNSS (~3 s / ~17 m residual)
                  </span>
                </div>

                <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                    Camera Alignment
                  </span>
                  <span className="font-mono text-base text-[#0891B2] font-bold">
                    Forward Dashcam (Mono)
                  </span>
                  <span className="text-[#64748B] text-[11px]">
                    1280×720 keyframes ({survey?.frames_kept ?? '—'} kept /{' '}
                    {survey?.frames_rejected ?? '—'} blur-rejected)
                  </span>
                </div>

                <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                    Depth Sensor / Physical Measurements
                  </span>
                  <span className="text-xs text-[#92400E] font-semibold">Not available</span>
                  <span className="text-[#64748B] text-[11px]">
                    Monocular optical survey — visible surface defects only
                  </span>
                </div>
              </div>
            </section>
          </div>

          {/* Right Column (1/3 width) */}
          <div className="flex flex-col gap-6">
            {/* Condition Distribution Donut */}
            <section className="bg-white rounded-lg border border-[#E2E8F0] p-6 flex flex-col">
              <div className="flex items-start justify-between gap-2 mb-4">
                <div className="flex flex-col">
                  <span className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                    Health Distribution
                  </span>
                  <h2 className="text-base font-bold text-[#172B4D] m-0">
                    Condition Score (Non-ASTM)
                  </h2>
                </div>
                <span className="font-mono text-xs text-[#64748B] bg-[#F1F5F9] px-2.5 py-1 rounded font-semibold border border-[#E2E8F0] shrink-0">
                  {counts?.segments ?? '—'} Bins
                </span>
              </div>

              <div className="flex flex-col sm:flex-row xl:flex-col 2xl:flex-row items-center justify-center gap-6 my-2">
                <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
                  <svg
                    className="w-full h-full -rotate-90"
                    viewBox="0 0 100 100"
                    role="img"
                    aria-label="Road segment condition band distribution"
                  >
                    <circle
                      cx="50"
                      cy="50"
                      r={radius}
                      fill="transparent"
                      stroke="#F1F5F9"
                      strokeWidth="12"
                    />
                    {donutSegments.map((seg) => (
                      <circle
                        key={seg.band}
                        cx="50"
                        cy="50"
                        r={radius}
                        fill="transparent"
                        stroke={seg.style.hex}
                        strokeDasharray={`${seg.dash} ${circumference}`}
                        strokeDashoffset={seg.offset}
                        strokeWidth="12"
                      />
                    ))}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span className="font-mono text-xl font-bold text-[#172B4D]">
                      {corridor ? corridor.distance_km.toFixed(2) : '—'}
                    </span>
                    <span className="text-[10px] font-bold text-[#64748B] tracking-wider uppercase">
                      KM TOTAL
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-2 w-full">
                  {donutSegments.map((seg) => (
                    <div
                      key={seg.band}
                      className="flex items-center justify-between text-xs bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-2 rounded-md"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: seg.style.hex }}
                          aria-hidden="true"
                        />
                        <span className="text-[#172B4D] font-medium">{seg.style.label}</span>
                      </div>
                      <span className="font-mono text-xs text-[#172B4D] font-bold">
                        {seg.count}{' '}
                        <span className="text-[#64748B] font-normal">({seg.pct.toFixed(1)}%)</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Recent Defect Log */}
            <section className="bg-white rounded-lg border border-[#E2E8F0] p-6 flex flex-col">
              <div className="flex items-center justify-between mb-4">
                <div className="flex flex-col">
                  <span className="text-[11px] font-semibold text-[#94A3B8] uppercase tracking-wider">
                    Detection Stream
                  </span>
                  <h2 className="text-base font-bold text-[#172B4D] m-0">
                    Recent Defect Log
                  </h2>
                </div>
                <Radio className="w-5 h-5 text-[#0891B2]" aria-hidden="true" />
              </div>

              <div className="flex flex-col gap-3">
                {streamDetections.map((det) => {
                  const clr = classColor(det.class_name)
                  const code = classCode(det.class_name)
                  const confStr = det.conf != null ? `${(det.conf * 100).toFixed(1)}%` : '—'
                  return (
                    <button
                      key={det.detection_id}
                      type="button"
                      onClick={() => onSelectDetection(det.detection_id, 'Detection Explorer')}
                      className="text-left p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md hover:bg-white hover:border-[#CBD5E1] transition-all flex gap-3"
                    >
                      <div className="relative w-16 h-16 shrink-0 bg-slate-900 rounded overflow-hidden border border-[#E2E8F0]">
                        {det.image_url && (
                          <img
                            src={det.image_url}
                            alt={`${formatClassShort(det.class_name)} frame`}
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        )}
                        <span
                          className="absolute bottom-0 left-0 right-0 text-[9px] text-center font-mono text-white uppercase font-bold py-0.5"
                          style={{ backgroundColor: clr.hex }}
                        >
                          {code}
                        </span>
                      </div>
                      <div className="flex flex-col justify-between flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#172B4D] truncate">
                            {formatClassShort(det.class_name)}{' '}
                            <span className="font-mono" style={{ color: clr.hex }}>
                              {det.detection_id}
                            </span>
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-blue-50 border border-blue-100 font-mono text-[10px] font-semibold text-[#2563EB] shrink-0">
                            {confStr}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-[#64748B] flex items-center gap-1 truncate">
                          <MapPin className="w-3 h-3 text-[#94A3B8] shrink-0" aria-hidden="true" />
                          <span>
                            {det.lat != null && det.lon != null
                              ? `${det.lat.toFixed(5)}°N, ${det.lon.toFixed(5)}°E`
                              : 'Coordinates pending'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[#94A3B8] font-mono text-[10px]">
                          <span className="truncate max-w-[140px]">{det.clip_file}</span>
                          <span className="text-[#2563EB] font-semibold inline-flex items-center gap-0.5 shrink-0">
                            Inspect <ArrowRight className="w-3 h-3" aria-hidden="true" />
                          </span>
                        </div>
                      </div>
                    </button>
                  )
                })}
                {streamDetections.length === 0 && (
                  <p className="text-xs text-[#64748B] m-0 py-4 text-center">
                    No detections loaded.
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => onNavigate('Detection Explorer')}
                className="mt-4 w-full py-2 px-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-semibold text-[#2563EB] flex items-center justify-center gap-1.5 transition-colors"
              >
                <span>Open Detection Explorer ({counts?.detections ?? 0})</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}
