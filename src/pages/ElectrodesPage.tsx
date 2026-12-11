import { useEffect, useMemo, useState } from 'react'
import { MapPin, Power, RadioTower } from 'lucide-react'
import { Panel } from '@/components/ui/Panel'
import { Button } from '@/components/ui/Button'
import { StatusChip, type Tone } from '@/components/ui/Status'
import { Notice } from '@/components/ui/States'
import { DataRow, Metric, Meter } from '@/components/ui/Metric'
import { Chart } from '@/components/charts/Chart'
import { psdOption } from '@/components/charts/echarts'
import { analyseChannel, type Spectrum } from '@/core/analysis/spectrum'
import { AnalysisWindows } from '@/core/data/ringBuffer'
import { CHANNELS, type ChannelId } from '@/core/sim/channels'
import { ELECTRODE_POINT_BY_ID } from '@/core/sim/electrodes'
import { BAND_BY_ID } from '@/core/sim/bands'
import { store, subscribeFrames, useTransport, useUiState } from '@/state/store'
import { formatHz, formatUv } from '@/lib/format'
import { cx } from '@/lib/cx'

interface ChannelReadout {
  rms: number
  peak: number
  spectrum: Spectrum | null
  rmsByChannel: Record<string, number>
}

function useChannelReadout(focused: ChannelId): ChannelReadout {
  const [readout, setReadout] = useState<ChannelReadout>({
    rms: 0,
    peak: 0,
    spectrum: null,
    rmsByChannel: {},
  })
  const windows = useMemo(() => new AnalysisWindows(2048), [])
  useEffect(() => {
    let last = 0
    const unsubscribe = subscribeFrames(() => {
      const now = performance.now()
      if (now - last < 500) return
      last = now
      const engine = store.engine
      const ring = engine.history.channels[focused]
      const n = Math.min(ring.length, engine.getSampleRate() * 2)
      let sum = 0
      let peak = 0
      for (let i = 0; i < n; i++) {
        const value = ring.get(ring.length - n + i)
        sum += value * value
        peak = Math.max(peak, Math.abs(value))
      }
      const rmsByChannel: Record<string, number> = {}
      for (const channel of CHANNELS) rmsByChannel[channel.id] = engine.channelRmsOf(channel.id, 2)
      let spectrum: Spectrum | null = null
      if (engine.history.length >= 768 && engine.isChannelEnabled(focused)) {
        windows.fillAdaptive(engine.history)
        spectrum = analyseChannel(focused, windows.buffers[focused], engine.getSampleRate())
      }
      setReadout({ rms: n > 0 ? Math.sqrt(sum / n) : 0, peak, spectrum, rmsByChannel })
    })
    return unsubscribe
  }, [focused, windows])
  return readout
}

/** Channel status is derived from enablement and simulated impedance. */
function channelStatus(id: ChannelId): { label: string; tone: Tone } {
  if (!store.engine.isChannelEnabled(id)) return { label: 'Disabled', tone: 'idle' }
  const impedance = ELECTRODE_POINT_BY_ID[id].channel.impedance
  if (impedance > 4.0) return { label: 'High impedance', tone: 'warn' }
  if (impedance < 3.0) return { label: 'Optimal', tone: 'ok' }
  return { label: 'Good', tone: 'ok' }
}

export function ElectrodesPage() {
  const ui = useUiState()
  const transport = useTransport()
  const focused = CHANNELS.find((c) => c.id === ui.focusedChannel)!
  const readout = useChannelReadout(ui.focusedChannel)
  const enabledCount = CHANNELS.filter((c) => store.engine.isChannelEnabled(c.id)).length

  return (
    <div className="flex h-full min-h-0 gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <Panel
          title="Electrode montage"
          hint={`${enabledCount} active of ${CHANNELS.length}`}
          actions={
            <div className="flex items-center gap-1.5">
              <StatusChip tone={transport.state === 'running' ? 'ok' : 'idle'} pulse={transport.state === 'running'}>
                {transport.state === 'running' ? 'Acquiring' : 'Standby'}
              </StatusChip>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  store.setAllChannelsEnabled(CHANNELS.some((c) => !store.engine.isChannelEnabled(c.id)))
                }
              >
                Toggle all
              </Button>
            </div>
          }
          flush
          className="min-h-0 flex-1"
        >
          <div className="h-full overflow-auto">
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-surface-raised">
                <tr className="border-b border-line text-[10px] uppercase tracking-[0.08em] text-ink-faint">
                  <th className="px-3 py-2 font-medium">Channel</th>
                  <th className="px-3 py-2 font-medium">Location</th>
                  <th className="px-3 py-2 font-medium">Side</th>
                  <th className="px-3 py-2 text-right font-medium">Impedance</th>
                  <th className="px-3 py-2 text-right font-medium">RMS</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Toggle</th>
                </tr>
              </thead>
              <tbody>
                {CHANNELS.map((channel) => {
                  const status = channelStatus(channel.id)
                  const isFocused = channel.id === ui.focusedChannel
                  const isEnabled = store.engine.isChannelEnabled(channel.id)
                  return (
                    <tr
                      key={channel.id}
                      onClick={() => store.setFocusedChannel(channel.id)}
                      className={cx(
                        'cursor-pointer border-b border-line-subtle/60 transition-colors',
                        isFocused ? 'bg-surface-hover' : 'hover:bg-surface-overlay/50',
                      )}
                    >
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: channel.color, opacity: isEnabled ? 1 : 0.3 }}
                          />
                          <span className="font-mono text-xs font-medium text-ink">{channel.id}</span>
                          <span className="text-2xs text-ink-faint">{channel.label}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2 text-xs text-ink-muted">{channel.position}</td>
                      <td className="px-3 py-2 text-xs text-ink-muted">{channel.side}</td>
                      <td className="px-3 py-2 text-right font-mono text-[11px] tabular text-ink-muted">
                        {channel.impedance.toFixed(1)} kOhm
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-[11px] tabular text-ink">
                        {isEnabled ? formatUv(readout.rmsByChannel[channel.id] ?? 0, 1) : '-'}
                      </td>
                      <td className="px-3 py-2">
                        <StatusChip tone={status.tone}>{status.label}</StatusChip>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            store.toggleChannel(channel.id)
                          }}
                          aria-label={isEnabled ? `Disable ${channel.id}` : `Enable ${channel.id}`}
                          className={cx(
                            'inline-flex h-5 w-5 items-center justify-center rounded-[3px] border transition-colors',
                            isEnabled
                              ? 'border-cyan/40 bg-cyan/10 text-cyan-soft'
                              : 'border-line text-ink-faint hover:border-line-strong hover:text-ink-muted',
                          )}
                        >
                          <Power size={10} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Selected electrode spectrum" hint={focused.id} flush className="min-h-0 flex-1">
          <div className="well m-2.5 h-[calc(100%-1.25rem)] overflow-hidden">
            {readout.spectrum ? (
              <Chart option={psdOption(readout.spectrum.freq, readout.spectrum.power, focused.color)} />
            ) : (
              <div className="flex h-full items-center justify-center">
                <p className="text-xs text-ink-dim">Start the stream to analyse {focused.id}.</p>
              </div>
            )}
          </div>
        </Panel>
      </div>

      <div className="flex w-[320px] shrink-0 flex-col gap-3 overflow-y-auto pr-0.5">
        <Panel
          title="Selected electrode"
          hint={focused.id}
          actions={<StatusChip tone={channelStatus(focused.id).tone}>{channelStatus(focused.id).label}</StatusChip>}
        >
          <div className="flex items-center gap-3">
            <div
              className="flex h-11 w-11 items-center justify-center rounded-[8px] border"
              style={{ borderColor: `${focused.color}55`, backgroundColor: `${focused.color}14` }}
            >
              <MapPin size={18} style={{ color: focused.color }} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">{focused.label}</p>
              <p className="text-2xs text-ink-dim">
                {focused.position} / {focused.side} hemisphere
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-y-2">
            <Metric label="RMS" value={formatUv(readout.rms, 1)} size="sm" />
            <Metric label="Peak" value={formatUv(readout.peak, 0)} size="sm" />
          </div>

          <div className="mt-3 border-t border-line-subtle pt-2">
            <DataRow label="Montage id" value={focused.id} />
            <DataRow label="Impedance" value={`${focused.impedance.toFixed(1)} kOhm`} />
            <DataRow label="Sensor x" value={focused.x.toFixed(2)} />
            <DataRow label="Sensor y" value={focused.y.toFixed(2)} />
            <DataRow label="Sensor z" value={focused.z.toFixed(2)} />
            <DataRow label="Sampling rate" value={formatHz(transport.sampleRate)} />
            <DataRow label="Samples" value={transport.sampleIndex.toLocaleString('en-US')} />
          </div>

          <div className="mt-2.5 flex gap-1.5">
            <Button size="sm" variant="secondary" onClick={() => store.toggleChannel(focused.id)}>
              {store.engine.isChannelEnabled(focused.id) ? 'Disable channel' : 'Enable channel'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => store.navigate('signal-lab')}>
              Open in Signal Lab
            </Button>
          </div>
        </Panel>

        <Panel title="Band share" hint="this channel" className="shrink-0">
          {readout.spectrum ? (
            <div className="space-y-2">
              {Object.entries(readout.spectrum.share).map(([id, share]) => {
                const band = BAND_BY_ID[id as keyof typeof BAND_BY_ID]
                return (
                  <div key={id} className="grid grid-cols-[56px_1fr_40px] items-center gap-2">
                    <span className="text-xs text-ink-muted">{band.label}</span>
                    <Meter value={share * 2.2} color={band.color} height={3} />
                    <span className="text-right font-mono text-[10px] tabular text-ink-dim">
                      {(share * 100).toFixed(0)}%
                    </span>
                  </div>
                )
              })}
            </div>
          ) : (
            <p className="text-xs text-ink-dim">No analysis window yet.</p>
          )}
        </Panel>

        <Panel title="Overlay mapping" hint="illustrative" className="shrink-0">
          <p className="text-2xs leading-4 text-ink-dim">
            In BrainTwin Studio this channel's band activity is drawn toward:
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            {focused.overlayStructures.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  store.selectStructure(id)
                  store.navigate('braintwin')
                }}
                className="rounded-[4px] border border-line px-1.5 py-0.5 text-[10px] text-ink-muted hover:border-line-strong hover:text-ink"
              >
                {id}
              </button>
            ))}
          </div>
        </Panel>

        <div className="mt-auto">
          <Notice tone="info" icon={<RadioTower size={11} />}>
            Electrode positions are a simplified 10-20 layout projected onto an illustrative sensor
            ellipsoid. They do not represent a physical device or a validated montage.
          </Notice>
        </div>
      </div>
    </div>
  )
}
