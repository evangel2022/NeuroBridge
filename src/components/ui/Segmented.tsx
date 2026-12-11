import type { ReactNode } from 'react'
import { cx } from '@/lib/cx'

/** Discrete segmented control — used for bands, quality, windows. */
export interface SegmentedOption<T extends string | number> {
  value: T
  label: ReactNode
  title?: string
  /** Optional accent colour for the active state. */
  accent?: string
}

export interface SegmentedProps<T extends string | number> {
  options: readonly SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  size?: 'sm' | 'md'
  className?: string
  ariaLabel: string
  /** Stretch each option to equal width. */
  fluid?: boolean
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  size = 'md',
  className,
  ariaLabel,
  fluid,
}: SegmentedProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cx(
        'inline-flex items-center gap-0.5 rounded-[6px] border border-line bg-surface-void/60 p-0.5',
        fluid && 'flex w-full',
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={active}
            title={option.title}
            onClick={() => onChange(option.value)}
            className={cx(
              'relative rounded-[4px] font-medium transition-colors duration-150',
              size === 'sm' ? 'h-6 px-2 text-2xs' : 'h-7 px-2.5 text-xs',
              fluid && 'flex-1',
              active
                ? 'bg-surface-hover text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)]'
                : 'text-ink-dim hover:bg-surface-overlay hover:text-ink-muted',
            )}
          >
            <span className="inline-flex items-center gap-1.5">
              {option.accent && active ? (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: option.accent }}
                />
              ) : null}
              {option.label}
            </span>
          </button>
        )
      })}
    </div>
  )
}
