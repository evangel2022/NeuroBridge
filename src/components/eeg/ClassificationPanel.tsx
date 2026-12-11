import { useMemo } from 'react'
import { AlertCircle, Brain, CheckCircle2, HelpCircle } from 'lucide-react'
import { Panel } from '@/components/ui/Panel'
import { StatusChip } from '@/components/ui/Status'
import { Notice } from '@/components/ui/States'
import { DataRow } from '@/components/ui/Metric'
import { useReplayStatus } from './ReplayPanel'
import { replayController } from '@/core/eeg/replayController'
import { useSyncExternalStore } from 'react'
import { cx } from '@/lib/cx'

/** Poll the controller's current frame without re-rendering on every frame. */
function useCurrentFrame() {
  return useSyncExternalStore(
    (listener) => {
      const offStatus = replayController.subscribe(listener)
      const offFrame = replayController.onFrame(() => listener())
      return () => {
        offStatus()
        offFrame()
      }
    },
    () => replayController.getCurrentFrame(),
    () => replayController.getCurrentFrame(),
  )
}

/** Human-readable task label from the classifier's machine label. */
function prettyLabel(label: string): string {
  return label
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

/**
 * Classification result for the trial on screen.
 *
 * The rejection state is shown prominently and as *Uncertain* rather than being
 * silently resolved to the winning class, because a low-confidence BCI
 * prediction must never be presented as a definite user intention.
 */
export function ClassificationPanel() {
  const status = useReplayStatus()
  const frame = useCurrentFrame()
  const classification = frame?.classification

  const verdict = useMemo(() => {
    if (!status.metadata) return null
    if (!status.metadata.model.loaded) return 'no-model'
    if (!classification) return 'no-trial'
    return classification.rejected ? 'rejected' : 'accepted'
  }, [status.metadata, classification])

  if (!status.metadata) {
    return (
      <Panel title="BCI classification" hint="motor imagery" className="shrink-0">
        <p className="text-xs leading-5 text-ink-dim">
          Load a recorded session to run the calibrated decoder. Predictions appear for the imagery
          trial currently on screen.
        </p>
        <div className="mt-2">
          <Notice>
            The decoder is subject-specific: each model is trained on that participant&apos;s own
            calibration runs.
          </Notice>
        </div>
      </Panel>
    )
  }

  const probabilities = classification?.probabilities ?? {}
  const entries = Object.entries(probabilities).sort((a, b) => b[1] - a[1])

  return (
    <Panel
      title="BCI classification"
      hint={status.metadata.model.version}
      className="shrink-0"
      actions={
        verdict === 'accepted' ? (
          <StatusChip tone="ok">
            <CheckCircle2 size={9} /> Accepted
          </StatusChip>
        ) : verdict === 'rejected' ? (
          <StatusChip tone="warn">
            <AlertCircle size={9} /> Uncertain
          </StatusChip>
        ) : (
          <StatusChip tone="idle">
            <HelpCircle size={9} /> No trial
          </StatusChip>
        )
      }
    >
      {verdict === 'no-model' ? (
        <Notice tone="warn" icon={<AlertCircle size={11} />}>
          No trained model is available for {status.subject}. Train one with{' '}
          <span className="font-mono">python -m nb_eeg.experiment</span>.
        </Notice>
      ) : verdict === 'no-trial' ? (
        <p className="text-xs leading-5 text-ink-dim">
          Playback is between imagery trials. The decoder only reports for the epoch currently on
          screen.
        </p>
      ) : classification ? (
        <>
          <div className="flex items-center gap-2">
            <span
              className={cx(
                'flex h-9 w-9 items-center justify-center rounded-[7px] border',
                classification.rejected
                  ? 'border-warn/40 bg-warn/10 text-warn'
                  : 'border-ok/40 bg-ok/10 text-ok',
              )}
            >
              <Brain size={16} />
            </span>
            <div className="min-w-0">
              <p
                className={cx(
                  'text-sm font-semibold leading-tight',
                  classification.rejected ? 'text-warn' : 'text-ink',
                )}
              >
                {classification.rejected ? 'Uncertain — rejected' : prettyLabel(classification.label)}
              </p>
              <p className="text-[10px] text-ink-faint">{classification.task}</p>
            </div>
          </div>

          {classification.rejected ? (
            <p className="mt-1.5 text-[10px] leading-4 text-warn/90">
              {classification.reason}. No intent is inferred at this confidence.
            </p>
          ) : null}

          <div className="mt-2.5 space-y-1">
            {entries.map(([label, p]) => (
              <div key={label} className="flex items-center gap-2">
                <span className="w-[76px] shrink-0 truncate text-[10px] text-ink-muted">
                  {prettyLabel(label)}
                </span>
                <div className="h-1 flex-1 overflow-hidden rounded-full bg-surface-hover">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.max(1, p * 100)}%`,
                      backgroundColor: label === classification.label ? '#22d3ee' : '#475569',
                    }}
                  />
                </div>
                <span className="w-9 text-right font-mono text-[10px] tabular text-ink-dim">
                  {(p * 100).toFixed(0)}%
                </span>
              </div>
            ))}
          </div>

          <div className="mt-2.5 border-t border-line-subtle pt-1.5">
            <DataRow label="Decision margin" value={classification.margin.toFixed(2)} />
            <DataRow label="Confidence" value={`${(classification.confidence * 100).toFixed(1)}%`} />
            <DataRow label="Model" value={classification.modelVersion} />
            <DataRow label="Subject / session" value={`${classification.subject} / ${classification.session}`} />
            <DataRow
              label="Trial onset"
              value={classification.trialOnset !== null ? `${classification.trialOnset.toFixed(1)} s` : '—'}
            />
          </div>

          <div className="mt-2">
            <Notice tone="warn">
              Motor-imagery decoding of a recorded research dataset. Not a reading of the
              participant&apos;s real-time intent, and never a command channel.
            </Notice>
          </div>
        </>
      ) : null}
    </Panel>
  )
}
