import type { ReactNode } from 'react'
import { cx } from '@/lib/cx'

export interface PanelProps {
  title?: ReactNode
  /** Small caption placed after the title (e.g. units or provenance). */
  hint?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
  /** Removes the body padding, for canvases that fill the panel. */
  flush?: boolean
  id?: string
}

export function Panel({ title, hint, actions, children, className, bodyClassName, flush, id }: PanelProps) {
  return (
    <section id={id} className={cx('panel', className)}>
      {title ? (
        <header className="panel-head">
          {/* Titles wrap rather than truncate: long anatomical names must stay
              readable in narrow rails. `min-w-0` keeps the flex child shrinkable. */}
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h2 className="panel-title min-w-0 break-words">{title}</h2>
            {hint ? (
              <span className="shrink-0 text-2xs font-medium uppercase tracking-[0.09em] text-ink-faint">
                {hint}
              </span>
            ) : null}
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
        </header>
      ) : null}
      <div className={cx(flush ? 'min-h-0 flex-1' : 'panel-body min-h-0 flex-1', bodyClassName)}>{children}</div>
    </section>
  )
}
