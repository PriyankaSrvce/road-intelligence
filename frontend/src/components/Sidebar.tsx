import {
  Box,
  LayoutDashboard,
  Map as MapIcon,
  ScanSearch,
  ClipboardCheck,
  BarChart3,
  Cpu,
  FileText,
  Settings,
  Route,
  UploadCloud,
  X,
} from 'lucide-react'
import type { FieldSummary, PageKey } from '../types'
import { cx } from '../lib/utils'

interface SidebarProps {
  page: PageKey
  onSelect: (page: PageKey) => void
  summary: FieldSummary | null
  online: boolean | null
  mobileOpen: boolean
  onCloseMobile: () => void
}

const NAV_ITEMS: Array<{ key: PageKey; label: string; icon: typeof LayoutDashboard }> = [
  { key: 'Overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'Road Inspection', label: 'Road Inspection', icon: UploadCloud },
  { key: 'Geospatial Map', label: 'Geospatial Map', icon: MapIcon },
  { key: 'Pothole Intelligence', label: 'Pothole Intelligence', icon: Box },
  { key: 'Detection Explorer', label: 'Detection Explorer', icon: ScanSearch },
  { key: 'Surveys', label: 'Surveys', icon: ClipboardCheck },
  { key: 'Analytics', label: 'Analytics', icon: BarChart3 },
  { key: 'Model Evaluation', label: 'Model Evaluation', icon: Cpu },
  { key: 'Reports', label: 'Reports', icon: FileText },
  { key: 'Settings', label: 'Settings', icon: Settings },
]

export default function Sidebar({
  page,
  onSelect,
  summary,
  online,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const detections = summary?.counts.detections ?? '—'
  const images = summary?.counts.images ?? '—'
  const corridorId = summary?.corridor.corridor_id ?? 'RT_20261015_AM'

  const content = (
    <div className="flex flex-col justify-between h-full bg-white border-r border-[#E2E8F0] select-none">
      <div className="flex flex-col min-h-0">
        {/* Brand Header */}
        <div className="h-16 px-5 border-b border-[#E2E8F0] flex items-center justify-between bg-white shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-md bg-[#2563EB] flex items-center justify-center text-white shadow-sm shrink-0">
              <Route className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-bold text-[15px] text-[#172B4D] tracking-tight truncate leading-tight">
                UrbanRoadAI
              </span>
              <span className="font-mono text-[10px] text-[#64748B] tracking-wider uppercase font-medium truncate">
                PRECISION GIS v0.2
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 rounded-md text-[#64748B] hover:text-[#172B4D] hover:bg-[#F1F5F9]"
            aria-label="Close navigation menu"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="px-3 py-4 overflow-y-auto" aria-label="Primary modules">
          <span className="font-sans text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8] px-3 block mb-2">
            Navigation Modules
          </span>
          <ul className="flex flex-col gap-1 list-none m-0 p-0">
            {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
              const active = page === key
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(key)
                      onCloseMobile()
                    }}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'w-full flex items-center justify-between px-3 py-2 rounded-md text-[13px] transition-colors text-left',
                      active
                        ? 'bg-blue-50 text-[#2563EB] border-l-2 border-[#2563EB] font-semibold'
                        : 'text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#172B4D] font-medium border-l-2 border-transparent'
                    )}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="w-[18px] h-[18px] shrink-0" aria-hidden="true" />
                      <span className="truncate">{label}</span>
                    </span>
                    {active && key === 'Analytics' && (
                      <span className="font-mono text-[9px] bg-[#2563EB] text-white px-1.5 py-0.5 rounded uppercase font-semibold">
                        Active
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        </nav>
      </div>

      {/* Bottom Telemetry Status Footer */}
      <div className="p-3 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-col gap-2.5 shrink-0">
        <div className="flex flex-col gap-1.5 p-2.5 bg-white rounded border border-[#E2E8F0]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[#64748B] uppercase tracking-wider">
              GPS Sync
            </span>
            <span className="font-mono text-[11px] text-[#0891B2] font-semibold flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#0891B2]" aria-hidden="true" />
              Standard GNSS
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[#64748B] uppercase tracking-wider">
              Pipeline
            </span>
            <span
              className={cx(
                'font-mono text-[11px] font-semibold',
                online ? 'text-[#16A34A]' : online === false ? 'text-[#DC2626]' : 'text-[#64748B]'
              )}
            >
              {online ? 'Connected' : online === false ? 'Offline' : 'Checking...'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[#64748B] uppercase tracking-wider">
              Corridor
            </span>
            <span className="font-mono text-[11px] text-[#172B4D] font-medium truncate">
              {corridorId}
            </span>
          </div>
        </div>
        <div className="px-1 py-0.5">
          <span className="text-[10px] uppercase font-semibold text-[#94A3B8] tracking-wider block mb-0.5">
            Verified Database Status
          </span>
          <p className="font-mono text-[11px] text-[#64748B] m-0">
            <span className="text-[#DC2626] font-semibold">{detections}</span> defects /{' '}
            <span className="text-[#172B4D] font-semibold">{images}</span> frames
          </p>
        </div>
      </div>
    </div>
  )

  return (
    <>
      {/* Desktop Fixed Rail */}
      <aside className="hidden lg:block fixed left-0 top-0 h-dvh w-64 z-40">
        {content}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-[#041B3C]/40 backdrop-blur-[2px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[85vw] h-dvh z-10 shadow-xl">
            {content}
          </aside>
        </div>
      )}
    </>
  )
}
