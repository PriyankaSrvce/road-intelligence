import { useEffect, useMemo, useRef, useState } from 'react'
import { MapPin, Search, Target, X, Layers } from 'lucide-react'
import type { FieldDetection, FieldSummary, PageKey } from '../types'
import { classColor, formatClassShort } from '../lib/utils'

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  detections: FieldDetection[]
  summary: FieldSummary | null
  onSelectDetection: (detectionId: string, targetPage: PageKey) => void
  onSelectPage: (page: PageKey) => void
}

const MODULES: Array<{ page: PageKey; desc: string }> = [
  { page: 'Overview', desc: 'Network metrics, class distribution & GNSS status' },
  { page: 'Road Inspection', desc: 'Upload road videos/images & run YOLOv8s inspection' },
  { page: 'Geospatial Map', desc: 'MapLibre GL JS corridor, satellite/hybrid & heatmap' },
  { page: 'Pothole Intelligence', desc: '3D cavity mesh simulation, volume & monocular depth' },
  { page: 'Detection Explorer', desc: 'Frame inspection, bounding boxes & triage' },
  { page: 'Surveys', desc: 'Clips manifest, extraction pipeline & audit log' },
  { page: 'Analytics', desc: 'Spatial density, chainage profile & triage matrix' },
  { page: 'Model Evaluation', desc: 'YOLOv8s vs YOLO11s, Bengaluru zero-shot & review' },
  { page: 'Reports', desc: 'Export verified CSV, GeoJSON & condition dossiers' },
  { page: 'Settings', desc: 'Database backend, API health & calibration info' },
]

export default function CommandPalette({
  open,
  onClose,
  detections,
  summary,
  onSelectDetection,
  onSelectPage,
}: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
      setQuery('')
      setTimeout(() => inputRef.current?.focus(), 0)
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    const matchedModules = MODULES.filter(
      (m) => !q || m.page.toLowerCase().includes(q) || m.desc.toLowerCase().includes(q)
    ).slice(0, 4)

    const matchedSegments = (summary?.segments ?? [])
      .filter(
        (s) =>
          !q ||
          s.segment_id.toLowerCase().includes(q) ||
          (s.band ?? '').toLowerCase().includes(q)
      )
      .slice(0, 4)

    const matchedDetections = detections
      .filter(
        (d) =>
          !q ||
          d.detection_id.toLowerCase().includes(q) ||
          d.class_name.toLowerCase().includes(q) ||
          (d.segment_id ?? '').toLowerCase().includes(q) ||
          d.clip_file.toLowerCase().includes(q) ||
          (d.lat != null && `${d.lat},${d.lon}`.includes(q))
      )
      .slice(0, 6)

    return { matchedModules, matchedSegments, matchedDetections }
  }, [query, detections, summary])

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose()
      }}
      aria-labelledby="command-palette-title"
      className="p-0 rounded-xl border border-[#CBD5E1] bg-white shadow-2xl w-full max-w-xl backdrop:bg-[#041B3C]/40 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex flex-col">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[#E2E8F0]">
          <Search className="w-4 h-4 text-[#64748B] shrink-0" aria-hidden="true" />
          <h2 id="command-palette-title" className="sr-only">
            Search UrbanRoadAI workspace
          </h2>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search detection ID (DET-0001), class, segment (RT_042), or module..."
            className="w-full text-sm text-[#172B4D] placeholder:text-[#94A3B8] bg-transparent border-0 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-[#64748B] hover:text-[#172B4D] hover:bg-[#F1F5F9]"
            aria-label="Close search"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[420px] overflow-y-auto p-3 flex flex-col gap-4">
          {results.matchedModules.length > 0 && (
            <div>
              <span className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                Modules
              </span>
              <div className="mt-1 flex flex-col gap-0.5">
                {results.matchedModules.map((m) => (
                  <button
                    key={m.page}
                    type="button"
                    onClick={() => {
                      onSelectPage(m.page)
                      onClose()
                    }}
                    className="flex items-center justify-between px-2.5 py-2 rounded-md hover:bg-[#F1F5F9] text-left transition-colors"
                  >
                    <span className="flex items-center gap-2.5">
                      <Layers className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
                      <span className="text-xs font-semibold text-[#172B4D]">{m.page}</span>
                    </span>
                    <span className="text-[11px] text-[#64748B] truncate max-w-[260px]">
                      {m.desc}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {results.matchedDetections.length > 0 && (
            <div>
              <span className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                Field Detections ({detections.length} indexed)
              </span>
              <div className="mt-1 flex flex-col gap-0.5">
                {results.matchedDetections.map((d) => {
                  const clr = classColor(d.class_name)
                  return (
                    <button
                      key={d.detection_id}
                      type="button"
                      onClick={() => {
                        onSelectDetection(d.detection_id, 'Detection Explorer')
                        onClose()
                      }}
                      className="flex items-center justify-between px-2.5 py-2 rounded-md hover:bg-[#F1F5F9] text-left transition-colors"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Target className="w-4 h-4 shrink-0" style={{ color: clr.hex }} aria-hidden="true" />
                        <span className="font-mono text-xs font-bold text-[#172B4D]">
                          {d.detection_id}
                        </span>
                        <span className="text-xs text-[#434655] truncate">
                          {formatClassShort(d.class_name)}
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-[#64748B] shrink-0">
                        {d.conf != null ? `${(d.conf * 100).toFixed(1)}%` : '—'} •{' '}
                        {d.segment_id ?? 'Unmatched'}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {results.matchedSegments.length > 0 && (
            <div>
              <span className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                Road Segments
              </span>
              <div className="mt-1 flex flex-col gap-0.5">
                {results.matchedSegments.map((s) => (
                  <button
                    key={s.segment_id}
                    type="button"
                    onClick={() => {
                      onSelectPage('Geospatial Map')
                      onClose()
                    }}
                    className="flex items-center justify-between px-2.5 py-2 rounded-md hover:bg-[#F1F5F9] text-left transition-colors"
                  >
                    <span className="flex items-center gap-2.5">
                      <MapPin className="w-4 h-4 text-[#0891B2]" aria-hidden="true" />
                      <span className="font-mono text-xs font-semibold text-[#172B4D]">
                        {s.segment_id}
                      </span>
                      <span className="text-xs text-[#64748B]">
                        km {s.start_km.toFixed(2)}–{s.end_km.toFixed(2)}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      {s.n_defects} defects • {s.band ?? 'unscored'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-4 py-2 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between text-[11px] text-[#64748B] font-mono">
          <span>Click any result to jump directly</span>
          <span>ESC to close</span>
        </div>
      </div>
    </dialog>
  )
}
