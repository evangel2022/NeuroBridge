import type { ReactNode } from 'react'
import { cx } from '@/lib/cx'

export type Tone = 'ok' | 'warn' | 'err' | 'info' | 'idle' | 'cyan' | 'violet' | 'teal'

const toneDot: Record<Tone, string> = {
  ok: 'bg-ok',
  warn: 'bg-warn',
  err: 'bg-err',
  info: 'bg-info',
  idle: 'bg-ink-faint',
  cyan: 'bg-cyan',
  violet: 'bg-violet',
  teal: 'bg-teal',
}

const toneChip: Record<Tone, string> = {
  ok: 'border-ok/30 bg-ok/10 text-ok',
  warn: 'border-warn/30 bg-warn/10 text-warn',
  err: 'border-err/30 bg-err/10 text-err',
  info: 'border-info/30 bg-info/10 text-info',
  idle: 'border-line-strong bg-surface-overlay text-ink-dim',
  cyan: 'border-cyan/30 bg-cyan/10 text-cyan-soft',
  violet: 'border-violet/30 bg-violet/10 text-violet-soft',
  teal: 'border-teal/30 bg-teal/10 text-teal-soft',
}

export function StatusDot({
  tone = 'idle',
  pulse = false,
  className,
}: {
  tone?: Tone
  pulse?: boolean
  className?: string
}) {
  return (
    <span className={cx('relative flex h-1.5 w-1.5 shrink-0', className)} aria-hidden="true">
      {pulse ? (
        <span
          className={cx('absolute inline-flex h-full w-full animate-ping rounded-full opacity-60', toneDot[tone])}
        />
      ) : null}
      <span className={cx('relative inline-flex h-full w-full rounded-full', toneDot[tone])} />
    </span>
  )
}

export function StatusChip({
  tone = 'idle',
  children,
  pulse,
  className,
}: {
  tone?: Tone
  children: ReactNode
  pulse?: boolean
  className?: string
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-[3px] text-2xs font-medium leading-none',
        toneChip[tone],
        className,
      )}
    >
      <StatusDot tone={tone} pulse={pulse} />
      {children}
    </span>
  )
}
