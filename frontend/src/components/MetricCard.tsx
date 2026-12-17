import { cx } from '../lib/utils'

interface MetricCardProps {
  label: string
  badge: string
  badgeTone?: 'blue' | 'cyan' | 'red' | 'amber' | 'green'
  value: string
  unit?: string
  footerLeft: string
  footerRight: string
  footerTone?: 'default' | 'green' | 'cyan' | 'red' | 'amber'
  valueTone?: 'default' | 'red'
}

const BADGE_CLASSES = {
  blue: 'bg-blue-50 text-[#2563EB] border-blue-100',
  cyan: 'bg-sky-50 text-[#0891B2] border-sky-100',
  red: 'bg-red-50 text-[#DC2626] border-red-100',
  amber: 'bg-amber-50 text-[#D97706] border-amber-100',
  green: 'bg-emerald-50 text-[#16A34A] border-emerald-200',
}

const FOOTER_CLASSES = {
  default: 'text-[#172B4D]',
  green: 'text-[#16A34A]',
  cyan: 'text-[#0891B2]',
  red: 'text-[#DC2626]',
  amber: 'text-[#D97706]',
}

export default function MetricCard({
  label,
  badge,
  badgeTone = 'blue',
  value,
  unit,
  footerLeft,
  footerRight,
  footerTone = 'default',
  valueTone = 'default',
}: MetricCardProps) {
  return (
    <div className="bg-white p-5 rounded-lg border border-[#E2E8F0] flex flex-col justify-between hover:border-[#CBD5E1] transition-colors min-h-[132px]">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
          {label}
        </span>
        <span
          className={cx(
            'px-2 py-0.5 rounded border font-mono text-[11px] font-semibold shrink-0',
            BADGE_CLASSES[badgeTone]
          )}
        >
          {badge}
        </span>
      </div>

      <div className="my-2 flex items-baseline gap-2 flex-wrap">
        <span
          className={cx(
            'font-mono text-3xl font-bold tracking-tight',
            valueTone === 'red' ? 'text-[#DC2626]' : 'text-[#172B4D]'
          )}
        >
          {value}
        </span>
        {unit && <span className="text-xs font-medium text-[#64748B]">{unit}</span>}
      </div>

      <div className="flex items-center justify-between gap-2 text-xs text-[#64748B] pt-2 border-t border-[#F1F5F9]">
        <span className="truncate">{footerLeft}</span>
        <span className={cx('font-mono font-semibold shrink-0', FOOTER_CLASSES[footerTone])}>
          {footerRight}
        </span>
      </div>
    </div>
  )
}
