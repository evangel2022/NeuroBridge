import type { ReactNode } from 'react'
import { cx } from '@/lib/cx'

/** A labelled metric with a large tabular value. */
export function Metric({
  label,
  value,
  unit,
  sub,
  accent,
  className,
  size = 'md',
}: {
  label: ReactNode
  value: ReactNode
  unit?: ReactNode
  sub?: ReactNode
  accent?: string
  className?: string
  size?: 'sm' | 'md' | 'lg'
}) {
  return (
    <div className={cx('flex min-w-0 flex-col gap-1', className)}>
      <span className="kicker truncate">{label}</span>
      <span className={cx('metric-value flex items-baseline gap-1', size === 'lg' && 'text-3xl', size === 'sm' && 'text-lg')}>
        <span style={accent ? { color: accent } : undefined}>{value}</span>
        {unit ? <span className="text-2xs font-medium uppercase tracking-wider text-ink-faint">{unit}</span> : null}
      </span>
      {sub ? <span className="truncate text-2xs text-ink-faint">{sub}</span> : null}
    </div>
  )
}

/** Labelled horizontal meter 0…1. */
export function Meter({
  value,
  color,
  height = 4,
  className,
  trackClassName,
}: {
  value: number
  color?: string
  height?: number
  className?: string
  trackClassName?: string
}) {
  const pct = Math.max(0, Math.min(1, value)) * 100
  return (
    <div
      className={cx('w-full overflow-hidden rounded-full bg-surface-hover', className, trackClassName)}
      style={{ height }}
      role="presentation"
    >
      <div
        className="h-full rounded-full transition-[width] duration-300 ease-out"
        style={{ width: `${pct}%`, backgroundColor: color ?? 'var(--color-cyan)' }}
      />
    </div>
  )
}

/** Definition row: label on the left, value on the right. */
export function DataRow({
  label,
  value,
  mono = true,
  className,
}: {
  label: ReactNode
  value: ReactNode
  mono?: boolean
  className?: string
}) {
  return (
    <div className={cx('flex items-center justify-between gap-3 py-[5px]', className)}>
      <span className="truncate text-xs text-ink-dim">{label}</span>
      <span className={cx('shrink-0 text-xs text-ink', mono && 'font-mono tabular')}>{value}</span>
    </div>
  )
}
