import type { ReactNode } from 'react'
import { cx } from '@/lib/cx'

/** Anatomically neutral band identity glyph: symbol + name + range. */
export function BandBadge({
  symbol,
  label,
  range,
  color,
  active,
  onClick,
  children,
  className,
  title,
}: {
  symbol: ReactNode
  label: ReactNode
  range?: ReactNode
  color: string
  active?: boolean
  onClick?: () => void
  children?: ReactNode
  className?: string
  title?: string
}) {
  const Comp = onClick ? 'button' : 'div'
  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      aria-pressed={onClick ? active : undefined}
      title={title}
      className={cx(
        'group relative flex w-full items-center gap-2 rounded-[6px] border px-2 py-1.5 text-left transition-colors duration-150',
        active
          ? 'border-line-strong bg-surface-hover'
          : onClick && 'border-line bg-surface-panel/60 hover:border-line-strong hover:bg-surface-overlay',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cx('h-6 w-[2px] shrink-0 rounded-full transition-opacity', !active && onClick && 'opacity-55 group-hover:opacity-90')}
        style={{ backgroundColor: color }}
      />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className="text-sm font-medium leading-none" style={{ color }}>
          {symbol}
        </span>
        <span className="truncate text-xs font-medium text-ink">{label}</span>
        {range ? <span className="shrink-0 font-mono text-[10px] text-ink-faint">{range}</span> : null}
      </span>
      {children}
    </Comp>
  )
}
