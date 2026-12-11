import { useMemo, useState } from 'react'
import {
  Clock,
  FlaskConical,
  Lock,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import { Panel } from '@/components/ui/Panel'
import { Button } from '@/components/ui/Button'
import { StatusChip } from '@/components/ui/Status'
import { Notice } from '@/components/ui/States'
import { Segmented } from '@/components/ui/Segmented'
import { DataRow } from '@/components/ui/Metric'
import { store } from '@/state/store'
import { cx } from '@/lib/cx'

type ExperimentStatus = 'ready' | 'draft' | 'running' | 'complete'

interface Experiment {
  id: string
  name: string
  code: string
  status: ExperimentStatus
  description: string
  bands: string[]
  channels: string[]
  durationMinutes: number
  updated: string
  owner: string
}

/**
 * Experiment Center — UI shell only.
 *
 * The milestone explicitly excludes real ML training. Everything here is
 * descriptive metadata for planning a future pipeline; launch actions explain
 * that training is not implemented yet rather than pretending to run.
 */
const EXPERIMENTS: Experiment[] = [
  {
    id: 'exp-101',
    name: 'Alpha Resting-State Baseline',
    code: 'EXP-101',
    status: 'ready',
    description:
      'Placeholder design for an alpha-band baseline study across occipital channels, planned on PSD features only.',
    bands: ['Alpha'],
    channels: ['O1', 'P3'],
    durationMinutes: 12,
    updated: '2026-12-02',
    owner: 'NeuroBridge',
  },
  {
    id: 'exp-102',
    name: 'Beta Attention Probe',
    code: 'EXP-102',
    status: 'draft',
    description:
      'Sketches a frontal beta comparison between resting and focused profiles. No classifier is implemented.',
    bands: ['Beta', 'Gamma'],
    channels: ['F3', 'F4', 'C3', 'C4'],
    durationMinutes: 8,
    updated: '2026-12-05',
    owner: 'NeuroBridge',
  },
  {
    id: 'exp-103',
    name: 'Cross-Band Synchrony Study',
    code: 'EXP-103',
    status: 'complete',
    description:
      'Placeholder record showing the completed state of the detail view. Results are illustrative only.',
    bands: ['Theta', 'Alpha'],
    channels: ['Fp1', 'Fp2', 'P3', 'O1'],
    durationMinutes: 20,
    updated: '2026-11-18',
    owner: 'NeuroBridge',
  },
]

const STATUS_TONE: Record<ExperimentStatus, 'ok' | 'warn' | 'idle' | 'info'> = {
  ready: 'ok',
  draft: 'warn',
  running: 'info',
  complete: 'idle',
}

const STATUS_LABEL: Record<ExperimentStatus, string> = {
  ready: 'Ready',
  draft: 'Draft',
  running: 'Running',
  complete: 'Complete',
}

export function ExperimentsPage() {
  const [selectedId, setSelectedId] = useState(EXPERIMENTS[0].id)
  const [filter, setFilter] = useState<'all' | ExperimentStatus>('all')
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState<string | null>(null)

  const list = useMemo(
    () =>
      EXPERIMENTS.filter(
        (e) =>
          (filter === 'all' || e.status === filter) &&
          (!query || e.name.toLowerCase().includes(query.toLowerCase()) || e.code.toLowerCase().includes(query.toLowerCase())),
      ),
    [filter, query],
  )
  const selected = EXPERIMENTS.find((e) => e.id === selectedId) ?? EXPERIMENTS[0]

  const shellNotice = (action: string) => {
    setNotice(`${action} is not implemented in the Visual MVP. Experiment Center is a UI shell only — no training, no backend.`)
  }

  return (
    <div className="flex h-full min-h-0 gap-3">
      <Panel
        title="Experiments"
        hint={`${list.length} of ${EXPERIMENTS.length}`}
        actions={
          <Button size="sm" variant="primary" icon={<Plus size={11} />} onClick={() => shellNotice('Creating experiments')}>
            New
          </Button>
        }
        flush
        className="min-w-0 flex-1"
      >
        <div className="flex h-full min-h-0 flex-col">
          <div className="flex items-center gap-2 border-b border-line-subtle px-2.5 py-2">
            <div className="flex flex-1 items-center gap-1.5 rounded-[5px] border border-line bg-surface-void/60 px-2 py-1">
              <Search size={11} className="text-ink-faint" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search experiments"
                aria-label="Search experiments"
                className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-ink-faint focus:outline-none"
              />
            </div>
            <Segmented
              ariaLabel="Filter experiments"
              size="sm"
              options={[
                { value: 'all' as const, label: 'All' },
                { value: 'ready' as const, label: 'Ready' },
                { value: 'draft' as const, label: 'Draft' },
                { value: 'complete' as const, label: 'Complete' },
              ]}
              value={filter}
              onChange={setFilter}
            />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {list.length === 0 ? (
              <p className="py-10 text-center text-xs text-ink-faint">No experiments match the filter.</p>
            ) : (
              <div className="space-y-1.5">
                {list.map((experiment) => (
                  <button
                    key={experiment.id}
                    type="button"
                    onClick={() => setSelectedId(experiment.id)}
                    className={cx(
                      'flex w-full items-start gap-3 rounded-[6px] border px-3 py-2.5 text-left transition-colors',
                      experiment.id === selected.id
                        ? 'border-line-strong bg-surface-hover'
                        : 'border-line bg-surface-panel/40 hover:border-line-strong hover:bg-surface-overlay',
                    )}
                  >
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] border border-line bg-surface-void text-ink-muted">
                      <FlaskConical size={13} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-xs font-medium text-ink">{experiment.name}</span>
                        <span className="shrink-0 font-mono text-[10px] text-ink-faint">{experiment.code}</span>
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10px] text-ink-faint">
                        <span>{experiment.bands.join(' · ')}</span>
                        <span>•</span>
                        <span className="font-mono">{experiment.channels.join(' ')}</span>
                        <span>•</span>
                        <span>{experiment.durationMinutes} min</span>
                      </span>
                    </span>
                    <StatusChip tone={STATUS_TONE[experiment.status]}>{STATUS_LABEL[experiment.status]}</StatusChip>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-line-subtle px-3 py-2">
            <Notice tone="warn" icon={<Lock size={11} />}>
              Experiment Center is a UI shell. Real ML training, datasets and result computation are
              out of scope for the NeuroBridge Visual MVP.
            </Notice>
          </div>
        </div>
      </Panel>

      <div className="flex w-[350px] shrink-0 flex-col gap-3 overflow-y-auto">
        <Panel
          title={selected.name}
          hint={selected.code}
          actions={<StatusChip tone={STATUS_TONE[selected.status]}>{STATUS_LABEL[selected.status]}</StatusChip>}
        >
          <p className="text-xs leading-5 text-ink-muted">{selected.description}</p>
          <div className="mt-3 border-t border-line-subtle pt-1">
            <DataRow label="Owner" value={selected.owner} mono={false} />
            <DataRow label="Bands" value={selected.bands.join(', ')} mono={false} />
            <DataRow label="Channels" value={selected.channels.join(' ')} />
            <DataRow label="Planned duration" value={`${selected.durationMinutes} min`} />
            <DataRow label="Last updated" value={selected.updated} />
            <DataRow label="Engine" value="Not implemented" mono={false} />
          </div>
          <div className="mt-2.5 flex gap-1.5">
            <Button
              size="sm"
              variant="primary"
              icon={<Play size={11} />}
              onClick={() => shellNotice('Running an experiment')}
            >
              Run
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon={<SlidersHorizontal size={11} />}
              onClick={() => shellNotice('Experiment parameter editing')}
            >
              Configure
            </Button>
          </div>
          {notice ? (
            <p className="mt-2.5 rounded-[4px] border border-info/25 bg-info/[0.06] px-2 py-1.5 text-[10px] leading-4 text-ink-muted">
              {notice}
            </p>
          ) : null}
        </Panel>

        <Panel title="Pipeline" hint="planned" className="shrink-0">
          <ol className="space-y-2">
            {[
              ['Acquire', 'Simulated 8-channel stream (available now)'],
              ['Preprocess', 'Not implemented in this milestone'],
              ['Feature extraction', 'PSD band powers (analysis view only)'],
              ['Model training', 'Out of scope — requires separate approval'],
              ['Report', 'Not implemented'],
            ].map(([step, detail], index) => (
              <li key={step} className="flex items-start gap-2.5">
                <span
                  className={cx(
                    'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border font-mono text-[10px]',
                    index === 0
                      ? 'border-ok/40 bg-ok/10 text-ok'
                      : 'border-line bg-surface-void text-ink-faint',
                  )}
                >
                  {index + 1}
                </span>
                <span className="min-w-0">
                  <span className="block text-xs text-ink">{step}</span>
                  <span className="block text-[10px] leading-4 text-ink-faint">{detail}</span>
                </span>
              </li>
            ))}
          </ol>
        </Panel>

        <Panel title="Recent activity" hint="placeholder" className="shrink-0">
          <ul className="space-y-2">
            {[
              ['Alpha baseline drafted', '2 Dec 2026'],
              ['Beta probe parameters reviewed', '5 Dec 2026'],
              ['Cross-band study archived', '18 Nov 2026'],
            ].map(([label, date]) => (
              <li key={label} className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-xs text-ink-muted">
                  <Clock size={10} className="shrink-0 text-ink-faint" />
                  <span className="truncate">{label}</span>
                </span>
                <span className="shrink-0 font-mono text-[10px] text-ink-faint">{date}</span>
              </li>
            ))}
          </ul>
        </Panel>

        <div className="mt-auto">
          <Button size="sm" variant="ghost" className="w-full" icon={<Sparkles size={11} />} onClick={() => store.navigate('settings')}>
            Configure simulation for experiments
          </Button>
        </div>
      </div>
    </div>
  )
}
