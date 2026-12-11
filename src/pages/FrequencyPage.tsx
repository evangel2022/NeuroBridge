import { useEffect, useMemo, useRef, useState } from 'react'
import { FlaskConical, Info } from 'lucide-react'
import { Panel } from '@/components/ui/Panel'
import { Button } from '@/components/ui/Button'
import { StatusChip } from '@/components/ui/Status'
import { Notice, StateSurface } from '@/components/ui/States'
import { Segmented } from '@/components/ui/Segmented'
import { Chart } from '@/components/charts/Chart'
import { bandBarOption, channelCompareOption, psdOption } from '@/components/charts/echarts'
import { analyseChannel, analyseAll, type Spectrum } from '@/core/analysis/spectrum'
import { AnalysisWindows } from '@/core/data/ringBuffer'
import { BANDS, BAND_BY_ID, BAND_IDS, type BandId } from '@/core/sim/bands'
import { CHANNELS, type ChannelId } from '@/core/sim/channels'
import { store, subscribeFrames, useTransport, useUiState } from '@/state/store'
import { formatHz, formatPower } from '@/lib/format'
import { cx } from '@/lib/cx'

/** 8.192 s at 250 Hz gives a 0.12 Hz bin width, enough to separate the five bands. */
const WINDOW_SAMPLES = 2048
const REFRESH_MS = 450

export function FrequencyPage() {
  const ui = useUiState()
  const transport = useTransport()
  const [spectrum, setSpectrum] = useState<Spectrum | null>(null)
  const [allShares, setAllShares] = useState<Partial<Record<ChannelId, Record<BandId, number>>>>({})
  const windows = useRef(new AnalysisWindows(WINDOW_SAMPLES))

  // Recompute twice a second: cheap (8k-point FFT per enabled channel) and fully
  // decoupled from the 60 fps render loop.
  useEffect(() => {
    let last = 0
    const unsubscribe = subscribeFrames(() => {
      const now = performance.now()
      if (now - last < REFRESH_MS) return
      last = now
      const engine = store.engine
      if (engine.history.length < 512) return
      windows.current.fill(engine.history)
      const enabled = CHANNELS.filter((c) => engine.isChannelEnabled(c.id))
      const analysed = analyseAll(
        Object.fromEntries(enabled.map((c) => [c.id, windows.current.buffers[c.id]])) as never,
        engine.getSampleRate(),
      )
      const focusedSpectrum = analysed[ui.focusedChannel]
      if (focusedSpectrum) setSpectrum(focusedSpectrum)
      else if (enabled.length > 0) {
        const first = analysed[enabled[0].id]
        setSpectrum(first ?? null)
      }
      const shares: Partial<Record<ChannelId, Record<BandId, number>>> = {}
      for (const channel of CHANNELS) {
        const analysedChannel = analysed[channel.id]
        if (analysedChannel) shares[channel.id] = { ...analysedChannel.share }
      }
      setAllShares(shares)
    })
    return unsubscribe
  }, [ui.focusedChannel])

  const band = BAND_BY_ID[ui.selectedBand]
  const focusedColor = CHANNELS.find((c) => c.id === ui.focusedChannel)?.color ?? band.color
  const hasData = spectrum !== null

  const psdData = useMemo(
    () => (spectrum ? psdOption(spectrum.freq, spectrum.power, focusedColor) : null),
    [spectrum, focusedColor],
  )
  const barData = useMemo(() => (spectrum ? bandBarOption(spectrum.bands) : null), [spectrum])
  const shareData = useMemo(() => {
    const ids = CHANNELS.filter((c) => allShares[c.id]).map((c) => c.id)
    if (ids.length === 0) return null
    return channelCompareOption(
      ids,
      ids.map((id) => CHANNELS.find((c) => c.id === id)?.color ?? '#64748b'),
      [
        {
          band: band.label,
          values: ids.map((id) => allShares[id]?.[ui.selectedBand] ?? 0),
          color: band.color,
        },
        {
          band: 'All other bands',
          values: ids.map((id) => 1 - (allShares[id]?.[ui.selectedBand] ?? 0)),
          color: '#334155',
        },
      ],
    )
  }, [allShares, ui.selectedBand, band])

  const dominant = spectrum
    ? BAND_IDS.reduce((best, id) => (spectrum.share[id] > spectrum.share[best] ? id : best), BAND_IDS[0])
    : null

  return (
    <div className="flex h-full min-h-0 gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="grid min-h-0 flex-[1.15] grid-cols-[1.6fr_1fr] gap-3">
          <Panel
            title="Power spectral density"
            hint={`Welch / ${WINDOW_SAMPLES} samples`}
            flush
            actions={
              <StatusChip tone={transport.state === 'running' ? 'ok' : 'idle'} pulse={transport.state === 'running'}>
                {transport.state === 'running' ? 'Live' : 'Frozen'}
              </StatusChip>
            }
          >
            <div className="well m-2.5 h-[calc(100%-1.25rem)] overflow-hidden">
              {psdData && hasData ? (
                <Chart option={psdData} />
              ) : (
                <StateSurface
                  icon={<FlaskConical size={16} />}
                  title="Waiting for samples"
                  description="Start the simulated stream to fill the 8.2 s analysis window."
                  action={
                    <Button size="sm" variant="primary" onClick={() => store.engine.start()}>
                      Start stream
                    </Button>
                  }
                />
              )}
            </div>
          </Panel>

          <Panel title="Band power" hint={`${ui.focusedChannel} / uV²`} flush>
            <div className="well m-2.5 h-[calc(100%-1.25rem)] overflow-hidden">
              {barData && hasData ? (
                <Chart option={barData} />
              ) : (
                <StateSurface
                  icon={<Info size={15} />}
                  title="No spectrum yet"
                  description="Band power appears once the analysis window is filled."
                />
              )}
            </div>
          </Panel>
        </div>

        <Panel title="Band share across channels" hint={`${band.label} share of in-band power`} flush className="min-h-0 flex-1">
          <div className="well m-2.5 h-[calc(100%-1.25rem)] overflow-hidden">
            {shareData && hasData ? (
              <Chart option={shareData} />
            ) : (
              <StateSurface icon={<Info size={15} />} title="Awaiting data" />
            )}
          </div>
        </Panel>
      </div>

      <div className="flex w-[318px] shrink-0 flex-col gap-3 overflow-y-auto pr-0.5">
        <Panel title="Five frequency bands" hint={hasData ? 'measured' : 'pending'} className="shrink-0" flush>
          <div className="flex flex-col gap-1 p-2">
            {BANDS.map((b) => {
              const value = spectrum?.bands[b.id] ?? 0
              const share = spectrum?.share[b.id] ?? 0
              const max = spectrum ? Math.max(...BAND_IDS.map((id) => spectrum.bands[id])) : 1
              const ratio = max > 0 ? value / max : 0
              const active = ui.selectedBand === b.id
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => store.setBand(b.id)}
                  aria-pressed={active}
                  className={cx(
                    'rounded-[5px] border px-2.5 py-2 text-left transition-colors',
                    active ? 'border-line-strong bg-surface-hover' : 'border-transparent hover:bg-surface-overlay',
                  )}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="flex items-baseline gap-1.5">
                      <span className="text-sm font-medium" style={{ color: b.color }}>
                        {b.symbol}
                      </span>
                      <span className="text-xs font-medium text-ink">{b.label}</span>
                      <span className="font-mono text-[10px] text-ink-faint">
                        {b.from}-{b.to} Hz
                      </span>
                    </span>
                    <span className="font-mono text-xs tabular text-ink">{formatPower(value)}</span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-surface-void">
                      <div
                        className="h-full rounded-full transition-[width] duration-300 ease-out"
                        style={{ width: `${ratio * 100}%`, backgroundColor: b.color }}
                      />
                    </div>
                    <span className="w-10 text-right font-mono text-[10px] tabular text-ink-dim">
                      {(share * 100).toFixed(1)}%
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        </Panel>

        <Panel title="Analysis readout" className="shrink-0">
          <div className="grid grid-cols-2 gap-y-2.5">
            <Readout label="Peak frequency" value={spectrum ? formatHz(spectrum.peakFreq) : '-'} />
            <Readout label="Dominant band" value={dominant ? BAND_BY_ID[dominant].label : '-'} />
            <Readout label="Total power" value={formatPower(spectrum?.total ?? 0)} />
            <Readout label="Welch segments" value={spectrum ? String(spectrum.segmentCount) : '-'} />
            <Readout label="Bin width" value={formatHz(transport.sampleRate / WINDOW_SAMPLES)} />
            <Readout label="Channel" value={ui.focusedChannel} />
          </div>
          <div className="mt-3 border-t border-line-subtle pt-2.5">
            <span className="kicker block">Analysis channel</span>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {CHANNELS.map((channel) => (
                <button
                  key={channel.id}
                  type="button"
                  onClick={() => store.setFocusedChannel(channel.id)}
                  aria-pressed={ui.focusedChannel === channel.id}
                  className={cx(
                    'h-6 rounded-[4px] border px-2 font-mono text-[10px] transition-colors',
                    ui.focusedChannel === channel.id
                      ? 'border-cyan/50 bg-cyan/12 text-cyan-soft'
                      : 'border-line text-ink-dim hover:border-line-strong hover:text-ink-muted',
                  )}
                >
                  {channel.id}
                </button>
              ))}
            </div>
          </div>
        </Panel>

        <Panel title="Band emphasis" className="shrink-0">
          <Segmented
            ariaLabel="Emphasised band"
            fluid
            size="sm"
            options={BANDS.map((b) => ({ value: b.id, label: b.symbol, title: b.label, accent: b.color }))}
            value={ui.selectedBand}
            onChange={(id) => store.setBand(id)}
          />
          <p className="mt-2 text-2xs leading-4 text-ink-dim">{band.description}</p>
        </Panel>

        <div className="mt-auto">
          <Notice tone="info" icon={<Info size={11} />}>
            Synthetic data. Every value on this page derives from the local seeded simulation: no
            recording, no patient, no clinical interpretation.
          </Notice>
        </div>
      </div>
    </div>
  )
}

function Readout({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span className="kicker block">{label}</span>
      <span className="mt-0.5 block font-mono text-xs tabular text-ink">{value}</span>
    </div>
  )
}

export { analyseChannel }
