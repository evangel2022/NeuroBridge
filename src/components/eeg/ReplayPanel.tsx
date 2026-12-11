import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Database,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  SkipBack,
  Square,
  Timer,
} from 'lucide-react'
import { Panel } from '@/components/ui/Panel'
import { Button } from '@/components/ui/Button'
import { StatusChip, type Tone } from '@/components/ui/Status'
import { Notice } from '@/components/ui/States'
import { replayController, type ReplayStatus } from '@/core/eeg/replayController'
import { isDesktopApp } from '@/core/eeg/bridge'
import { useSyncExternalStore } from 'react'
import { cx } from '@/lib/cx'

export function useReplayStatus(): ReplayStatus {
  return useSyncExternalStore(
    replayController.subscribe,
    replayController.getStatus,
    replayController.getStatus,
  )
}

function stateTone(state: ReplayStatus['state']): Tone {
  switch (state) {
    case 'playing':
      return 'ok'
    case 'paused':
      return 'warn'
    case 'ready':
      return 'cyan'
    case 'loading':
      return 'info'
    case 'error':
      return 'err'
    default:
      return 'idle'
  }
}

function stateLabel(state: ReplayStatus['state']): string {
  switch (state) {
    case 'playing':
      return 'Playing'
    case 'paused':
      return 'Paused'
    case 'ready':
      return 'Ready'
    case 'loading':
      return 'Loading'
    case 'ended':
      return 'Ended'
    case 'error':
      return 'Error'
    default:
      return 'Idle'
  }
}

/**
 * Real-EEG data source and replay transport.
 *
 * Selecting a recording here switches BrainTwin from the built-in synthetic
 * generator to a recorded PhysioNet session. The panel states the data's
 * provenance and licence so the source is never ambiguous.
 */
export function ReplayPanel() {
  const status = useReplayStatus()
  const [catalog, setCatalog] = useState<ReturnType<typeof replayController.getCatalog>>(null)
  const [selectedSubject, setSelectedSubject] = useState<string>('')
  const [selectedRun, setSelectedRun] = useState<string>('')
  // Decision-margin threshold. Raising it makes the decoder abstain more often,
  // which is what a cautious BCI should do; the default mirrors the model's.
  const [marginThreshold, setMarginThreshold] = useState<number>(1.0)
  // Distinguishes "still loading" from "loaded and genuinely empty". A fresh
  // install has no data, and that must be explained rather than looking broken.
  const [catalogLoaded, setCatalogLoaded] = useState<boolean>(false)
  const desktop = isDesktopApp()

  const applyCatalog = useCallback(
    (c: ReturnType<typeof replayController.getCatalog>) => {
      setCatalog(c)
      if (c && c.recordings.length > 0) {
        // Default to the best-performing subject so the demo is representative.
        const preferred = c.recordings.find((r) => r.subject === 'S004') ?? c.recordings[0]
        setSelectedSubject(preferred.subject)
        setSelectedRun(preferred.runs.find((r) => r === 'R03') ?? preferred.runs[0])
      }
    },
    [],
  )

  const refreshCatalog = useCallback(async () => {
    setCatalogLoaded(false)
    const c = await replayController.loadCatalog()
    applyCatalog(c)
    setCatalogLoaded(true)
  }, [applyCatalog])

  useEffect(() => {
    if (!desktop) return
    void refreshCatalog()
  }, [desktop, refreshCatalog])

  const current = catalog?.recordings.find((r) => r.subject === selectedSubject)
  const runs = current?.runs ?? []

  const progress = useMemo(() => {
    if (!status.frameCount) return 0
    return Math.min(1, status.index / Math.max(1, status.frameCount - 1))
  }, [status.index, status.frameCount])

  if (!desktop) {
    return (
      <Panel title="EEG data source" hint="recorded" className="shrink-0">
        <Notice tone="warn" icon={<AlertTriangle size={11} />}>
          Real EEG replay requires the NeuroBridge Studio desktop application. The browser preview
          can only run the synthetic generator.
        </Notice>
      </Panel>
    )
  }

  // No recordings found. On a fresh install this is the NORMAL state, because
  // the release package deliberately ships no EEG data (licence and size).
  // Without this message the panel shows two empty dropdowns and a disabled
  // button, which reads as a broken installation.
  if (catalogLoaded && (catalog?.recordings.length ?? 0) === 0) {
    return (
      <Panel title="EEG data source" hint="no data" className="shrink-0">
        <Notice tone="info" icon={<Database size={11} />}>
          <span className="block">
            No EEG recordings found yet. NeuroBridge ships without data &mdash; you download it
            once, and it is verified against the publisher&apos;s checksums.
          </span>
          <span className="mt-1.5 block font-mono text-[10px] text-ink-dim">
            python scripts/fetch_eegmmidb.py --subjects 4,7 --runs R03,R07
          </span>
          <span className="mt-1.5 block">
            Then press <strong>Reload</strong> below, or restart the app. See DATASET.md for the
            full instructions and the ODC-By 1.0 licence terms.
          </span>
        </Notice>
        <Button
          size="sm"
          variant="ghost"
          className="mt-2 w-full"
          icon={<RefreshCw size={11} />}
          onClick={() => void refreshCatalog()}
        >
          Reload
        </Button>
      </Panel>
    )
  }

  return (
    <Panel
      title="EEG data source"
      hint={status.recordingId ?? 'none'}
      className="shrink-0"
      actions={<StatusChip tone={stateTone(status.state)} pulse={status.state === 'playing'}>{stateLabel(status.state)}</StatusChip>}
    >
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <span className="kicker block">Subject</span>
          <select
            value={selectedSubject}
            onChange={(e) => {
              const subject = e.target.value
              setSelectedSubject(subject)
              const entry = catalog?.recordings.find((r) => r.subject === subject)
              setSelectedRun(entry?.runs[0] ?? '')
            }}
            className="mt-0.5 h-7 w-full rounded-[4px] border border-line bg-surface-void/60 px-1.5 font-mono text-[11px] text-ink focus:border-cyan/50 focus:outline-none"
            aria-label="EEG subject"
          >
            {(catalog?.recordings ?? []).map((r) => (
              <option key={r.subject} value={r.subject}>
                {r.subject}
                {r.model ? ' (model)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="w-[74px]">
          <span className="kicker block">Run</span>
          <select
            value={selectedRun}
            onChange={(e) => setSelectedRun(e.target.value)}
            className="mt-0.5 h-7 w-full rounded-[4px] border border-line bg-surface-void/60 px-1.5 font-mono text-[11px] text-ink focus:border-cyan/50 focus:outline-none"
            aria-label="EEG run"
          >
            {runs.map((run) => (
              <option key={run} value={run}>
                {run}
              </option>
            ))}
          </select>
        </div>
      </div>

      <Button
        size="sm"
        variant="primary"
        className="mt-2 w-full"
        icon={<Database size={11} />}
        disabled={!selectedSubject || !selectedRun || status.state === 'loading'}
        onClick={() =>
          void replayController.open(
            selectedSubject,
            selectedRun,
            current?.model ?? undefined,
            marginThreshold,
          )
        }
      >
        Load recording
      </Button>

      {/* Abstention threshold. A cautious BCI should decline to answer when the
          decoder is not confident; this control makes that behaviour adjustable
          and observable instead of a hidden constant. */}
      <div className="mt-2">
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor="margin-threshold" className="text-[10px] text-ink-muted">
            Abstain below margin
          </label>
          <span className="font-mono text-[10px] tabular text-ink">{marginThreshold.toFixed(1)}</span>
        </div>
        <input
          id="margin-threshold"
          type="range"
          min={0}
          max={40}
          step={0.5}
          value={marginThreshold}
          onChange={(e) => setMarginThreshold(Number(e.target.value))}
          className="mt-1 w-full"
          aria-label="Decision margin threshold"
        />
        <p className="text-[9px] leading-3 text-ink-faint">
          Higher values make the decoder report Uncertain instead of guessing.
        </p>
      </div>

      {status.metadata ? (
        <>
          <div className="mt-2.5 rounded-[5px] border border-line bg-surface-void/50 px-2 py-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-[11px] text-ink">{status.metadata.recordingId}</span>
              <span className="font-mono text-[10px] tabular text-ink-dim">
                {status.positionSeconds.toFixed(1)} / {status.durationSeconds.toFixed(1)} s
              </span>
            </div>
            <div
              className="mt-1.5 h-1 cursor-pointer overflow-hidden rounded-full bg-surface-hover"
              role="slider"
              tabIndex={0}
              aria-label="Replay position"
              aria-valuemin={0}
              aria-valuemax={status.frameCount}
              aria-valuenow={status.index}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                const ratio = (e.clientX - rect.left) / rect.width
                replayController.seek(Math.round(ratio * (status.frameCount - 1)))
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') replayController.seek(status.index + 20)
                if (e.key === 'ArrowLeft') replayController.seek(status.index - 20)
              }}
            >
              <div className="h-full rounded-full bg-cyan transition-[width] duration-100" style={{ width: `${progress * 100}%` }} />
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-ink-faint">
              <span>{status.metadata.sampleRate} Hz</span>
              <span>{status.metadata.sourceChannels} ch</span>
              <span>{status.metadata.trials} trials</span>
              <span className="font-mono">{(status.frameCount / status.metadata.frameRate).toFixed(0)} s</span>
            </div>
          </div>

          <div className="mt-2 flex items-center gap-1">
            <Button
              size="sm"
              square
              variant="ghost"
              icon={<SkipBack size={12} />}
              aria-label="Rewind to start"
              onClick={() => replayController.seek(0)}
            />
            <Button
              size="sm"
              variant={status.state === 'playing' ? 'secondary' : 'primary'}
              icon={status.state === 'playing' ? <Pause size={11} /> : <Play size={11} />}
              onClick={() => (status.state === 'playing' ? replayController.pause() : replayController.play())}
            >
              {status.state === 'playing' ? 'Pause' : 'Play'}
            </Button>
            <Button
              size="sm"
              square
              variant="ghost"
              icon={<Square size={11} />}
              aria-label="Stop replay"
              onClick={() => replayController.stop()}
            />
            <Button
              size="sm"
              square
              variant="ghost"
              icon={<RotateCcw size={11} />}
              aria-label="Reload recording"
              onClick={() => void replayController.open(selectedSubject, selectedRun, current?.model ?? undefined)}
            />
            <div className="ml-auto flex items-center gap-0.5 rounded-[4px] border border-line p-0.5">
              {[0.5, 1, 2].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => replayController.setRate(rate)}
                  className={cx(
                    'h-5 rounded-[3px] px-1.5 font-mono text-[10px] transition-colors',
                    status.rate === rate ? 'bg-surface-hover text-ink' : 'text-ink-dim hover:text-ink',
                  )}
                >
                  {rate}x
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-ink-faint">
            <span className="flex items-center gap-1">
              <Timer size={9} />
              <span className="font-mono tabular">{status.meanLatencyMs.toFixed(1)} ms</span>
              <span>latency</span>
            </span>
            <span className="font-mono tabular">{status.buffered} buffered</span>
          </div>

          <div className="mt-2 border-t border-line-subtle pt-2">
            <Notice>
              Recorded human EEG · {status.metadata.provenance.dataset} ·{' '}
              {status.metadata.provenance.license}
            </Notice>
          </div>
        </>
      ) : null}

      {status.error ? (
        <div className="mt-2">
          <Notice tone="warn" icon={<AlertTriangle size={11} />}>
            {status.error}
          </Notice>
        </div>
      ) : null}
    </Panel>
  )
}
