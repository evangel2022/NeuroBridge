import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  Activity,
  Brain,
  Cpu,
  FlaskConical,
  Gauge,
  MapPin,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Settings2,
  Waves,
} from 'lucide-react'
import { Panel } from '@/components/ui/Panel'
import { Button } from '@/components/ui/Button'
import { StatusChip, type Tone } from '@/components/ui/Status'
import { Metric, Meter } from '@/components/ui/Metric'
import { Notice } from '@/components/ui/States'
import { WaveformCanvas } from '@/components/signals/WaveformCanvas'
import { CHANNELS } from '@/core/sim/channels'
import { BANDS, BAND_BY_ID, BAND_IDS } from '@/core/sim/bands'
import { STRUCTURE_BY_ID } from '@/core/anatomy/structures'
import { analyseAll } from '@/core/analysis/spectrum'
import { AnalysisWindows } from '@/core/data/ringBuffer'
import { store, subscribeFrames, useTransport, useUiState, type RouteId } from '@/state/store'
import { formatClock, formatHz, formatPower, formatUv } from '@/lib/format'
import { cx } from '@/lib/cx'

interface QuickAction {
  route: RouteId
  label: string
  description: string
  icon: typeof Brain
}

const QUICK_ACTIONS: QuickAction[] = [
  {
    route: 'braintwin',
    label: 'BrainTwin Studio',
    description: 'Anatomical 3D brain and sensor overlay',
    icon: Brain,
  },
  {
    route: 'signal-lab',
    label: 'Signal Lab',
    description: 'Eight-channel live waveforms',
    icon: Activity,
  },
  {
    route: 'frequency',
    label: 'Frequency Analysis',
    description: 'PSD and five-band power',
    icon: Gauge,
  },
  {
    route: 'electrodes',
    label: 'Electrode Explorer',
    description: 'Channel layout and status',
    icon: MapPin,
  },
]

interface DashboardStats {
  rms: number
  peak: number
  bandShare: Record<string, number>
  totalPower: number
  sampleCount: number
}

/** Low-rate statistics poll for the dashboard cards (4 Hz, no per-frame renders). */
function useDashboardStats(): DashboardStats {
  const [state, setState] = useState<DashboardStats>({
    rms: 0,
    peak: 0,
    bandShare: Object.fromEntries(BAND_IDS.map((id) => [id, 0])) as Record<string, number>,
    totalPower: 0,
    sampleCount: 0,
  })
  const windows = useMemo(() => new AnalysisWindows(2048), [])
  useEffect(() => {
    let last = 0
    const unsubscribe = subscribeFrames(() => {
      const now = performance.now()
      if (now - last < 400) return
      last = now
      const engine = store.engine
      const overlay = engine.getOverlay()
      const enabled = CHANNELS.filter((c) => engine.isChannelEnabled(c.id))
      const rms =
        enabled.length > 0
          ? enabled.reduce((sum, c) => sum + (overlay.channelRms[c.id] ?? 0), 0) / enabled.length
          : 0
      let peak = 0
      for (const channel of enabled) {
        const ring = engine.history.channels[channel.id]
        const n = Math.min(ring.length, 512)
        for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(ring.get(ring.length - n + i)))
      }
      let bandShare = Object.fromEntries(BAND_IDS.map((id) => [id, 0])) as Record<string, number>
      let totalPower = 0
      if (engine.history.length >= 512 && enabled.length > 0) {
        windows.fillAdaptive(engine.history)
        const analysed = analyseAll(
          Object.fromEntries(enabled.map((c) => [c.id, windows.buffers[c.id]])) as never,
          engine.getSampleRate(),
        )
        const spectra = Object.values(analysed)
        totalPower = spectra.reduce((s, x) => s + x.total, 0) / spectra.length
        bandShare = Object.fromEntries(
          BAND_IDS.map((id) => [id, spectra.reduce((s, x) => s + x.share[id], 0) / spectra.length]),
        )
      }
      setState({ rms, peak, bandShare, totalPower, sampleCount: engine.history.length })
    })
    return unsubscribe
  }, [windows])
  return state
}

export function DashboardPage() {
  const ui = useUiState()
  const transport = useTransport()
  const stats = useDashboardStats()
  const running = transport.state === 'running'
  const enabledChannels = CHANNELS.filter((c) => store.engine.isChannelEnabled(c.id))
  const band = BAND_BY_ID[ui.selectedBand]
  const params = store.engine.getParams()
  const dominant = BAND_IDS.reduce(
    (best, id) => (stats.bandShare[id] > stats.bandShare[best] ? id : best),
    BAND_IDS[0],
  )

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Overview strip */}
      <div className="grid shrink-0 grid-cols-5 gap-3">
        <OverviewCard
          icon={<Radio size={13} />}
          label="EEG source"
          value={
            <span className={cx('text-xl font-medium', running ? 'text-ok' : 'text-ink')}>
              {running ? 'Live' : transport.state === 'paused' ? 'Paused' : 'Standby'}
            </span>
          }
          detail="Synthetic generator / local"
          tone={running ? 'ok' : transport.state === 'paused' ? 'warn' : 'idle'}
          statusLabel={running ? 'Streaming' : transport.state === 'paused' ? 'Paused' : 'Idle'}
          pulse={running}
        />
        <OverviewCard
          icon={<Cpu size={13} />}
          label="Channels"
          value={
            <span className="text-xl font-medium text-ink">
              {enabledChannels.length}
              <span className="text-sm text-ink-faint">/{CHANNELS.length}</span>
            </span>
          }
          detail="10-20 sensor space"
          tone="cyan"
        />
        <OverviewCard
          icon={<Waves size={13} />}
          label="Sampling rate"
          value={<span className="text-xl font-medium text-ink">{transport.sampleRate} Hz</span>}
          detail={`${formatClock(transport.elapsed)} streamed`}
          tone="teal"
        />
        <OverviewCard
          icon={<Activity size={13} />}
          label="Mean amplitude"
          value={<span className="text-xl font-medium text-ink">{formatUv(stats.rms, 1)}</span>}
          detail={`peak ${formatUv(stats.peak, 0)}`}
          tone="violet"
        />
        <OverviewCard
          icon={<Gauge size={13} />}
          label="Dominant band"
          value={
            <span className="text-xl font-medium" style={{ color: BAND_BY_ID[dominant].color }}>
              {BAND_BY_ID[dominant].label}
            </span>
          }
          detail={stats.totalPower > 0 ? `${(stats.bandShare[dominant] * 100).toFixed(0)}% of in-band power` : 'accumulating window' }
          tone="info"
        />
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[1.6fr_1fr] gap-3">
        {/* Live preview + quick navigation */}
        <div className="flex min-h-0 flex-col gap-3">
          <Panel
            title="Live signal preview"
            hint="8 channels / simulated"
            actions={
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant={running ? 'secondary' : 'primary'}
                  icon={running ? <Pause size={11} /> : <Play size={11} />}
                  onClick={() => (running ? store.engine.pause() : store.engine.start())}
                >
                  {running ? 'Pause' : 'Start'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  square
                  icon={<RotateCcw size={12} />}
                  aria-label="Reset session"
                  onClick={() => store.resetSession()}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<ArrowRight size={11} />}
                  onClick={() => store.navigate('signal-lab')}
                >
                  Signal Lab
                </Button>
              </div>
            }
            flush
            className="min-h-0 flex-1"
          >
            <div className="h-full min-h-0 px-1.5 py-1.5">
              <WaveformCanvas timeWindow={4} amplitudeScale={1} focusedChannel={null} showGrid />
            </div>
          </Panel>

          <Panel title="Quick navigation" className="shrink-0" flush>
            <div className="grid grid-cols-4 gap-1.5 p-2">
              {QUICK_ACTIONS.map((action) => {
                const Icon = action.icon
                return (
                  <button
                    key={action.route}
                    type="button"
                    onClick={() => store.navigate(action.route)}
                    className="group flex flex-col items-start gap-2 rounded-[6px] border border-line bg-surface-panel/50 p-2.5 text-left transition-colors hover:border-line-strong hover:bg-surface-overlay"
                  >
                    <span className="flex h-7 w-7 items-center justify-center rounded-[5px] border border-line bg-surface-void text-ink-muted transition-colors group-hover:border-cyan/40 group-hover:text-cyan">
                      <Icon size={13} />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-ink">{action.label}</span>
                      <span className="mt-0.5 block truncate text-[10px] text-ink-faint">
                        {action.description}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </Panel>
        </div>

        {/* Band summary, system, workspace */}
        <div className="flex min-h-0 flex-col gap-3">
          <Panel
            title="Band activity"
            hint="synthetic / relative"
            actions={<StatusChip tone="cyan">{band.label} selected</StatusChip>}
            className="shrink-0"
          >
            <div className="space-y-1.5">
              {BANDS.map((b) => {
                const value = stats.bandShare[b.id] ?? 0
                const isSelected = ui.selectedBand === b.id
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => store.setBand(b.id)}
                    aria-pressed={isSelected}
                    className={cx(
                      'grid w-full grid-cols-[58px_1fr_42px] items-center gap-2 rounded-[4px] px-1 py-[3px] text-left transition-colors',
                      isSelected ? 'bg-surface-hover' : 'hover:bg-surface-overlay/70',
                    )}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: b.color }} />
                      <span className="text-xs" style={{ color: isSelected ? b.color : undefined }}>
                        {b.label}
                      </span>
                    </span>
                    <Meter value={value * 2.2} color={b.color} height={3} />
                    <span className="text-right font-mono text-[10px] tabular text-ink-dim">
                      {(value * 100).toFixed(0)}%
                    </span>
                  </button>
                )
              })}
            </div>
          </Panel>

          <Panel title="System" className="shrink-0">
            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
              <Metric label="Total power" value={stats.totalPower > 0 ? formatPower(stats.totalPower) : '-'} size="sm" />
              <Metric label="Sample rate" value={formatHz(transport.sampleRate)} size="sm" />
              <Metric label="Seed" value={params.seed} size="sm" />
              <Metric label="Noise" value={`${params.noise.toFixed(1)}`} size="sm" />
              <Metric
                label="Buffer"
                value={`${Math.round(stats.sampleCount / transport.sampleRate)} s`}
                size="sm"
              />
              <Metric label="Gain" value={`${params.gain.toFixed(2)}x`} size="sm" />
            </div>
          </Panel>

          <Panel
            title="Workspace"
            className="min-h-0 flex-1"
            actions={
              <Button
                size="sm"
                variant="ghost"
                icon={<Settings2 size={11} />}
                onClick={() => store.navigate('settings')}
              >
                Settings
              </Button>
            }
          >
            <div className="flex flex-col gap-1.5">
              <WorkspaceRow
                icon={<Brain size={11} />}
                label="Selected structure"
                value={ui.selectedStructure ? (STRUCTURE_BY_ID[ui.selectedStructure]?.name ?? ui.selectedStructure) : 'None selected'}
                onClick={() => store.navigate('braintwin')}
              />
              <WorkspaceRow
                icon={<MapPin size={11} />}
                label="Focused channel"
                value={ui.focusedChannel}
                onClick={() => store.navigate('electrodes')}
              />
              <WorkspaceRow
                icon={<Gauge size={11} />}
                label="Active band"
                value={`${band.label} / ${band.from}-${band.to} Hz`}
                onClick={() => store.navigate('frequency')}
              />
              <WorkspaceRow
                icon={<FlaskConical size={11} />}
                label="Experiments"
                value="3 templates / shell only"
                onClick={() => store.navigate('experiments')}
              />
            </div>
            <div className="mt-3">
              <Notice tone="warn">
                All data on this workstation is deterministically simulated. Nothing shown is a
                measurement of a person and no output is clinically valid.
              </Notice>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  )
}

function OverviewCard({
  icon,
  label,
  value,
  detail,
  tone,
  statusLabel,
  pulse,
}: {
  icon: React.ReactNode
  label: string
  value: React.ReactNode
  detail: string
  tone: Tone
  statusLabel?: string
  pulse?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-[9px] border border-line bg-surface-raised/90 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-ink-faint">
          {icon}
          <span className="kicker">{label}</span>
        </span>
        {statusLabel ? (
          <StatusChip tone={tone} pulse={pulse}>
            {statusLabel}
          </StatusChip>
        ) : (
          <span className="h-1.5 w-1.5 rounded-full bg-line-strong" aria-hidden="true" />
        )}
      </div>
      <div className="min-w-0">{value}</div>
      <span className="truncate text-[10px] text-ink-faint">{detail}</span>
    </div>
  )
}

function WorkspaceRow({
  icon,
  label,
  value,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  value: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-2 rounded-[5px] border border-transparent px-1.5 py-1.5 text-left transition-colors hover:border-line hover:bg-surface-overlay/60"
    >
      <span className="text-ink-faint">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] uppercase tracking-[0.07em] text-ink-faint">{label}</span>
        <span className="block truncate text-xs text-ink-muted">{value}</span>
      </span>
      <ArrowRight size={11} className="shrink-0 text-ink-faint" />
    </button>
  )
}
