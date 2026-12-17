import { Bell, MapPin, Menu, Search } from 'lucide-react'
import type { CorridorOption, FieldSummary, PageKey } from '../types'
import { cx } from '../lib/utils'

interface TopBarProps {
  page: PageKey
  online: boolean | null
  summary: FieldSummary | null
  areas?: CorridorOption[]
  selectedAreaId?: string
  onChangeAreaId?: (areaId: string) => void
  onOpenSearch: () => void
  onOpenMobileMenu: () => void
  onNavigate: (page: PageKey) => void
}

export default function TopBar({
  page,
  online,
  summary,
  areas = [],
  selectedAreaId = 'ALL',
  onChangeAreaId,
  onOpenSearch,
  onOpenMobileMenu,
  onNavigate,
}: TopBarProps) {
  const corridorId =
    selectedAreaId && selectedAreaId !== 'ALL'
      ? selectedAreaId
      : summary?.corridor.corridor_id ?? 'RT_20261015_AM'
  const distanceKm = summary?.corridor.distance_km ?? 8.33
  const veryPoorCount =
    summary?.condition_distribution.find((b) => b.band === 'very_poor')?.count ?? 0

  return (
    <header className="sticky top-0 h-16 bg-white/95 backdrop-blur-md border-b border-[#E2E8F0] z-30 flex items-center justify-between px-4 lg:px-6 gap-3 no-print">
      {/* Left: Mobile Trigger + Breadcrumbs */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden p-2 -ml-1 rounded-md text-[#64748B] hover:text-[#172B4D] hover:bg-[#F1F5F9]"
          aria-label="Open navigation menu"
        >
          <Menu className="w-5 h-5" aria-hidden="true" />
        </button>
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 min-w-0">
          <span className="hidden sm:inline font-mono text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
            URBANROADAI
          </span>
          <span className="hidden sm:inline text-[#CBD5E1] text-xs">/</span>
          <span className="hidden md:inline font-mono text-[11px] font-semibold tracking-wider text-[#64748B] uppercase truncate">
            {corridorId}
          </span>
          <span className="hidden md:inline text-[#CBD5E1] text-xs">/</span>
          <span className="text-sm font-semibold text-[#2563EB] truncate">{page}</span>
        </nav>
      </div>

      {/* Center: Quick Command Search Trigger */}
      <div className="hidden sm:flex items-center flex-1 max-w-md mx-2">
        <button
          type="button"
          onClick={onOpenSearch}
          className="w-full flex items-center justify-between gap-2 bg-[#F8FAFC] hover:bg-white border border-[#CBD5E1] rounded-md px-3 py-1.5 text-xs text-[#94A3B8] hover:border-[#2563EB] transition-colors text-left"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="w-3.5 h-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
            <span className="truncate">Search coordinates, defect ID, segment or clip...</span>
          </span>
          <kbd className="font-mono text-[10px] bg-white px-1.5 py-0.5 rounded text-[#64748B] border border-[#E2E8F0] shrink-0">
            Ctrl + K
          </kbd>
        </button>
      </div>

      {/* Right: Connection Status, Corridor Pill, Notifications, Team */}
      <div className="flex items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={onOpenSearch}
          className="sm:hidden p-2 rounded-md text-[#64748B] hover:text-[#172B4D] hover:bg-[#F1F5F9]"
          aria-label="Search workspace"
        >
          <Search className="w-4 h-4" aria-hidden="true" />
        </button>

        {/* Field Data Connection Pill */}
        <div
          className={cx(
            'hidden xl:flex items-center gap-2 px-3 py-1 rounded-full border',
            online
              ? 'bg-emerald-50 border-emerald-200 text-[#16A34A]'
              : online === false
              ? 'bg-red-50 border-red-200 text-[#DC2626]'
              : 'bg-slate-50 border-[#E2E8F0] text-[#64748B]'
          )}
        >
          <span
            className={cx(
              'w-2 h-2 rounded-full',
              online ? 'bg-[#16A34A]' : online === false ? 'bg-[#DC2626]' : 'bg-[#94A3B8]'
            )}
            aria-hidden="true"
          />
          <span className="font-mono text-[11px] font-semibold tracking-wide uppercase">
            {online ? 'FIELD DATA CONNECTED' : online === false ? 'API OFFLINE' : 'CHECKING API'}
          </span>
        </div>

        {/* Area / Corridor Selector Pill */}
        <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
          <MapPin className="w-3.5 h-3.5 text-[#0891B2] shrink-0" aria-hidden="true" />
          <select
            aria-label="Global area / corridor selector"
            value={selectedAreaId}
            onChange={(e) => onChangeAreaId?.(e.target.value)}
            className="bg-transparent font-mono text-xs text-[#172B4D] font-medium focus:outline-none max-w-[205px]"
          >
            <option value="ALL">All Areas ({areas.length || 3})</option>
            {areas.map((a) => (
              <option key={a.corridor_id} value={a.corridor_id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>

        {/* Priority Alert Indicator */}
        <button
          type="button"
          onClick={() => onNavigate('Analytics')}
          className="relative p-1.5 text-[#64748B] hover:text-[#172B4D] rounded-md hover:bg-[#F1F5F9] transition-colors"
          title={`${veryPoorCount} Very Poor segments require review`}
          aria-label={`View alerts (${veryPoorCount} very poor segments)`}
        >
          <Bell className="w-5 h-5" aria-hidden="true" />
          {veryPoorCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 bg-[#DC2626] text-white font-mono text-[9px] rounded-full flex items-center justify-center font-bold">
              {veryPoorCount}
            </span>
          )}
        </button>

        {/* Team Identity */}
        <div className="flex items-center gap-2.5 pl-2.5 border-l border-[#E2E8F0]">
          <div className="w-8 h-8 rounded-full bg-[#2563EB] text-white flex items-center justify-center font-mono text-xs font-bold shrink-0">
            UR
          </div>
          <div className="hidden md:flex flex-col text-left">
            <span className="text-xs font-semibold text-[#172B4D] leading-tight">
              RVCE Team 11
            </span>
            <span className="text-[10px] text-[#64748B] tracking-tight">
              Road Intelligence Lab
            </span>
          </div>
        </div>
      </div>
    </header>
  )
}
