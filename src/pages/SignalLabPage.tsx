import { useEffect, useMemo, useState } from 'react'
import { Pause, Play, RotateCcw, Square, Activity, ArrowLeftRight } from 'lucide-react'
import { Panel } from '@/components/ui/Panel'
import { Button } from '@/components/ui/Button'
import { StatusChip } from '@/components/ui/Status'
import { Segmented } from '@/components/ui/Segmented'
import { Slider } from '@/components/ui/Slider'
import { Notice, StateSurface } from '@/components/ui/States'
import { WaveformCanvas } from '@/components/signals/WaveformCanvas'
import { CHANNELS } from '@/core/sim/channels'
import { BAND_BY_ID } from '@/core/sim/bands'
import { store, useTransport, useUiState } from '@/state/store'
import { formatClock, formatHz, formatUv } from '@/lib/format'
import { cx } from '@/lib/cx'
import { subscribeFrames } from '@/state/store'

const WINDOWS = [
  { value: 1, label: '1 s' },
  { value: 2, label: '2 s' },
  { value: 4, label: '4 s' },
  { value: 6, label: '6 s' },
  { value: 8, label: '8 s' },
  { value: 10, label: '10 s' },
] as const

const AMPLITUDES = [
  { value: 0.5, label: '0.5×' },
  { value: 1, label: '1×' },
  { value: 2, label: '2×' },
  { value: 4, label: '4×' },
] as const

/** Live per-channel RMS readout, updated at a low rate to avoid re-render churn. */
function useChannelStats() {
  const [stats, setStats] = useState<Record<string, { rms: number; peak: number }>>({})
  useEffect(() => {
    let last = 0
    const unsubscribe = subscribeFrames(() => {
      const now = performance.now()
      if (now - last < 250) return
      last = now
      const overlay = store.engine.getOverlay()
      const next: Record<string, { rms: number; peak: number }> = {}
      for (const channel of CHANNELS) {
        const ring = store.engine.history.channels[channel.id]
        const n = Math.min(ring.length, store.engine.getSampleRate() * 2)
        let sum = 0
        let peak = 0
        for (let i = 0; i < n; i++) {
          const value = ring.get(ring.length - n + i)
          sum += value * value
          if (Math.abs(value) > peak) peak = Math.abs(value)
        }
        next[channel.id] = {
          rms: n > 0 ? Math.sqrt(sum / n) : overlay.channelRms[channel.id] ?? 0,
          peak,
        }
      }
      setStats(next)
    })
    return unsubscribe
  }, [])
  return stats
}

export function SignalLabPage() {
  const ui = useUiState()
  const transport = useTransport()
  const stats = useChannelStats()
  const running = transport.state === 'running'
  const band = BAND_BY_ID[ui.selectedBand]

  const enabled = useMemo(
    () => CHANNELS.filter((channel) => store.engine.isChannelEnabled(channel.id)),
    // Recompute when the transport snapshot changes (enable/disable emits one).
    [transport.sampleIndex === -1, ui],
  )
  void enabled

  const controls = (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        size="sm"
        variant={running ? 'secondary' : 'primary'}
        onClick={() => (running ? store.engine.pause() : store.engine.start())}
        icon={running ? <Pause size={12} /> : <Play size={12} />}
      >
        {running ? 'Pause' : transport.state === 'paused' ? 'Resume' : 'Start'}
      </Button>
      <Button size="sm" variant="secondary" onClick={() => store.engine.stop()} icon={<Square size={11} />} disabled={transport.state === 'idle'}>
        Stop
      </Button>
      <Button size="sm" variant="ghost" onClick={() => store.resetSession()} icon={<RotateCcw size={12} />}>
        Reset
      </Button>
    </div>
  )

  const allEnabled = CHANNELS.every((c) => store.engine.isChannelEnabled(c.id))
  const noneEnabled = CHANNELS.every((c) => !store.engine.isChannelEnabled(c.id))

  return (
    <div className="flex h-full min-h-0 gap-3">
      {/* Chart column */}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <Panel
          title="Eight-channel EEG"
          hint={`${transport.sampleRate} Hz · simulated · ${band.label} emphasis`}
          actions={controls}
          flush
          className="min-h-0 flex-[1.6]"
        >
          <div className="relative h-full min-h-0">
            <WaveformCanvas
              timeWindow={ui.timeWindowSeconds}
              amplitudeScale={ui.amplitudeScale}
              focusedChannel={ui.focusedChannel}
            />
            <div className="pointer-events-none absolute right-3 top-2.5 flex items-center gap-2">
              <span className="rounded border border-line bg-surface-raised/90 px-1.5 py-0.5 font-mono text-[10px] tabular text-ink-dim">
                {formatClock(transport.elapsed)}
              </span>
              <span className="rounded border border-line bg-surface-raised/90 px-1.5 py-0.5 font-mono text-[10px] tabular text-ink-dim">
                {ui.timeWindowSeconds} s window
              </span>
              <span className="rounded border border-line bg-surface-raised/90 px-1.5 py-0.5 font-mono text-[10px] tabular text-ink-dim">
                {ui.amplitudeScale}× gain
              </span>
            </div>
            {noneEnabled ? (
              <div className="absolute inset-0 flex items-center justify-center bg-surface-void/70">
                <StateSurface
                  icon={<Activity size={16} />}
                  title="No channels enabled"
                  description="Enable at least one channel to display its waveform."
                  action={
                    <Button size="sm" onClick={() => store.setAllChannelsEnabled(true)}>
                      Enable all channels
                    </Button>
                  }
                />
              </div>
            ) : null}
          </div>
        </Panel>

        <Panel title="Display controls" className="shrink-0">
          <div className="grid grid-cols-[auto_auto_1fr] items-start gap-x-6 gap-y-3">
            <div className="space-y-2">
              <span className="kicker block">Time window</span>
              <Segmented
                ariaLabel="Time window"
                options={WINDOWS}
                value={ui.timeWindowSeconds as 1 | 2 | 4 | 6 | 8 | 10}
                onChange={(v) => store.setTimeWindow(v)}
                size="sm"
              />
            </div>
            <div className="space-y-2">
              <span className="kicker block">Amplitude</span>
              <Segmented
                ariaLabel="Amplitude scaling"
                options={AMPLITUDES}
                value={ui.amplitudeScale as 0.5 | 1 | 2 | 4}
                onChange={(v) => store.setAmplitudeScale(v)}
                size="sm"
              />
            </div>
            <div className="flex justify-end gap-1.5 pt-5">
              <Button size="sm" variant="ghost" onClick={() => store.setAllChannelsEnabled(!allEnabled)}>
                {allEnabled ? 'Disable all' : 'Enable all'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon={<ArrowLeftRight size={12} />}
                onClick={() => {
                  const index = CHANNELS.findIndex((c) => c.id === ui.focusedChannel)
                  store.setFocusedChannel(CHANNELS[(index + 1) % CHANNELS.length].id)
                }}
              >
                Cycle focus
              </Button>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-x-6">
            <Slider
              label="Amplitude scale"
              value={ui.amplitudeScale}
              min={0.25}
              max={4}
              step={0.05}
              onChange={(v) => store.setAmplitudeScale(v)}
              format={(v) => `${v.toFixed(2)}×`}
              ticks={[0.5, 1, 2, 4]}
            />
            <Slider
              label="Time window"
              value={ui.timeWindowSeconds}
              min={1}
              max={10}
              step={0.5}
              onChange={(v) => store.setTimeWindow(v)}
              format={(v) => `${v.toFixed(1)} s`}
              ticks={[1, 4, 7, 10]}
            />
          </div>
        </Panel>
      </div>

      {/* Channel rail */}
      <div className="flex w-[300px] shrink-0 flex-col gap-3">
        <Panel
          title="Channels"
          hint="8 of 8"
          actions={
            <Button size="sm" variant="ghost" onClick={() => store.setAllChannelsEnabled(!allEnabled)}>
              {allEnabled ? 'Off' : 'On'}
            </Button>
          }
          flush
          className="min-h-0 flex-1"
        >
          <div className="flex h-full flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
              {CHANNELS.map((channel) => {
                const isEnabled = store.engine.isChannelEnabled(channel.id)
                const isFocused = ui.focusedChannel === channel.id
                const stat = stats[channel.id]
                return (
                  <div
                    key={channel.id}
                    className={cx(
                      'group mb-1 flex items-center gap-2 rounded-[5px] border px-2 py-1.5 transition-colors',
                      isFocused ? 'border-line-strong bg-surface-hover' : 'border-transparent hover:bg-surface-overlay',
                      !isEnabled && 'opacity-45',
                    )}
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isEnabled}
                      aria-label={`Enable ${channel.id}`}
                      onClick={() => store.toggleChannel(channel.id)}
                      className={cx(
                        'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border',
                        isEnabled ? 'border-cyan/60 bg-cyan/20' : 'border-line-strong bg-surface-void',
                      )}
                    >
                      {isEnabled ? <span className="h-1.5 w-1.5 rounded-[1px] bg-cyan" /> : null}
                    </button>
                    <button
                      type="button"
                      onClick={() => store.setFocusedChannel(channel.id)}
                      className="flex min-w-0 flex-1 items-baseline gap-2 text-left"
                    >
                      <span className="w-7 font-mono text-xs font-medium text-ink">{channel.id}</span>
                      <span className="truncate text-2xs text-ink-dim">{channel.label}</span>
                    </button>
                    <div className="flex shrink-0 items-center gap-2 font-mono text-[10px] tabular text-ink-faint">
                      <span style={{ color: isEnabled ? channel.color : undefined }}>
                        {stat ? formatUv(stat.rms) : '—'}
                      </span>
                      <span className="w-8 text-right text-ink-faint">{channel.position.slice(0, 3)}</span>
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="border-t border-line-subtle px-3 py-2">
              <Notice>
                Signals are deterministic synthetic data generated locally from seed{' '}
                <span className="font-mono text-ink-muted">{store.engine.getParams().seed}</span>. They
                are not recordings of a person.
              </Notice>
            </div>
          </div>
        </Panel>

        <Panel title="Transport" className="shrink-0">
          <div className="grid grid-cols-2 gap-y-3">
            <div>
              <span className="kicker block">State</span>
              <StatusChip
                tone={running ? 'ok' : transport.state === 'paused' ? 'warn' : 'idle'}
                pulse={running}
                className="mt-1"
              >
                {running ? 'Running' : transport.state === 'paused' ? 'Paused' : 'Idle'}
              </StatusChip>
            </div>
            <div>
              <span className="kicker block">Elapsed</span>
              <span className="mt-1 block font-mono text-sm tabular text-ink">{formatClock(transport.elapsed)}</span>
            </div>
            <div>
              <span className="kicker block">Samples</span>
              <span className="mt-1 block font-mono text-sm tabular text-ink">
                {transport.sampleIndex.toLocaleString('en-US')}
              </span>
            </div>
            <div>
              <span className="kicker block">Rate</span>
              <span className="mt-1 block font-mono text-sm tabular text-ink">{formatHz(transport.sampleRate)}</span>
            </div>
          </div>
          <div className="mt-3 border-t border-line-subtle pt-3">
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              onClick={() => store.setFocusedChannel(ui.focusedChannel)}
            >
              Focus: {ui.focusedChannel}
            </Button>
          </div>
        </Panel>
      </div>
    </div>
  )
}
