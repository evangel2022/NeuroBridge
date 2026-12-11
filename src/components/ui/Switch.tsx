import type { ReactNode } from 'react'
import { cx } from '@/lib/cx'

/** Rounded track/thumb switch for boolean settings. */
export function Switch({
  checked,
  onChange,
  label,
  hint,
  disabled,
  id,
  className,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: ReactNode
  hint?: ReactNode
  disabled?: boolean
  id?: string
  className?: string
}) {
  return (
    <label
      htmlFor={id}
      className={cx(
        'flex items-center justify-between gap-3',
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        className,
      )}
    >
      <span className="min-w-0">
        <span className="block text-sm text-ink">{label}</span>
        {hint ? <span className="mt-0.5 block text-2xs leading-4 text-ink-faint">{hint}</span> : null}
      </span>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={typeof label === 'string' ? label : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx(
          'relative h-[18px] w-8 shrink-0 rounded-full border transition-colors duration-150',
          checked ? 'border-cyan/60 bg-cyan/25' : 'border-line-strong bg-surface-overlay',
        )}
      >
        <span
          className={cx(
            'absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full transition-all duration-150 ease-out',
            checked ? 'left-[15px] bg-cyan' : 'left-[3px] bg-ink-faint',
          )}
        />
      </button>
    </label>
  )
}
