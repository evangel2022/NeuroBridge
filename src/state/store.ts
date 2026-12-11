/**
 * External application store.
 *
 * Split deliberately into two channels:
 *  - `useUiState` — React-reactive UI/workspace state. Changes only on user
 *    interaction (route, selection, band, settings), never per sample.
 *  - engine subscriptions — live values, read by canvases and the 3D scene
 *    imperatively so the scene never re-renders at frame rate.
 */

import { useSyncExternalStore } from 'react'
import { ls } from '@/lib/storage'
import { BANDS, BAND_IDS, type BandId } from '@/core/sim/bands'
import { CHANNELS, type ChannelId } from '@/core/sim/channels'
import { DEFAULT_SAMPLE_RATE, DEFAULT_SEED, DEFAULT_SIM_PARAMS, type SimParams } from '@/core/sim/synthesizer'
import { EegEngine } from '@/core/data/engine'
import type { TransportSnapshot, TransportState } from '@/core/data/types'
import type { ViewId } from '@/core/anatomy/structures'

export type RouteId =
  | 'dashboard'
  | 'braintwin'
  | 'signal-lab'
  | 'frequency'
  | 'electrodes'
  | 'experiments'
  | 'settings'

export type RenderQuality = 'high' | 'balanced' | 'performance'
export type OverlayIntensity = 'subtle' | 'standard' | 'strong'

export interface VisualSettings {
  renderQuality: RenderQuality
  overlayIntensity: OverlayIntensity
  showElectrodes: boolean
  showSensorVolume: boolean
  showAnatomyLabels: boolean
  autoRotate: boolean
  reducedMotion: boolean
}

export interface UiState {
  route: RouteId
  selectedStructure: string | null
  hoveredStructure: string | null
  isolatedStructure: string | null
  hiddenStructures: ReadonlySet<string>
  selectedBand: BandId
  focusedChannel: ChannelId
  timeWindowSeconds: number
  amplitudeScale: number
  visual: VisualSettings
  /** Named view requested by the UI; consumed by the 3D scene. */
  requestedView: { id: ViewId; nonce: number } | null
  /** Incremented to force a camera reset. */
  resetCameraNonce: number
  lastError: string | null
}

const STORAGE_KEY = 'neurobridge.studio.ui.v1'

const DEFAULT_VISUAL: VisualSettings = {
  renderQuality: 'high',
  overlayIntensity: 'standard',
  showElectrodes: true,
  showSensorVolume: true,
  showAnatomyLabels: true,
  autoRotate: false,
  reducedMotion: false,
}

const DEFAULT_UI: UiState = {
  route: 'dashboard',
  selectedStructure: 'left-frontal',
  hoveredStructure: null,
  isolatedStructure: null,
  hiddenStructures: new Set(),
  selectedBand: 'alpha',
  focusedChannel: 'Fp1',
  timeWindowSeconds: 4,
  amplitudeScale: 1,
  visual: DEFAULT_VISUAL,
  requestedView: null,
  resetCameraNonce: 0,
  lastError: null,
}

interface PersistedPrefs {
  visual?: Partial<VisualSettings>
  selectedBand?: BandId
  timeWindowSeconds?: number
  amplitudeScale?: number
  sim?: Partial<SimParams>
  disabledChannels?: ChannelId[]
}

function loadPrefs(): PersistedPrefs {
  try {
    const raw = ls.get(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as PersistedPrefs
    if (typeof parsed !== 'object' || parsed === null) return {}
    return parsed
  } catch {
    return {}
  }
}

function savePrefs(state: UiState, params: SimParams, disabled: ReadonlySet<ChannelId>): void {
  const payload: PersistedPrefs = {
    visual: state.visual,
    selectedBand: state.selectedBand,
    timeWindowSeconds: state.timeWindowSeconds,
    amplitudeScale: state.amplitudeScale,
    sim: params,
    disabledChannels: [...disabled],
  }
  ls.set(STORAGE_KEY, JSON.stringify(payload))
}

class AppStore {
  private state: UiState
  private listeners = new Set<() => void>()
  readonly engine: EegEngine
  private persistQueued = false

  constructor() {
    const prefs = loadPrefs()
    const disabled = new Set<ChannelId>(prefs.disabledChannels ?? [])
    const params: SimParams = {
      ...DEFAULT_SIM_PARAMS,
      ...(prefs.sim ?? {}),
      bandPower: { ...DEFAULT_SIM_PARAMS.bandPower, ...(prefs.sim?.bandPower ?? {}) },
    }
    const selectedBand: BandId =
      prefs.selectedBand && BAND_IDS.includes(prefs.selectedBand) ? prefs.selectedBand : 'alpha'

    this.state = {
      ...DEFAULT_UI,
      selectedBand,
      timeWindowSeconds: prefs.timeWindowSeconds ?? DEFAULT_UI.timeWindowSeconds,
      amplitudeScale: prefs.amplitudeScale ?? 1,
      visual: { ...DEFAULT_VISUAL, ...(prefs.visual ?? {}) },
    }
    this.engine = new EegEngine({
      sampleRate: DEFAULT_SAMPLE_RATE,
      params,
      disabled,
      selectedBand,
    })
  }

  getState = (): UiState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private set(patch: Partial<UiState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
    this.queuePersist()
  }

  private queuePersist(): void {
    if (this.persistQueued) return
    this.persistQueued = true
    queueMicrotask(() => {
      this.persistQueued = false
      savePrefs(this.state, this.engine.getParams(), this.engine.getDisabledChannels())
    })
  }

  // ── navigation ───────────────────────────────────────────────────────────

  navigate(route: RouteId): void {
    if (this.state.route === route) return
    this.set({ route })
  }

  // ── anatomy selection ────────────────────────────────────────────────────

  selectStructure(id: string | null): void {
    this.set({ selectedStructure: id })
  }

  hoverStructure(id: string | null): void {
    if (this.state.hoveredStructure === id) return
    this.set({ hoveredStructure: id })
  }

  toggleIsolate(id: string): void {
    this.set({ isolatedStructure: this.state.isolatedStructure === id ? null : id })
  }

  clearIsolation(): void {
    if (this.state.isolatedStructure === null) return
    this.set({ isolatedStructure: null })
  }

  toggleHidden(id: string): void {
    const next = new Set(this.state.hiddenStructures)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    this.set({ hiddenStructures: next })
  }

  /** Replace the hidden set wholesale (used for group-level show/hide). */
  setHiddenStructures(ids: Iterable<string>): void {
    this.set({ hiddenStructures: new Set(ids) })
  }

  showAllStructures(): void {
    this.set({ hiddenStructures: new Set(), isolatedStructure: null })
  }

  // ── bands & channels ─────────────────────────────────────────────────────

  setBand(band: BandId): void {
    if (this.state.selectedBand === band) return
    this.set({ selectedBand: band })
    this.engine.setSelectedBand(band)
  }

  setFocusedChannel(channel: ChannelId): void {
    if (this.state.focusedChannel === channel) return
    this.set({ focusedChannel: channel })
  }

  toggleChannel(channelId: ChannelId): void {
    this.engine.setChannelEnabled(channelId, !this.engine.isChannelEnabled(channelId))
    this.set({})
  }

  setChannelEnabled(channelId: ChannelId, enabled: boolean): void {
    this.engine.setChannelEnabled(channelId, enabled)
    this.set({})
  }

  setAllChannelsEnabled(enabled: boolean): void {
    for (const channel of CHANNELS) this.engine.setChannelEnabled(channel.id, enabled)
    this.set({})
  }

  // ── view / display ───────────────────────────────────────────────────────

  requestView(id: ViewId): void {
    this.set({
      requestedView: { id, nonce: (this.state.requestedView?.nonce ?? 0) + 1 },
      visual: { ...this.state.visual, autoRotate: false },
    })
  }

  resetCamera(): void {
    this.set({
      resetCameraNonce: this.state.resetCameraNonce + 1,
      visual: { ...this.state.visual, autoRotate: false },
    })
  }

  setTimeWindow(seconds: number): void {
    const clamped = Math.max(1, Math.min(10, Math.round(seconds * 2) / 2))
    if (clamped === this.state.timeWindowSeconds) return
    this.set({ timeWindowSeconds: clamped })
  }

  setAmplitudeScale(scale: number): void {
    const clamped = Math.max(0.25, Math.min(4, Math.round(scale * 20) / 20))
    if (clamped === this.state.amplitudeScale) return
    this.set({ amplitudeScale: clamped })
  }

  setVisual(patch: Partial<VisualSettings>): void {
    this.set({ visual: { ...this.state.visual, ...patch } })
  }

  // ── simulation parameters ────────────────────────────────────────────────

  setBandPower(band: BandId, value: number): void {
    const params = this.engine.getParams()
    const clamped = Math.max(0, Math.min(100, Math.round(value)))
    if (params.bandPower[band] === clamped) return
    this.engine.setParams({ bandPower: { ...params.bandPower, [band]: clamped } })
    this.set({})
  }

  setNoise(noise: number): void {
    const clamped = Math.max(0, Math.min(20, Math.round(noise * 10) / 10))
    if (this.engine.getParams().noise === clamped) return
    this.engine.setParams({ noise: clamped })
    this.set({})
  }

  setGain(gain: number): void {
    const clamped = Math.max(0.25, Math.min(2, Math.round(gain * 100) / 100))
    if (this.engine.getParams().gain === clamped) return
    this.engine.setParams({ gain: clamped })
    this.set({})
  }

  setSeed(seed: number): void {
    const clamped = Math.max(0, Math.min(4294967295, Math.floor(seed) || 0))
    if (this.engine.getParams().seed === clamped) return
    this.engine.setParams({ seed: clamped })
    this.set({})
  }

  setSampleRate(sr: number): void {
    if (sr === this.engine.getSampleRate()) return
    this.engine.setSampleRate(sr)
    this.set({})
  }

  applyProfile(profile: 'resting' | 'focused' | 'drowsy'): void {
    const presets: Record<'resting' | 'focused' | 'drowsy', Record<BandId, number>> = {
      resting: { delta: 28, theta: 26, alpha: 80, beta: 24, gamma: 14 },
      focused: { delta: 22, theta: 24, alpha: 30, beta: 76, gamma: 42 },
      drowsy: { delta: 64, theta: 72, alpha: 28, beta: 16, gamma: 10 },
    }
    this.engine.setParams({ bandPower: { ...presets[profile] } })
    this.set({})
  }

  resetSimulationParams(): void {
    this.engine.setParams({
      ...DEFAULT_SIM_PARAMS,
      bandPower: { ...DEFAULT_SIM_PARAMS.bandPower },
      seed: DEFAULT_SEED,
    })
    this.set({})
  }

  /** Full session reset: transport, buffers and analysis windows. */
  resetSession(): void {
    this.engine.reset()
    this.set({})
  }

  reportError(message: string | null): void {
    this.set({ lastError: message })
  }
}

export const store = new AppStore()

// ── React bindings ────────────────────────────────────────────────────────

export function useUiState(): UiState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState)
}

export function useTransport(): TransportSnapshot {
  return useSyncExternalStore(
    (l) => store.engine.subscribeTransport(l),
    () => store.engine.getSnapshot(),
    () => store.engine.getSnapshot(),
  )
}

export function useTransportState(): TransportState {
  return useSyncExternalStore(
    (l) => store.engine.subscribeTransport(l),
    () => store.engine.getState(),
    () => store.engine.getState(),
  )
}

/** Subscribe to engine *frame* events without causing React renders. */
export function subscribeFrames(listener: () => void): () => void {
  return store.engine.subscribeFrame(listener)
}

export const BAND_LIST = BANDS
