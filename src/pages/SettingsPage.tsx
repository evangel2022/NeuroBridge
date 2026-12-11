import { useState } from 'react'
import {
  BadgeCheck,
  ChevronDown,
  Cpu,
  Dices,
  Gauge,
  Monitor,
  RotateCcw,
  Sparkles,
  Wand2,
} from 'lucide-react'
import { Panel } from '@/components/ui/Panel'
import { Button } from '@/components/ui/Button'
import { Switch } from '@/components/ui/Switch'
import { Slider } from '@/components/ui/Slider'
import { Segmented } from '@/components/ui/Segmented'
import { Notice } from '@/components/ui/States'
import { DataRow } from '@/components/ui/Metric'
import { WaveformCanvas } from '@/components/signals/WaveformCanvas'
import { BANDS } from '@/core/sim/bands'
import { store, useTransport, useUiState } from '@/state/store'
import { formatHz } from '@/lib/format'
import { cx } from '@/lib/cx'
import { ls } from '@/lib/storage'

const PRESETS = [
  { id: 'resting', label: 'Resting', hint: 'Alpha dominant, relaxed wakefulness' },
  { id: 'focused', label: 'Focused', hint: 'Beta / gamma elevated, alpha attenuated' },
  { id: 'drowsy', label: 'Drowsy', hint: 'Theta / delta dominant' },
] as const

export function SettingsPage() {
  const ui = useUiState()
  const transport = useTransport()
  const params = store.engine.getParams()
  const [seedText, setSeedText] = useState(String(params.seed))
  const [showProvenance, setShowProvenance] = useState(false)

  const commitSeed = () => {
    const parsed = Number.parseInt(seedText, 10)
    if (Number.isFinite(parsed)) store.setSeed(parsed)
    else setSeedText(String(params.seed))
  }

  return (
    <div className="flex h-full min-h-0 gap-3 overflow-hidden">
      {/* Panels in this scrolling column must size to their content: the .panel
          class is a flex column, so without shrink-0 they stretch and overlap. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto pr-0.5">
        {/* Visual */}
        <Panel
          title="Visual"
          hint="rendering & motion"
          className="shrink-0"
          actions={<Monitor size={13} className="text-ink-faint" />}
        >
          <div className="grid grid-cols-[1fr_1fr] gap-x-6 gap-y-3">
            <div>
              <span className="kicker mb-1.5 block">Rendering quality</span>
              <Segmented
                ariaLabel="Rendering quality"
                fluid
                options={[
                  { value: 'high' as const, label: 'High' },
                  { value: 'balanced' as const, label: 'Balanced' },
                  { value: 'performance' as const, label: 'Performance' },
                ]}
                value={ui.visual.renderQuality}
                onChange={(v) => store.setVisual({ renderQuality: v })}
              />
              <p className="mt-1.5 text-2xs leading-4 text-ink-faint">
                High: native DPR + environment lighting and sulcal detail. Performance: 1× DPR,
                simplified shading.
              </p>
            </div>
            <div>
              <span className="kicker mb-1.5 block">Overlay intensity</span>
              <Segmented
                ariaLabel="Overlay intensity"
                fluid
                options={[
                  { value: 'subtle' as const, label: 'Subtle' },
                  { value: 'standard' as const, label: 'Standard' },
                  { value: 'strong' as const, label: 'Strong' },
                ]}
                value={ui.visual.overlayIntensity}
                onChange={(v) => store.setVisual({ overlayIntensity: v })}
              />
              <p className="mt-1.5 text-2xs leading-4 text-ink-faint">
                Multiplier applied to the illustrative band emphasis on the brain surface.
              </p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2.5 border-t border-line-subtle pt-3">
            <Switch
              checked={ui.visual.showElectrodes}
              onChange={(v) => store.setVisual({ showElectrodes: v })}
              label="Electrode markers"
              hint="10–20 labels on the sensor envelope"
            />
            <Switch
              checked={ui.visual.showSensorVolume}
              onChange={(v) => store.setVisual({ showSensorVolume: v })}
              label="Sensor envelope"
              hint="Faint reference ellipsoid"
            />
            <Switch
              checked={ui.visual.showAnatomyLabels}
              onChange={(v) => store.setVisual({ showAnatomyLabels: v })}
              label="Anatomy labels"
              hint="Structure captions in the stage"
            />
            <Switch
              checked={ui.visual.autoRotate}
              onChange={(v) => store.setVisual({ autoRotate: v })}
              label="Auto-rotate camera"
              hint="Slow orbit when idle"
            />
            <Switch
              checked={ui.visual.reducedMotion}
              onChange={(v) => store.setVisual({ reducedMotion: v })}
              label="Reduced motion"
              hint="Disable camera easing and pulses"
            />
          </div>
        </Panel>

        {/* Simulation */}
        <Panel
          title="Data simulation"
          hint="deterministic · local"
          className="shrink-0"
          actions={<Dices size={13} className="text-ink-faint" />}
        >
          <div className="grid grid-cols-[1fr_220px] gap-6">
            <div className="space-y-3">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="kicker">Band power</span>
                  <div className="flex gap-1">
                    {PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.hint}
                        onClick={() => store.applyProfile(preset.id)}
                        className="rounded-[4px] border border-line px-1.5 py-0.5 text-[10px] text-ink-dim transition-colors hover:border-line-strong hover:text-ink"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-x-5 gap-y-2">
                  {BANDS.map((band) => (
                    <Slider
                      key={band.id}
                      label={`${band.symbol}  ${band.label}`}
                      value={params.bandPower[band.id]}
                      min={0}
                      max={100}
                      step={1}
                      accent={band.color}
                      onChange={(v) => store.setBandPower(band.id, v)}
                      format={(v) => `${v}`}
                    />
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-5 gap-y-3 border-t border-line-subtle pt-3">
                <Slider
                  label="Noise floor"
                  value={params.noise}
                  min={0}
                  max={20}
                  step={0.1}
                  onChange={(v) => store.setNoise(v)}
                  format={(v) => `${v.toFixed(1)} µV`}
                  hint="White + coloured noise amplitude"
                />
                <Slider
                  label="Signal gain"
                  value={params.gain}
                  min={0.25}
                  max={2}
                  step={0.01}
                  onChange={(v) => store.setGain(v)}
                  format={(v) => `${v.toFixed(2)}×`}
                  hint="Scales all channel amplitudes"
                />
              </div>
              <div className="flex items-end gap-2 border-t border-line-subtle pt-3">
                <div className="flex-1">
                  <label htmlFor="seed" className="kicker mb-1 block">
                    Random seed
                  </label>
                  <input
                    id="seed"
                    value={seedText}
                    onChange={(e) => setSeedText(e.target.value.replace(/[^0-9]/g, '').slice(0, 10))}
                    onBlur={commitSeed}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        commitSeed()
                        ;(e.target as HTMLInputElement).blur()
                      }
                    }}
                    className="h-8 w-full rounded-[5px] border border-line bg-surface-void/60 px-2 font-mono text-xs tabular text-ink focus:border-cyan/50 focus:outline-none"
                  />
                </div>
                <div className="w-[150px]">
                  <label htmlFor="rate" className="kicker mb-1 block">
                    Sampling rate
                  </label>
                  <select
                    id="rate"
                    value={transport.sampleRate}
                    onChange={(e) => store.setSampleRate(Number(e.target.value))}
                    className="h-8 w-full rounded-[5px] border border-line bg-surface-void/60 px-2 text-xs text-ink focus:border-cyan/50 focus:outline-none"
                  >
                    <option value={100}>100 Hz</option>
                    <option value={250}>250 Hz (nominal)</option>
                    <option value={500}>500 Hz</option>
                  </select>
                </div>
                <Button
                  size="md"
                  variant="secondary"
                  icon={<Wand2 size={12} />}
                  onClick={() => {
                    const next = Math.floor(Math.random() * 4294967295)
                    setSeedText(String(next))
                    store.setSeed(next)
                  }}
                >
                  Randomise
                </Button>
                <Button
                  size="md"
                  variant="primary"
                  icon={<Sparkles size={12} />}
                  onClick={() => {
                    setSeedText(String(params.seed))
                    store.resetSession()
                    store.engine.start()
                  }}
                >
                  Repro & start
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="kicker">Live preview</span>
              <div className="well h-[150px] overflow-hidden">
                <WaveformCanvas
                  timeWindow={2}
                  amplitudeScale={1}
                  focusedChannel={null}
                  showGrid
                  compact
                />
              </div>
              <Notice>
                The same seed and parameters always reproduce the same samples. Changing a band
                changes the waveform and the spectrum predictably.
              </Notice>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-3">
            <div className="flex items-center gap-2 text-2xs text-ink-faint">
              <Gauge size={11} />
              <span className="font-mono tabular">
                {formatHz(transport.sampleRate)} · seed {params.seed} · noise {params.noise.toFixed(1)} µV
              </span>
            </div>
            <div className="flex gap-1.5">
              <Button size="sm" variant="ghost" icon={<RotateCcw size={11} />} onClick={() => {
                store.resetSimulationParams()
                setSeedText('20260101')
              }}>
                Reset simulation defaults
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  ls.remove('neurobridge.studio.ui.v1')
                  window.location.reload()
                }}
              >
                Reset all preferences
              </Button>
            </div>
          </div>
        </Panel>

        {/* About / attribution */}
        <Panel
          title="About & attribution"
          hint="open source"
          className="shrink-0"
          actions={<BadgeCheck size={13} className="text-ink-faint" />}
        >
          <div className="grid grid-cols-[1fr_1fr] gap-x-6">
            <div>
              <DataRow label="Application" value="NeuroBridge Studio 0.1.0" mono={false} />
              <DataRow label="Copyright" value="© 2026 Lei Meng" mono={false} />
              <DataRow label="Desktop shell" value="Tauri 2 · WebView2" mono={false} />
              <DataRow label="EEG source" value="Recorded EDF replay / simulated" mono={false} />
              <DataRow label="Application licence" value="Apache-2.0" mono={false} />
            </div>
            <div>
              <DataRow label="Anatomy model" value="BodyParts3D 4.0 · CC BY 4.0" mono={false} />
              <DataRow label="Model rights" value="DBCLS (not Apache-2.0)" mono={false} />
              <DataRow label="Mesh preparation" value="organui/brain-3d · MIT" mono={false} />
              <DataRow label="Rendering" value="three.js · R3F · Drei" mono={false} />
              <DataRow label="Charts" value="Apache ECharts · Apache-2.0" mono={false} />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowProvenance((v) => !v)}
            aria-expanded={showProvenance}
            className="mt-3 flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink"
          >
            <ChevronDown size={12} className={cx('transition-transform', showProvenance && 'rotate-180')} />
            Model provenance and licence notices
          </button>
          {showProvenance ? (
            <div className="mt-2 space-y-2 rounded-[6px] border border-line bg-surface-void/50 p-3 text-[11px] leading-5 text-ink-dim">
              <p>
                <strong className="text-ink">BodyParts3D 4.0</strong> — © The Database Center for Life
                Science (DBCLS), licensed under{' '}
                <a
                  href="https://creativecommons.org/licenses/by/4.0/"
                  target="_blank"
                  rel="noreferrer"
                  className="text-cyan-soft hover:underline"
                >
                  CC BY 4.0
                </a>{' '}
                (updated 2025-02-27 archive grant). Retrieved 2026-09-25, 99% polygon-reduced IS-A
                archive.
              </p>
              <p>
                <strong className="text-ink">Modifications</strong> — 45 source meshes grouped into 19
                runtime structures; triangulated; recentred and uniformly scaled (×0.02); axes
                changed from Z-up to Y-up; smooth normals recomputed; illustrative colours assigned;
                converted to GLB. Materials are overridden at render time by NeuroBridge Studio.
              </p>
              <p>
                <strong className="text-ink">organui/brain-3d</strong> — MIT © OrganUI contributors.
                Used for the prepared model, structure mapping and provenance documentation; no
                application code was copied.
              </p>
              <p>
                Full notices: <span className="font-mono text-ink-muted">THIRD_PARTY_NOTICES.md</span>{' '}
                and <span className="font-mono text-ink-muted">docs/reuse/</span> in the application
                source.
              </p>
            </div>
          ) : null}
        </Panel>
      </div>

      <div className="flex w-[264px] shrink-0 flex-col gap-3 overflow-y-auto">
        <Panel title="System" hint="runtime" className="shrink-0">
          <div className="space-y-0.5">
            <DataRow label="Transport" value={transport.state} mono={false} />
            <DataRow label="Sample rate" value={formatHz(transport.sampleRate)} />
            <DataRow label="Clock" value={`${transport.elapsed.toFixed(1)} s`} />
            <DataRow label="Frame rate" value={transport.fps > 0 ? `${transport.fps.toFixed(0)} fps` : '—'} />
            <DataRow label="Dropped" value={String(transport.dropped)} />
            <DataRow label="WebView" value={detectShell()} mono={false} />
          </div>
        </Panel>
        <Panel title="Safety" hint="synthetic data" className="shrink-0">
          <div className="space-y-2 text-[11px] leading-4 text-ink-dim">
            <p>
              This build contains no EEG hardware integration and performs no network requests. All
              runtime data is generated in-process and kept in memory or local preferences.
            </p>
            <p>
              Brain activity overlays are illustrative sensor-space visualisations, not source
              localisation, and no output is clinically valid.
            </p>
          </div>
          <div className="mt-2.5 flex items-center gap-1.5 rounded-[5px] border border-line bg-surface-void/50 px-2 py-1.5">
            <Cpu size={11} className="text-ok" />
            <span className="text-[10px] text-ink-muted">Offline · local-first · simulated</span>
          </div>
        </Panel>
      </div>
    </div>
  )
}

function detectShell(): string {
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  return isTauri ? 'Tauri (WebView2)' : 'Browser preview'
}
