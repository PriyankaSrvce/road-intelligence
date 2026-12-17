import { bandStyle, cx } from '../lib/utils'

interface ConditionBadgeProps {
  band: string | null | undefined
  className?: string
}

export default function ConditionBadge({ band, className }: ConditionBadgeProps) {
  const style = bandStyle(band)
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 px-2 py-0.5 rounded border font-mono text-[11px] font-semibold uppercase tracking-wide',
        style.badgeClass,
        className
      )}
    >
      <span
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{ backgroundColor: style.hex }}
        aria-hidden="true"
      />
      <span>{style.label}</span>
    </span>
  )
}
