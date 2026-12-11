import { useId, type ReactNode } from 'react'
import { cx } from '@/lib/cx'

export interface SliderProps {
  label: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  format?: (value: number) => string
  hint?: ReactNode
  disabled?: boolean
  accent?: string
  className?: string
  /** Optional tick marks rendered under the rail. */
  ticks?: readonly number[]
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
  hint,
  disabled,
  accent,
  className,
  ticks,
}: SliderProps) {
  const id = useId()
  const pct = ((value - min) / (max - min)) * 100
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-ink-muted">
          {label}
        </label>
        <output htmlFor={id} className="tnum text-xs font-medium text-ink">
          {format ? format(value) : value}
        </output>
      </div>
      <div className="relative">
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-full"
          style={
            accent
              ? ({
                  ['--rail-fill' as string]: pct,
                  background: 'transparent',
                } as React.CSSProperties)
              : undefined
          }
        />
        {accent ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full"
            style={{ width: `${pct}%`, backgroundColor: accent }}
          />
        ) : null}
      </div>
      {ticks ? (
        <div className="relative h-3" aria-hidden="true">
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute top-0 -translate-x-1/2 text-[9px] tabular text-ink-faint"
              style={{ left: `${((t - min) / (max - min)) * 100}%` }}
            >
              {t}
            </span>
          ))}
        </div>
      ) : null}
      {hint ? <p className="text-2xs leading-4 text-ink-faint">{hint}</p> : null}
    </div>
  )
}
