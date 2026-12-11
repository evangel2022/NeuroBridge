import { useEffect, useState } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { StatusChip } from '@/components/ui/Status'
import { BandBadge } from '@/components/ui/BandBadge'
import { BANDS } from '@/core/sim/bands'
import { CHANNELS } from '@/core/sim/channels'
import { store, useTransport, useUiState } from '@/state/store'
import { formatClock, formatHz } from '@/lib/format'
import { cx } from '@/lib/cx'

/** Brand mark drawn inline so no external asset is required. */
function BrandMark() {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true" className="shrink-0">
      <rect x="0.5" y="0.5" width="25" height="25" rx="6.5" fill="#0c131f" stroke="#1d2838" />
      <ellipse cx="13" cy="13" rx="8.4" ry="7.2" fill="none" stroke="#22d3ee" strokeOpacity="0.55" strokeWidth="1.1" />
      <path
        d="M5.4 14.2c2.1 0 2.5-4.4 4.3-4.4s2.2 6.4 4 6.4 2.1-5.1 3.9-5.1 2.2 3.1 4 3.1"
        fill="none"
        stroke="url(#nbmark)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="13" cy="13" r="1.5" fill="#a5f3fc" />
      <defs>
        <linearGradient id="nbmark" x1="5" y1="13" x2="22" y2="13" gradientUnits="userSpaceOnUse">
          <stop stopColor="#8b5cf6" />
          <stop offset="1" stopColor="#14b8a6" />
        </linearGradient>
      </defs>
    </svg>
  )
}

function TransportControls({ compact = false }: { compact?: boolean }) {
  const transport = useTransport()
  const state = transport.state
  const running = state === 'running'
  return (
    <div className="flex items-center gap-1.5">
      <Button
        size="sm"
        variant={running ? 'secondary' : 'primary'}
        onClick={() => (running ? store.engine.pause() : store.engine.start())}
        icon={running ? <Pause size={12} /> : <Play size={12} />}
        aria-label={running ? 'Pause simulated EEG' : 'Start simulated EEG'}
      >
        {compact ? null : running ? 'Pause' : state === 'paused' ? 'Resume' : 'Start'}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        square
        onClick={() => store.resetSession()}
        icon={<RotateCcw size={13} />}
        aria-label="Reset the simulated EEG session"
        title="Reset session"
      />
    </div>
  )
}

/** Global band switcher: present on every route so band changes are always testable. */
export function BandSwitcher() {
  const { selectedBand } = useUiState()
  return (
    <div
      role="radiogroup"
      aria-label="Frequency band"
      className="flex items-center gap-1 rounded-[7px] border border-line bg-surface-void/70 p-1"
    >
      {BANDS.map((band) => {
        const active = band.id === selectedBand
        return (
          <button
            key={band.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => store.setBand(band.id)}
            title={`${band.label} ${band.from}–${band.to} Hz`}
            className={cx(
              'flex h-6 items-center gap-1.5 rounded-[4px] px-2 text-2xs font-medium transition-colors duration-150',
              active ? 'bg-surface-hover text-ink' : 'text-ink-dim hover:bg-surface-overlay hover:text-ink-muted',
            )}
          >
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: band.color, opacity: active ? 1 : 0.55 }}
            />
            <span className="tabular">{band.symbol}</span>
            <span className="hidden xl:inline">{band.label}</span>
          </button>
        )
      })}
    </div>
  )
}

export function TopBar({ children }: { children?: React.ReactNode }) {
  const ui = useUiState()
  const transport = useTransport()
  const [clock, setClock] = useState(() => new Date())

  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  const enabledCount = CHANNELS.filter((c) => store.engine.isChannelEnabled(c.id)).length
  const band = BANDS.find((b) => b.id === ui.selectedBand)!

  return (
    <header className="relative z-20 flex h-12 shrink-0 items-center gap-4 border-b border-line bg-surface-base/95 px-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <BrandMark />
        <div className="min-w-0 leading-tight">
          <div className="flex items-baseline gap-1.5">
            <span className="truncate text-sm font-semibold tracking-[-0.01em] text-ink">NeuroBridge</span>
            <span className="text-sm font-normal text-ink-dim">Studio</span>
          </div>
          <span className="block text-[9px] font-medium uppercase tracking-[0.13em] text-ink-faint">
            Visual MVP · Simulated
          </span>
        </div>
      </div>

      <div className="h-5 w-px bg-line" aria-hidden="true" />

      <div className="flex items-center gap-2 text-2xs text-ink-dim">
        <StatusChip tone={transport.state === 'running' ? 'ok' : transport.state === 'paused' ? 'warn' : 'idle'} pulse={transport.state === 'running'}>
          {transport.state === 'running' ? 'Streaming' : transport.state === 'paused' ? 'Paused' : 'Idle'}
        </StatusChip>
        <span className="hidden items-center gap-1 lg:flex">
          <span className="text-ink-faint">Clock</span>
          <span className="font-mono tabular text-ink-muted">{formatClock(transport.elapsed)}</span>
        </span>
        <span className="hidden items-center gap-1 lg:flex">
          <span className="text-ink-faint">fs</span>
          <span className="font-mono tabular text-ink-muted">{formatHz(transport.sampleRate)}</span>
        </span>
        <span className="hidden items-center gap-1 xl:flex">
          <span className="text-ink-faint">Ch</span>
          <span className="font-mono tabular text-ink-muted">
            {enabledCount}/{CHANNELS.length}
          </span>
        </span>
      </div>

      <div className="flex flex-1 justify-center">{children}</div>

      <div className="flex items-center gap-3">
        <div className="hidden items-center gap-2 2xl:flex">
          <span className="kicker">Band</span>
          <BandBadge
            symbol={band.symbol}
            label={band.label}
            range={`${band.from}–${band.to} Hz`}
            color={band.color}
            active
            className="w-auto py-1"
          />
        </div>
        <div className="hidden h-5 w-px bg-line 2xl:block" aria-hidden="true" />
        <TransportControls />
        <div className="h-5 w-px bg-line" aria-hidden="true" />
        <div className="hidden text-right leading-tight lg:block">
          <div className="text-2xs font-medium text-ink-muted">Local session</div>
          <div className="font-mono text-[10px] tabular text-ink-faint">
            {clock.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}
          </div>
        </div>
      </div>
    </header>
  )
}

export { TransportControls }
