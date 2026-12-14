import { useMemo, useState } from 'react'
import {
  CheckCircle2,
  Clock,
  Database,
  Download,
  Film,
  MapPin,
  Route,
  Satellite,
  ScanSearch,
  Video,
} from 'lucide-react'
import type { FieldSurveysResponse, FieldSummary, PageKey } from '../types'
import { cx, downloadBlob, formatUtcToIst } from '../lib/utils'

interface SurveysProps {
  summary: FieldSummary | null
  surveys: FieldSurveysResponse | null
  onNavigate: (page: PageKey) => void
}

const PIPELINE_STAGES = [
  { num: 1, title: 'Video Input', status: 'Completed', note: '5 GPS Map Camera MP4s', tone: 'green' },
  { num: 2, title: 'Video Metadata', status: 'Completed', note: '1280×720 H.264 stream', tone: 'green' },
  { num: 3, title: 'GPS Import', status: 'Completed', note: '1,777 GPX nodes parsed', tone: 'green' },
  { num: 4, title: 'Timestamp Sync', status: 'Synced (~3s)', note: 'Filename UTC → GPX match', tone: 'cyan' },
  { num: 5, title: 'Frame Extraction', status: 'Completed', note: '822 kept / 41 rejected', tone: 'green' },
  { num: 6, title: 'Geotagging', status: 'Completed', note: '84 × 100m segment bins', tone: 'green' },
  { num: 7, title: 'DB Ingestion', status: 'Verified', note: 'roads_real.db indexed', tone: 'green' },
] as const

export default function Surveys({ summary, surveys, onNavigate }: SurveysProps) {
  const clips = surveys?.items ?? []
  const [selectedClipName, setSelectedClipName] = useState<string | null>(null)

  const activeClip = useMemo(() => {
    if (!clips.length) return null
    return (
      clips.find((c) => c.clip_file === selectedClipName) ??
      clips.find((c) => c.detection_count > 0) ??
      clips[0]
    )
  }, [clips, selectedClipName])

  const corridor = summary?.corridor
  const survey = summary?.survey

  const handleExportSurvey = () => {
    downloadBlob(
      'urbanroadai_survey_manifest.json',
      JSON.stringify({ summary_survey: survey, clips }, null, 2),
      'application/json'
    )
  }

  return (
    <div className="flex flex-col w-full bg-[#F5F7FA]">
      {/* Page Header & Survey Context Banner */}
      <div className="bg-white px-6 py-5 border-b border-[#E2E8F0] flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-col gap-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-bold text-[#172B4D] tracking-tight m-0">
                Survey Management
              </h1>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-blue-50 text-[#2563EB] border border-blue-100 font-mono text-[11px] font-semibold uppercase tracking-wider">
                <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB]" aria-hidden="true" />
                ACTIVE SURVEY • {corridor?.corridor_id ?? 'RT_20261015_AM'}
              </span>
            </div>
            <p className="text-xs text-[#64748B] max-w-3xl m-0">
              Manage road survey campaigns, dashcam video clips, 1 Hz GPX telemetry, blur-filtered
              frame extraction, and database ingestion.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleExportSurvey}
              className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-[#E2E8F0] text-[#172B4D] hover:bg-[#F8FAFC] transition-colors rounded-md text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
              <span>Export Survey Manifest</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('Detection Explorer')}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors rounded-md text-xs font-semibold"
            >
              <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Inspect Detections</span>
            </button>
          </div>
        </div>

        {/* Active Survey Metadata Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#F8FAFC] border border-[#E2E8F0] px-4 py-2.5 rounded-md text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <Route className="w-4 h-4 text-[#0891B2]" aria-hidden="true" />
              <span className="font-semibold text-[#64748B] uppercase text-[11px]">Corridor:</span>
              <span className="font-semibold text-[#172B4D]">
                {corridor?.name ?? 'Morning drive, Jnana Ganga Nagar to RVCE'}
              </span>
            </span>
            <span className="text-[#CBD5E1]">•</span>
            <span className="inline-flex items-center gap-1.5 font-mono">
              <span className="font-semibold text-[#64748B] uppercase text-[11px] font-sans">
                Date:
              </span>
              <span className="text-[#172B4D]">{survey?.survey_date ?? '2026-10-15'}</span>
            </span>
            <span className="text-[#CBD5E1]">•</span>
            <span className="inline-flex items-center gap-1.5 font-mono">
              <span className="font-semibold text-[#64748B] uppercase text-[11px] font-sans">
                Optical Sensor:
              </span>
              <span className="text-[#172B4D]">Forward Monocular (Depth: N/A)</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-[#0891B2] font-mono text-[11px] font-semibold">
            <Satellite className="w-3.5 h-3.5" aria-hidden="true" />
            Standard GNSS (Single Receiver)
          </span>
        </div>
      </div>

      <div className="p-6 flex flex-col gap-6">
        {/* Section 1: 4 Survey KPIs */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-5 rounded-lg border border-[#E2E8F0] flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                Total Surveys
              </span>
              <span className="px-2 py-0.5 rounded bg-blue-50 text-[#2563EB] font-mono text-[11px] font-semibold">
                {summary?.counts.surveys ?? 1} In DB
              </span>
            </div>
            <div className="mb-3">
              <div className="text-2xl font-bold text-[#172B4D] font-mono">
                {clips.length || 5} Video Clips
              </div>
              <span className="font-mono text-xs text-[#64748B] block mt-0.5">
                Corridor: {corridor?.corridor_id ?? 'RT_20261015_AM'}
              </span>
            </div>
            <div className="pt-2.5 border-t border-[#E2E8F0] flex items-center justify-between text-xs text-[#64748B]">
              <span>Sync Source</span>
              <span className="font-mono text-[#2563EB] font-semibold">clips_manifest.csv</span>
            </div>
          </div>

          <div className="bg-white p-5 rounded-lg border border-[#E2E8F0] flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                Survey Images / Frames
              </span>
              <span className="px-2 py-0.5 rounded bg-emerald-50 text-[#16A34A] border border-emerald-200 font-mono text-[11px] font-semibold">
                DB Ingested
              </span>
            </div>
            <div className="mb-3">
              <div className="text-2xl font-bold text-[#172B4D] font-mono">
                {surveys?.kept_frames ?? summary?.counts.images ?? 822} Kept
              </div>
              <span className="font-mono text-xs text-[#64748B] block mt-0.5">
                From {surveys?.total_frames_extracted ?? 863} extracted (
                {surveys?.rejected_frames ?? 41} blur rejected)
              </span>
            </div>
            <div className="pt-2.5 border-t border-[#E2E8F0] flex items-center justify-between text-xs text-[#64748B]">
              <span>Quality Gate</span>
              <span className="font-mono text-[#0891B2] font-semibold">OpenCV Laplacian</span>
            </div>
          </div>

          <div className="bg-white p-5 rounded-lg border border-[#E2E8F0] flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                GPS Trackpoints
              </span>
              <span className="px-2 py-0.5 rounded bg-sky-50 text-[#0891B2] font-mono text-[11px] font-semibold">
                Standard GNSS
              </span>
            </div>
            <div className="mb-3">
              <div className="text-2xl font-bold text-[#172B4D] font-mono">
                {corridor ? corridor.trackpoints.toLocaleString() : '1,777'} Nodes
              </div>
              <span className="font-mono text-xs text-[#64748B] block mt-0.5">
                1 Hz GPX log • Residual ~3 s (~17 m)
              </span>
            </div>
            <div className="pt-2.5 border-t border-[#E2E8F0] flex items-center justify-between text-xs text-[#64748B]">
              <span>Segment Bins</span>
              <span className="font-mono text-[#16A34A] font-semibold">
                {summary?.counts.segments ?? 84} × 100m
              </span>
            </div>
          </div>

          <div className="bg-white p-5 rounded-lg border border-[#E2E8F0] flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                GPS Route Distance
              </span>
              <span className="px-2 py-0.5 rounded bg-blue-50 text-[#2563EB] font-mono text-[11px] font-semibold">
                Single Run
              </span>
            </div>
            <div className="mb-3">
              <div className="text-2xl font-bold text-[#172B4D] font-mono">
                {corridor ? `${corridor.distance_km.toFixed(2)} km` : '8.33 km'}
              </div>
              <span className="font-mono text-xs text-[#64748B] block mt-0.5">
                Avg {corridor?.avg_speed_kmh ?? '—'} km/h • Moving{' '}
                {corridor?.moving_avg_speed_kmh ?? '—'} km/h
              </span>
            </div>
            <div className="pt-2.5 border-t border-[#E2E8F0] flex items-center justify-between text-xs text-[#64748B]">
              <span>Max Recorded</span>
              <span className="font-mono text-[#172B4D] font-semibold">
                {corridor?.max_speed_kmh ?? '—'} km/h
              </span>
            </div>
          </div>
        </section>

        {/* Section 2: 7-Stage Pipeline Stepper */}
        <section className="bg-white p-5 rounded-lg border border-[#E2E8F0] flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
            <div>
              <h2 className="text-base text-[#172B4D] font-bold m-0">
                Automated Ingestion &amp; Synchronization Pipeline
              </h2>
              <p className="text-xs text-[#64748B] m-0 mt-0.5">
                End-to-end execution from GPS Map Camera MP4 clips and GPX track to{' '}
                <code className="font-mono">roads_real.db</code>
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-[#166534] border border-emerald-200 font-mono text-xs font-semibold shrink-0">
              <span className="w-2 h-2 rounded-full bg-[#16A34A]" aria-hidden="true" />
              PIPELINE STATUS: 7/7 STAGES EXECUTED
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
            {PIPELINE_STAGES.map((st) => (
              <div
                key={st.num}
                className={cx(
                  'bg-white p-3 rounded-lg border-2 flex flex-col justify-between',
                  st.tone === 'cyan' ? 'border-[#0891B2]' : 'border-[#16A34A]'
                )}
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span
                      className={cx(
                        'w-6 h-6 rounded-full text-white flex items-center justify-center font-mono text-xs font-bold',
                        st.tone === 'cyan' ? 'bg-[#0891B2]' : 'bg-[#16A34A]'
                      )}
                    >
                      {st.num}
                    </span>
                    <CheckCircle2
                      className={cx(
                        'w-4 h-4',
                        st.tone === 'cyan' ? 'text-[#0891B2]' : 'text-[#16A34A]'
                      )}
                      aria-hidden="true"
                    />
                  </div>
                  <h3 className="text-xs font-bold text-[#172B4D] leading-tight mb-1 m-0">
                    {st.title}
                  </h3>
                  <span
                    className={cx(
                      'inline-block px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold mb-1.5 border',
                      st.tone === 'cyan'
                        ? 'bg-sky-50 text-[#0891B2] border-sky-200'
                        : 'bg-emerald-50 text-[#16A34A] border-emerald-200'
                    )}
                  >
                    {st.status}
                  </span>
                </div>
                <p className="font-mono text-[10px] text-[#64748B] leading-tight m-0">{st.note}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Section 3: Main Two-Column Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 7 Cols */}
          <div className="lg:col-span-7 flex flex-col gap-6">
            {/* Survey Video Clips & Frame Extraction Workspace */}
            <div className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E2E8F0] pb-4">
                <div>
                  <h2 className="text-base font-bold text-[#172B4D] m-0">
                    Survey Video Clips &amp; Frame Extraction Workspace
                  </h2>
                  <p className="text-xs text-[#64748B] m-0 mt-0.5">
                    Select any clip from <code className="font-mono">clips_manifest.csv</code> to
                    inspect extracted keyframes and detection counts
                  </p>
                </div>
                <span className="font-mono text-xs text-[#0891B2] bg-sky-50 px-3 py-1 rounded font-semibold shrink-0 border border-sky-200">
                  Source: Monocular Dashcam (H.264)
                </span>
              </div>

              {/* Active Clip Preview */}
              <div className="relative w-full h-72 bg-slate-900 rounded-lg overflow-hidden flex flex-col justify-between border border-[#E2E8F0]">
                {activeClip?.sample_image_url ? (
                  <img
                    src={activeClip.sample_image_url}
                    alt={`Sample extracted frame from ${activeClip.clip_file}`}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 text-xs gap-2">
                    <Video className="w-8 h-8" aria-hidden="true" />
                    <span>No kept frames for {activeClip?.clip_file ?? 'selected clip'}</span>
                  </div>
                )}

                <div className="relative z-10 p-3 flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-mono text-[11px] px-2.5 py-1 rounded bg-slate-950/80 text-white border border-white/10">
                    1280×720 • {activeClip?.clip_file ?? '—'}
                  </span>
                  <span className="font-mono text-[11px] px-2.5 py-1 rounded bg-[#2563EB] text-white font-bold">
                    {activeClip?.kept_frames ?? 0} KEYFRAMES KEPT
                  </span>
                </div>

                <div className="relative z-10 p-3.5 bg-gradient-to-t from-slate-950 via-slate-950/70 to-transparent flex items-center justify-between text-xs text-white font-mono">
                  <span>
                    Duration: {activeClip?.duration_s != null ? `${activeClip.duration_s.toFixed(1)} s` : '—'}
                  </span>
                  <span className="text-emerald-300">
                    {activeClip?.detection_count ?? 0} detections • {activeClip?.sync_note ?? ''}
                  </span>
                </div>
              </div>

              {/* Clips Registry Table */}
              <div className="overflow-x-auto rounded border border-[#E2E8F0]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[10px] text-[#64748B] uppercase tracking-wider font-semibold">
                      <th scope="col" className="py-2.5 px-3">Clip Filename</th>
                      <th scope="col" className="py-2.5 px-3">Start (IST)</th>
                      <th scope="col" className="py-2.5 px-3">Duration</th>
                      <th scope="col" className="py-2.5 px-3">Kept / Rej</th>
                      <th scope="col" className="py-2.5 px-3">Detections</th>
                      <th scope="col" className="py-2.5 px-3">GPS Coverage</th>
                      <th scope="col" className="py-2.5 px-3 text-right">Select</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] font-mono text-[11px]">
                    {clips.map((clip) => {
                      const isActive = activeClip?.clip_file === clip.clip_file
                      return (
                        <tr
                          key={clip.clip_file}
                          className={cx(
                            'transition-colors',
                            isActive ? 'bg-blue-50/70' : 'bg-white hover:bg-[#F8FAFC]'
                          )}
                        >
                          <th
                            scope="row"
                            className="py-2.5 px-3 font-semibold text-[#172B4D] flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <Film className="w-3.5 h-3.5 text-[#2563EB] shrink-0" aria-hidden="true" />
                            <span>{clip.clip_file}</span>
                          </th>
                          <td className="py-2.5 px-3 text-[#434655] whitespace-nowrap">
                            {formatUtcToIst(clip.gpx_start_utc)}
                          </td>
                          <td className="py-2.5 px-3 text-[#172B4D] whitespace-nowrap">
                            {clip.duration_s != null ? `${clip.duration_s.toFixed(1)} s` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-[#172B4D] whitespace-nowrap">
                            {clip.kept_frames} / {clip.rejected_frames}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-[#2563EB] whitespace-nowrap">
                            {clip.detection_count}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={cx(
                                'px-2 py-0.5 rounded font-semibold text-[10px] border',
                                clip.sync_note.includes('100%')
                                  ? 'bg-emerald-50 text-[#16A34A] border-emerald-200'
                                  : 'bg-amber-50 text-[#92400E] border-amber-200'
                              )}
                            >
                              {clip.sync_note}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setSelectedClipName(clip.clip_file)}
                              className={cx(
                                'px-2.5 py-1 rounded text-[11px] font-sans font-semibold',
                                isActive
                                  ? 'bg-[#2563EB] text-white'
                                  : 'bg-white border border-[#CBD5E1] text-[#172B4D] hover:bg-[#F1F5F9]'
                              )}
                            >
                              {isActive ? 'Selected' : 'Preview'}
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

          {/* Right 5 Cols */}
          <div className="lg:col-span-5 flex flex-col gap-6">
            {/* GPS Telemetry & Route Sync */}
            <div className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3.5">
                <div className="flex items-center gap-2 min-w-0">
                  <Satellite className="w-5 h-5 text-[#0891B2] shrink-0" aria-hidden="true" />
                  <div>
                    <h2 className="text-base font-bold text-[#172B4D] m-0">
                      GPS Telemetry &amp; Route Sync
                    </h2>
                    <span className="font-mono text-[10px] text-[#64748B]">
                      Jnana Ganga Nagar → RVCE Campus
                    </span>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded bg-sky-50 text-[#0891B2] font-mono text-[11px] font-semibold border border-sky-200 shrink-0">
                  Standard GNSS Fix
                </span>
              </div>

              <div className="bg-[#F8FAFC] p-3.5 rounded-lg border border-[#E2E8F0] flex flex-col gap-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#64748B]">GPX Track Source</span>
                  <span className="font-mono font-semibold text-[#172B4D] truncate max-w-[210px]">
                    20261015-085435_morning_college.gpx
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Route Distance</span>
                  <span className="font-mono font-bold text-[#172B4D]">
                    {corridor?.distance_km.toFixed(2) ?? '8.33'} km
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Total Trackpoints</span>
                  <span className="font-mono font-bold text-[#0891B2]">
                    {corridor?.trackpoints.toLocaleString() ?? '1,777'} pts
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Avg / Moving / Max Speed</span>
                  <span className="font-mono font-semibold text-[#172B4D]">
                    {corridor?.avg_speed_kmh ?? '—'} / {corridor?.moving_avg_speed_kmh ?? '—'} /{' '}
                    {corridor?.max_speed_kmh ?? '—'} km/h
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Sync Method</span>
                  <span className="font-mono text-[#172B4D]">Filename UTC (~3s residual)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">RTK / LiDAR Depth</span>
                  <span className="font-mono text-[#92400E] font-semibold">Not available</span>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('Geospatial Map')}
                  className="w-full py-2 px-3 bg-[#2563EB] text-white hover:bg-[#1D4ED8] rounded-md font-semibold text-xs flex items-center justify-center gap-2 transition-colors"
                >
                  <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open in Geospatial Map</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('Detection Explorer')}
                  className="w-full py-2 px-3 bg-white text-[#172B4D] hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-md font-medium text-xs flex items-center justify-center gap-2 transition-colors"
                >
                  <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Inspect Detections in Explorer</span>
                </button>
              </div>
            </div>

            {/* Lifecycle Audit Log */}
            <div className="bg-white rounded-lg border border-[#E2E8F0] p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
                <h2 className="text-base font-bold text-[#172B4D] m-0">Lifecycle Audit Log</h2>
                <span className="font-mono text-[10px] text-[#64748B] bg-[#F8FAFC] px-2 py-0.5 rounded border border-[#E2E8F0]">
                  REAL SURVEY RUN
                </span>
              </div>

              <div className="relative flex flex-col gap-4 pl-5 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-[#E2E8F0]">
                {[
                  {
                    title: 'GPX Track Imported',
                    sub: '1,777 trackpoints (08:54:35 – 09:24:15 IST)',
                    done: true,
                  },
                  {
                    title: '5 Dashcam Clips Manifested',
                    sub: 'Filename UTC timestamps matched to GPX log',
                    done: true,
                  },
                  {
                    title: '822 Keyframes Kept (41 Blur Rejected)',
                    sub: '1280×720 frames scored with OpenCV Laplacian',
                    done: true,
                  },
                  {
                    title: '348 YOLOv8s Detections Indexed',
                    sub: 'Matched to 84 × 100m route segments in roads_real.db',
                    done: true,
                  },
                  {
                    title: 'Condition Scoring & Banding Applied',
                    sub: '51 Good, 7 Fair, 7 Poor, 19 Very Poor segments',
                    done: true,
                  },
                  {
                    title: 'Field Dimensional Verification',
                    sub: 'Depth & surface area require physical on-site gauge',
                    done: false,
                  },
                ].map((ev) => (
                  <div key={ev.title} className="relative flex items-start gap-3">
                    {ev.done ? (
                      <CheckCircle2
                        className="w-4 h-4 text-[#16A34A] absolute -left-[21px] top-0.5 bg-white"
                        aria-hidden="true"
                      />
                    ) : (
                      <Clock
                        className="w-4 h-4 text-[#D97706] absolute -left-[21px] top-0.5 bg-white"
                        aria-hidden="true"
                      />
                    )}
                    <div className="flex flex-col">
                      <span className="text-xs font-semibold text-[#172B4D]">{ev.title}</span>
                      <span className="text-[11px] text-[#64748B]">{ev.sub}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded text-[11px] text-[#64748B] flex items-center gap-2">
                <Database className="w-3.5 h-3.5 text-[#0891B2] shrink-0" aria-hidden="true" />
                <span>Source DB: data/roads_real.db • Demo DB untouched</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
