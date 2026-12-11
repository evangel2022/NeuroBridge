import { useSyncExternalStore } from 'react'
import { Panel } from '@/components/ui/Panel'
import { BANDS, BAND_IDS, type BandId } from '@/core/sim/bands'
import { replayController } from '@/core/eeg/replayController'
import { useReplayStatus } from './ReplayPanel'
import { store, useUiState } from '@/state/store'
import { cx } from '@/lib/cx'

/** Subscribe to decoded frames without re-rendering on transport status churn. */
function useCurrentReplayFrame() {
  return useSyncExternalStore(
    (listener) => replayController.onFrame(() => listener()),
    () => replayController.getCurrentFrame(),
    () => replayController.getCurrentFrame(),
  )
}

function formatPower(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value >= 1000) return `${(value / 1000).toFixed(2)} mV²`
  if (value >= 1) return `${value.toFixed(1)} µV²`
  if (value >= 0.001) return `${(value * 1000).toFixed(2)} nV²`
  return `${value.toExponential(1)} µV²`
}

/**
 * Live five-band values measured from the recording.
 *
 * These are the numbers that drive the 3D overlay. They are frequency-domain
 * measurements at scalp electrodes — displayed with their unit (µV²) so they
 * cannot be read as an activation level of a brain region.
 */
export function BandValuesPanel({ selectedBand }: { selectedBand: BandId }) {
  const status = useReplayStatus()
  const frame = useCurrentReplayFrame()
  const ui = useUiState()

  const sourceIsReplay = status.metadata !== null

  if (!sourceIsReplay || !frame) {
    return null
  }

  const totals = BAND_IDS.map((id) => frame.channels.reduce((s, c) => s + (c.bandUv2[id] ?? 0), 0))
  const max = Math.max(...totals, 1e-9)

  return (
    <Panel
      title="Measured band power"
      hint={`${frame.channels.length} ch · t=${frame.windowEndSeconds.toFixed(1)}s`}
      className="shrink-0"
      flush
    >
      <div className="flex flex-col gap-0.5 p-2">
        {BANDS.map((band, i) => {
          const relative = frame.bandMean[band.id] ?? 0
          const absolute = totals[i]
          const active = selectedBand === band.id
          return (
            <button
              key={band.id}
              type="button"
              onClick={() => store.setBand(band.id)}
              aria-pressed={active}
              className={cx(
                'rounded-[4px] px-1.5 py-1 text-left transition-colors',
                active ? 'bg-surface-hover' : 'hover:bg-surface-overlay/70',
              )}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="flex items-baseline gap-1.5">
                  <span className="text-xs font-medium" style={{ color: band.color }}>
                    {band.symbol}
                  </span>
                  <span className="text-[11px] text-ink">{band.label}</span>
                  <span className="font-mono text-[9px] text-ink-faint">
                    {band.from}-{band.to}Hz
                  </span>
                </span>
                <span className="font-mono text-[10px] tabular text-ink-muted">
                  {formatPower(absolute)}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-surface-void">
                  <div
                    className="h-full rounded-full transition-[width] duration-150"
                    style={{ width: `${(absolute / max) * 100}%`, backgroundColor: band.color }}
                  />
                </div>
                <span className="w-8 text-right font-mono text-[9px] tabular text-ink-faint">
                  {(relative * 100).toFixed(0)}%
                </span>
              </div>
            </button>
          )
        })}
      </div>

      <div className="border-t border-line-subtle px-2.5 py-1.5">
        <div className="flex items-center justify-between gap-2 text-[10px] text-ink-faint">
          <span>
            Peak <span className="font-mono text-ink-muted">{frame.peakFreq.toFixed(2)} Hz</span>
          </span>
          <span className="font-mono">{ui.timeWindowSeconds}s window</span>
        </div>
      </div>
    </Panel>
  )
}
