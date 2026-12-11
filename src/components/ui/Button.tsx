import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { forwardRef } from 'react'
import { cx } from '@/lib/cx'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
type Size = 'sm' | 'md'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  icon?: ReactNode
  trailing?: ReactNode
  /** Renders a square icon-only button; requires `aria-label`. */
  square?: boolean
  active?: boolean
}

const base =
  'relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[5px] border font-medium transition-[background-color,border-color,color,box-shadow] duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-45 select-none'

const variants: Record<Variant, string> = {
  primary:
    'border-cyan-deep/70 bg-cyan/12 text-cyan-soft hover:bg-cyan/20 hover:border-cyan/60 active:bg-cyan/26',
  secondary:
    'border-line-strong bg-surface-overlay text-ink-muted hover:bg-surface-hover hover:text-ink hover:border-line-strong',
  ghost:
    'border-transparent bg-transparent text-ink-muted hover:bg-surface-hover hover:text-ink',
  danger:
    'border-err/40 bg-err/10 text-err hover:bg-err/18 hover:border-err/60',
}

const sizes: Record<Size, string> = {
  sm: 'h-7 px-2.5 text-xs gap-1',
  md: 'h-8 px-3 text-sm',
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, trailing, square, active, className, children, type, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      aria-pressed={active === undefined ? undefined : active}
      className={cx(
        base,
        variants[variant],
        sizes[size],
        square && (size === 'sm' ? 'w-7 px-0' : 'w-8 px-0'),
        active && 'border-cyan/55 bg-cyan/16 text-cyan-soft',
        className,
      )}
      {...rest}
    >
      {icon ? <span className="flex shrink-0 items-center">{icon}</span> : null}
      {children ? <span className="truncate">{children}</span> : null}
      {trailing ? <span className="flex shrink-0 items-center opacity-70">{trailing}</span> : null}
    </button>
  )
})
