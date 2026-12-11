import { useMemo, useState } from 'react'
import {
  Camera,
  Crosshair,
  Layers2,
  Maximize2,
  Orbit,
  ScanLine,
  Sparkles,
} from 'lucide-react'
import { Panel } from '@/components/ui/Panel'
import { Button } from '@/components/ui/Button'
import { Segmented } from '@/components/ui/Segmented'
import { Switch } from '@/components/ui/Switch'
import { StatusChip } from '@/components/ui/Status'
import { BandBadge } from '@/components/ui/BandBadge'
import { Notice } from '@/components/ui/States'
import { BrainStage } from '@/components/brain/BrainStage'
import { AnatomyTree } from '@/components/brain/twin/AnatomyTree'
import {
  REGIONS,
  STRUCTURE_BY_ID,
  VIEW_LABELS,
  type ViewId,
} from '@/core/anatomy/structures'
import { BANDS, BAND_BY_ID } from '@/core/sim/bands'
import { CHANNELS, type ChannelId } from '@/core/sim/channels'
import { store, useUiState } from '@/state/store'
import { ReplayPanel } from '@/components/eeg/ReplayPanel'
import { ClassificationPanel } from '@/components/eeg/ClassificationPanel'
import { BandValuesPanel } from '@/components/eeg/BandValuesPanel'
import { useReplayOverlay } from '@/components/eeg/useReplayOverlay'
import { cx } from '@/lib/cx'

const VIEWS: { value: ViewId; label: string }[] = (
  ['anterior', 'posterior', 'left', 'right', 'superior', 'inferior'] as ViewId[]
).map((id) => ({ value: id, label: VIEW_LABELS[id].replace(' lateral', '') }))

export function BrainTwinPage({ stageMounted = true }: { stageMounted?: boolean } = {}) {
  const ui = useUiState()
  // While a recorded session is loaded this hook hands overlay ownership to the
  // replay stream; otherwise the synthetic engine drives it (NB-UI-001 parity).
  useReplayOverlay()
  const [hoveredChannel, setHoveredChannel] = useState<ChannelId | null>(null)
  const band = BAND_BY_ID[ui.selectedBand]
  const selected = ui.selectedStructure ? STRUCTURE_BY_ID[ui.selectedStructure] : null

  const regionForStructure = useMemo(() => {
    if (!ui.selectedStructure) return null
    return REGIONS.find((r) => r.structures.includes(ui.selectedStructure!)) ?? null
  }, [ui.selectedStructure])

  return (
    <div className="flex h-full min-h-0 gap-3">
      {/* Anatomy tree */}
      <Panel title="Anatomy" hint="BodyParts3D" flush className="w-[252px] shrink-0">
        <AnatomyTree />
      </Panel>

      {/* Stage */}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="relative min-h-0 flex-1 overflow-hidden rounded-[10px] border border-line bg-surface-void">
          {stageMounted ? (
          <BrainStage
            selectedStructure={ui.selectedStructure}
            isolatedStructure={ui.isolatedStructure}
            hiddenStructures={ui.hiddenStructures}
            focusedChannel={hoveredChannel ?? ui.focusedChannel}
            selectedBandColor={band.color}
            requestedView={ui.requestedView}
            resetCameraNonce={ui.resetCameraNonce}
            visual={ui.visual}
            onSelectStructure={(id) => store.selectStructure(id)}
            onHoverStructure={(id) => store.hoverStructure(id)}
            onSelectChannel={(id) => store.setFocusedChannel(id)}
            onHoverChannel={setHoveredChannel}
          />
          ) : null}

          {/* Sensor-space disclaimer, always visible over the stage */}
          <div className="pointer-events-none absolute left-2.5 top-2.5 z-20 flex items-center gap-1.5 rounded-[5px] border border-warn/25 bg-surface-raised/90 px-2 py-1 backdrop-blur-sm">
            <ScanLine size={11} className="text-warn" />
            <span className="text-[10px] font-medium leading-none text-ink-muted">
              Illustrative sensor-space overlay - not source localisation
            </span>
          </div>

          {/* Selected structure caption */}
          {selected ? (
            <div className="pointer-events-none absolute right-2.5 top-2.5 z-20 flex items-center gap-2 rounded-[5px] border border-line bg-surface-raised/90 px-2 py-1 backdrop-blur-sm">
              <Camera size={11} className="text-cyan/80" />
              <span className="text-[11px] font-medium text-ink">{selected.name}</span>
              <span className="font-mono text-[9px] text-ink-faint">{selected.fma}</span>
            </div>
          ) : null}

          {/* Named views + camera controls */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end justify-between gap-3 p-2.5">
            <div className="pointer-events-auto flex items-center gap-1 rounded-[7px] border border-line bg-surface-raised/92 p-1 backdrop-blur-sm">
              <span className="px-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-faint">
                View
              </span>
              <Segmented
                ariaLabel="Anatomical view"
                size="sm"
                options={VIEWS}
                value={ui.requestedView?.id ?? 'anterior'}
                onChange={(id) => store.requestView(id)}
              />
            </div>
            <div className="pointer-events-auto flex items-center gap-1 rounded-[7px] border border-line bg-surface-raised/92 p-1 backdrop-blur-sm">
              <Button
                size="sm"
                variant="ghost"
                icon={<Crosshair size={12} />}
                onClick={() => store.resetCamera()}
                title="Reset camera to the anterior view"
              >
                Reset camera
              </Button>
              <Button
                size="sm"
                variant="ghost"
                square
                active={ui.visual.autoRotate}
                onClick={() => store.setVisual({ autoRotate: !ui.visual.autoRotate })}
                title="Toggle slow auto-rotation"
                aria-label="Toggle auto-rotation"
                icon={<Orbit size={13} />}
              />
            </div>
          </div>
        </div>

        {/* Region quick-select */}
        <Panel title="Regions" hint="select and frame" className="shrink-0" flush>
          <div className="flex flex-wrap items-center gap-1.5 p-2">
            {REGIONS.map((region) => {
              const active = regionForStructure?.id === region.id
              return (
                <button
                  key={region.id}
                  type="button"
                  onClick={() => {
                    store.selectStructure(region.structures[0])
                    store.requestView(region.view)
                  }}
                  className={cx(
                    'flex h-7 items-center gap-1.5 rounded-[5px] border px-2.5 text-xs transition-colors',
                    active
                      ? 'border-cyan/45 bg-cyan/10 text-cyan-soft'
                      : 'border-line bg-surface-panel/60 text-ink-muted hover:border-line-strong hover:text-ink',
                  )}
                >
                  <Maximize2 size={10} className="opacity-70" />
                  {region.label}
                </button>
              )
            })}
            <div className="ml-auto flex items-center gap-1.5">
              <Button
                size="sm"
                variant={ui.isolatedStructure ? 'primary' : 'secondary'}
                icon={<Layers2 size={11} />}
                disabled={!ui.selectedStructure && !ui.isolatedStructure}
                onClick={() => {
                  const target = ui.isolatedStructure ?? ui.selectedStructure
                  if (target) store.toggleIsolate(target)
                }}
              >
                {ui.isolatedStructure ? 'Stop isolate' : 'Isolate'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => store.showAllStructures()}
                disabled={ui.hiddenStructures.size === 0 && ui.isolatedStructure === null}
              >
                Restore all
              </Button>
            </div>
          </div>
        </Panel>
      </div>

      {/* Right rail */}
      {/* Right rail. Widened for NB-002-D: the replay transport, classification
          result and measured-band panels need room; the column scrolls. */}
      <div className="flex w-[20rem] shrink-0 flex-col gap-3 overflow-y-auto pr-0.5">
        <Panel
          title={selected ? selected.name : 'No structure selected'}
          hint={selected ? selected.fma : undefined}
          className="shrink-0"
        >
          {selected ? (
            <>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: selected.color }}
                />
                <span className="min-w-0 text-2xs text-ink-dim">
                  {selected.group} / {selected.hemisphere}
                  {selected.internal ? ' / deep structure' : ''}
                </span>
                {regionForStructure ? (
                  <StatusChip tone="cyan" className="ml-auto shrink-0">
                    {regionForStructure.label}
                  </StatusChip>
                ) : null}
              </div>
              <p className="mt-2 text-xs leading-5 text-ink-muted">{selected.description}</p>
              <div className="mt-2.5 flex gap-1.5">
                <Button size="sm" variant="secondary" onClick={() => store.toggleIsolate(selected.id)}>
                  {ui.isolatedStructure === selected.id ? 'Show all' : 'Isolate'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => store.toggleHidden(selected.id)}>
                  {ui.hiddenStructures.has(selected.id) ? 'Unhide' : 'Hide'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  square
                  onClick={() => store.selectStructure(null)}
                  aria-label="Clear selection"
                  icon={<Crosshair size={12} />}
                />
              </div>
            </>
          ) : (
            <p className="text-xs text-ink-dim">
              Click a structure in the brain or choose one from the anatomy tree to inspect it.
            </p>
          )}
        </Panel>

        <ReplayPanel />`r`n`r`n        <ClassificationPanel />`r`n`r`n        <BandValuesPanel selectedBand={ui.selectedBand} />`r`n`r`n        <Panel title="Activity overlay" hint="illustrative" className="shrink-0">
          <div className="space-y-1">
            {BANDS.map((b) => {
              const active = ui.selectedBand === b.id
              return (
                <BandBadge
                  key={b.id}
                  symbol={b.symbol}
                  label={b.label}
                  range={`${b.from}–${b.to} Hz`}
                  color={b.color}
                  active={active}
                  onClick={() => store.setBand(b.id)}
                  title={`Emphasise ${b.label}`}
                >
                  {active ? <Sparkles size={10} style={{ color: b.color }} aria-hidden="true" /> : null}
                </BandBadge>
              )
            })}
          </div>
          <div className="mt-3 space-y-2 border-t border-line-subtle pt-3">
            <Switch
              checked={ui.visual.showElectrodes}
              onChange={(v) => store.setVisual({ showElectrodes: v })}
              label="Electrode markers"
              hint="10-20 labels on the sensor envelope"
            />
            <Switch
              checked={ui.visual.showSensorVolume}
              onChange={(v) => store.setVisual({ showSensorVolume: v })}
              label="Sensor envelope"
              hint="Faint reference ellipsoid"
            />
          </div>
          <div className="mt-3">
            <span className="kicker mb-1.5 block">Intensity</span>
            <Segmented
              ariaLabel="Overlay intensity"
              size="sm"
              fluid
              options={[
                { value: 'subtle' as const, label: 'Subtle' },
                { value: 'standard' as const, label: 'Standard' },
                { value: 'strong' as const, label: 'Strong' },
              ]}
              value={ui.visual.overlayIntensity}
              onChange={(v) => store.setVisual({ overlayIntensity: v })}
            />
          </div>
        </Panel>

        <Panel title="Electrodes" hint={`${CHANNELS.length} channels`} className="shrink-0" flush>
          <div className="grid grid-cols-4 gap-1 p-2">
            {CHANNELS.map((channel) => (
              <button
                key={channel.id}
                type="button"
                onClick={() => store.setFocusedChannel(channel.id)}
                aria-pressed={ui.focusedChannel === channel.id}
                className={cx(
                  'h-7 rounded-[4px] border font-mono text-[10px] transition-colors',
                  ui.focusedChannel === channel.id
                    ? 'border-cyan/50 bg-cyan/12 text-cyan-soft'
                    : 'border-line text-ink-dim hover:border-line-strong hover:text-ink-muted',
                )}
              >
                {channel.id}
              </button>
            ))}
          </div>
        </Panel>

        <div className="mt-auto space-y-2">
          <Notice tone="warn" icon={<ScanLine size={11} />}>
            The band glow is a synthetic sensor-space visualisation mapped onto anatomy for
            illustration. It is not EEG source localisation and carries no clinical meaning.
          </Notice>
          <Notice>
            Model: BodyParts3D 4.0, DBCLS, CC BY 4.0. Prepared by organui/brain-3d (MIT). See
            THIRD_PARTY_NOTICES.md.
          </Notice>
        </div>
      </div>
    </div>
  )
}
