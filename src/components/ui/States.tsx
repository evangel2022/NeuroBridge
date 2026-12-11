import type { ReactNode } from 'react'
import { Loader2, AlertTriangle, RotateCcw, Cpu } from 'lucide-react'
import { cx } from '@/lib/cx'
import { Button } from './Button'

/** Full-bleed centred state for panels and canvases. */
export function StateSurface({
  icon,
  title,
  description,
  action,
  className,
  tone = 'neutral',
}: {
  icon?: ReactNode
  title: string
  description?: ReactNode
  action?: ReactNode
  className?: string
  tone?: 'neutral' | 'error'
}) {
  return (
    <div
      className={cx(
        'flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center',
        className,
      )}
    >
      <div
        className={cx(
          'flex h-9 w-9 items-center justify-center rounded-[8px] border',
          tone === 'error'
            ? 'border-err/35 bg-err/10 text-err'
            : 'border-line-strong bg-surface-overlay text-ink-muted',
        )}
      >
        {icon}
      </div>
      <div className="max-w-sm space-y-1">
        <p className="text-sm font-medium text-ink">{title}</p>
        {description ? <p className="text-xs leading-5 text-ink-dim">{description}</p> : null}
      </div>
      {action}
    </div>
  )
}

export function LoadingState({ label = 'Loading' }: { label?: string }) {
  return (
    <StateSurface
      icon={<Loader2 size={17} className="animate-spin" />}
      title={label}
      description="Preparing local anatomy model and sensor geometry."
    />
  )
}

export function ProgressBar({ value }: { value: number }) {
  return (
    <div className="h-1 w-44 overflow-hidden rounded-full bg-surface-hover" role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div
        className="h-full rounded-full bg-cyan transition-[width] duration-200 ease-out"
        style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }}
      />
    </div>
  )
}

export function ErrorState({
  title = '3D rendering unavailable',
  description,
  onRetry,
}: {
  title?: string
  description?: ReactNode
  onRetry?: () => void
}) {
  return (
    <StateSurface
      tone="error"
      icon={<AlertTriangle size={17} />}
      title={title}
      description={
        description ?? (
          <>
            WebGL 2 could not be initialised in this WebView. EEG data, waveforms and frequency
            analysis remain fully available; the anatomy browser falls back to the structure list.
          </>
        )
      }
      action={
        onRetry ? (
          <Button size="sm" icon={<RotateCcw size={12} />} onClick={onRetry}>
            Retry rendering
          </Button>
        ) : undefined
      }
    />
  )
}

/** Compact inline notice used for provenance / limitations. */
export function Notice({
  children,
  tone = 'neutral',
  icon,
  className,
}: {
  children: ReactNode
  tone?: 'neutral' | 'info' | 'warn'
  icon?: ReactNode
  className?: string
}) {
  const tones = {
    neutral: 'border-line bg-surface-panel/70 text-ink-dim',
    info: 'border-info/25 bg-info/[0.06] text-ink-muted',
    warn: 'border-warn/25 bg-warn/[0.06] text-ink-muted',
  } as const
  return (
    <div
      className={cx(
        'flex items-start gap-2 rounded-[6px] border px-2.5 py-2 text-2xs leading-4',
        tones[tone],
        className,
      )}
    >
      <span className="mt-px shrink-0 opacity-80">{icon ?? <Cpu size={11} />}</span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}
