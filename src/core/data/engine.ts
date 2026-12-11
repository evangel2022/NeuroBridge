/**
 * EegEngine — the single owner of live simulation state.
 *
 * Design goals:
 *  - The 3D scene and the canvases read from this object imperatively through
 *    `subscribe*` / `getOverlay` / `history`. React state changes only for coarse
 *    status (idle/running/paused) and settings, never per sample or per frame.
 *  - Time advancement is driven by a monotonic sample budget derived from real
 *    elapsed time, so a slow frame does not slow the signal clock.
 *  - All sample production is deterministic: (params, seed, sample start) fully
 *    determine the output. Restarting after a reset replays identical data.
 */

import { BAND_IDS, BAND_BY_ID, emptyBandPower, type BandId } from '../sim/bands'
import { CHANNELS, REGION_BAND_WEIGHTS, type ChannelId } from '../sim/channels'
import {
  bandEnvelopeAt,
  createChannelNoise,
  DEFAULT_SAMPLE_RATE,
  DEFAULT_SIM_PARAMS,
  sampleAt,
  type ChannelNoise,
  type SimParams,
} from '../sim/synthesizer'
import { BUFFER_SECONDS, type OverlayFrame, type TransportSnapshot, type TransportState } from './types'
import { SignalHistory } from './ringBuffer'

type Listener = () => void

export interface EegEngineOptions {
  sampleRate?: number
  params?: SimParams
  disabled?: Iterable<ChannelId>
  selectedBand?: BandId
}

const TICK_MS = 40

/** Marker size maps to full activity at this RMS (uV, synthetic scale). */
export const PEAK_RMS_UV = 42

export class EegEngine {
  history: SignalHistory
  private params: SimParams
  private sampleRate: number
  private disabled: Set<ChannelId>
  private selectedBand: BandId

  private state: TransportState = 'idle'
  private sampleIndex = 0
  private startedAt = 0
  private elapsedBeforeStart = 0
  private fps = 0

  private timer: ReturnType<typeof setInterval> | null = null
  private lastTickAt = 0
  private noiseCache = new Map<ChannelId, { seed: number; noise: ChannelNoise }>()

  private transportListeners = new Set<Listener>()
  private frameListeners = new Set<Listener>()
  private overlay: OverlayFrame
  private snapshot: TransportSnapshot
  private channelRms: Record<ChannelId, number>
  private overlayRms: Record<ChannelId, number>

  constructor(options: EegEngineOptions = {}) {
    this.sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE
    this.params = { ...DEFAULT_SIM_PARAMS, ...(options.params ?? {}) }
    this.disabled = new Set(options.disabled ?? [])
    this.selectedBand = options.selectedBand ?? 'alpha'
    this.history = new SignalHistory(this.sampleRate, BUFFER_SECONDS)
    this.channelRms = Object.fromEntries(CHANNELS.map((c) => [c.id, 0])) as Record<ChannelId, number>
    this.overlayRms = { ...this.channelRms }
    this.snapshot = {
      state: 'idle',
      sampleIndex: 0,
      elapsed: 0,
      sampleRate: this.sampleRate,
      fps: 0,
      dropped: 0,
    }
    this.overlay = {
      weights: this.computeOverlayWeights(),
      channelRms: { ...this.overlayRms },
      at: Date.now(),
    }
  }

  // ── subscriptions ────────────────────────────────────────────────────────

  subscribeTransport(listener: Listener): () => void {
    this.transportListeners.add(listener)
    return () => this.transportListeners.delete(listener)
  }

  subscribeFrame(listener: Listener): () => void {
    this.frameListeners.add(listener)
    return () => this.frameListeners.delete(listener)
  }

  private emitTransport(): void {
    this.refreshSnapshot()
    for (const listener of this.transportListeners) listener()
  }

  private emitFrame(): void {
    for (const listener of this.frameListeners) listener()
  }

  // ── configuration ────────────────────────────────────────────────────────

  getParams(): SimParams {
    return this.params
  }

  /**
   * Apply simulation parameters. Changing the seed, noise or band magnitudes
   * does NOT rewind the clock — the change applies from the next sample onward,
   * exactly like turning a dial on a signal generator.
   */
  setParams(next: Partial<SimParams>): void {
    const seedChanged = next.seed !== undefined && next.seed !== this.params.seed
    this.params = { ...this.params, ...next }
    if (seedChanged) this.noiseCache.clear()
    this.refreshOverlay()
    this.emitTransport()
    this.emitFrame()
  }

  setSelectedBand(band: BandId): void {
    if (this.selectedBand === band) return
    this.selectedBand = band
    this.refreshOverlay()
    this.emitFrame()
  }

  getSelectedBand(): BandId {
    return this.selectedBand
  }

  setChannelEnabled(channelId: ChannelId, enabled: boolean): void {
    if (enabled) this.disabled.delete(channelId)
    else this.disabled.add(channelId)
    this.refreshOverlay()
    this.emitTransport()
    this.emitFrame()
  }

  isChannelEnabled(channelId: ChannelId): boolean {
    return !this.disabled.has(channelId)
  }

  getDisabledChannels(): ReadonlySet<ChannelId> {
    return this.disabled
  }

  /** Changing the nominal rate rebuilds storage and clears the buffer. */
  setSampleRate(sr: number): void {
    if (sr === this.sampleRate) return
    const wasRunning = this.state === 'running'
    if (wasRunning) this.pause()
    this.history = new SignalHistory(sr, BUFFER_SECONDS)
    this.sampleRate = sr
    this.sampleIndex = 0
    this.elapsedBeforeStart = 0
    this.resetRms()
    this.refreshOverlay()
    this.emitTransport()
    this.emitFrame()
  }

  getSampleRate(): number {
    return this.sampleRate
  }

  // ── transport ────────────────────────────────────────────────────────────

  getState(): TransportState {
    return this.state
  }

  start(): void {
    if (this.state === 'running') return
    this.state = 'running'
    this.startedAt = this.now() - this.elapsedBeforeStart * 1000
    this.lastTickAt = this.now()
    this.fps = 0
    if (this.timer === null) {
      this.timer = setInterval(() => this.tick(), TICK_MS)
    }
    this.emitTransport()
  }

  pause(): void {
    if (this.state !== 'running') return
    this.elapsedBeforeStart = this.elapsedSeconds()
    this.state = 'paused'
    this.stopTimer()
    this.emitTransport()
  }

  stop(): void {
    if (this.state === 'idle') return
    this.elapsedBeforeStart = this.elapsedSeconds()
    this.state = 'idle'
    this.stopTimer()
    this.emitTransport()
  }

  /**
   * Discard all history and return the stream clock to zero.
   * With the same parameters the next run reproduces the same samples.
   */
  reset(): void {
    this.stopTimer()
    this.state = 'idle'
    this.sampleIndex = 0
    this.startedAt = 0
    this.elapsedBeforeStart = 0
    this.fps = 0
    this.history.clear()
    this.resetRms()
    this.refreshOverlay()
    this.emitTransport()
    this.emitFrame()
  }

  dispose(): void {
    this.stopTimer()
    this.transportListeners.clear()
    this.frameListeners.clear()
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private now(): number {
    return performance.now()
  }

  private elapsedSeconds(): number {
    if (this.state === 'running') return (this.now() - this.startedAt) / 1000
    return this.elapsedBeforeStart
  }

  // ── clock ────────────────────────────────────────────────────────────────

  private tick(): void {
    if (this.state !== 'running') return
    const now = this.now()
    const dtMs = now - this.lastTickAt
    this.lastTickAt = now
    const instantFps = 1000 / Math.max(1, dtMs)
    this.fps = this.fps === 0 ? instantFps : this.fps * 0.9 + instantFps * 0.1

    const targetSample = Math.floor(this.elapsedSeconds() * this.sampleRate)
    let toEmit = targetSample - this.sampleIndex
    // Guard against a suspended window dumping minutes of data at once.
    if (toEmit > this.sampleRate * 2) {
      this.sampleIndex = targetSample - this.sampleRate
      toEmit = this.sampleRate
    }
    if (toEmit > 0) this.emitSamples(toEmit)

    for (const channel of CHANNELS) this.overlayRms[channel.id] = this.channelRms[channel.id]
    this.overlay = {
      weights: this.computeOverlayWeights(),
      channelRms: { ...this.overlayRms },
      at: Date.now(),
    }
    this.emitFrame()
    this.emitTransport()
  }

  private emitSamples(count: number): void {
    const history = this.history
    // Cache channel rings and noise generators once per batch.
    const rings = CHANNELS.map((c) => history.channels[c.id])
    const noises = CHANNELS.map((c) => this.noiseFor(c.id))
    const rms = this.channelRms
    for (let i = 0; i < count; i++) {
      const n = this.sampleIndex + i
      for (let c = 0; c < CHANNELS.length; c++) {
        const value = sampleAt(this.params, c, n, this.sampleRate, noises[c])
        rings[c].push(value)
        const id = CHANNELS[c].id
        rms[id] = rms[id] * 0.9995 + Math.abs(value) * 0.0005
      }
    }
    this.sampleIndex += count
  }

  private noiseFor(channelId: ChannelId): ChannelNoise {
    const cached = this.noiseCache.get(channelId)
    if (cached && cached.seed === this.params.seed) return cached.noise
    const noise = createChannelNoise(this.params.seed, channelId)
    this.noiseCache.set(channelId, { seed: this.params.seed, noise })
    return noise
  }

  private resetRms(): void {
    for (const channel of CHANNELS) {
      this.channelRms[channel.id] = 0
      this.overlayRms[channel.id] = 0
    }
  }

  private refreshOverlay(): void {
    this.overlay = {
      weights: this.computeOverlayWeights(),
      channelRms: { ...this.overlayRms },
      at: Date.now(),
    }
  }

  /**
   * Illustrative spatial weighting per band.
   *
   * Each enabled channel's own rhythm envelope for every band is scaled by its
   * regional band weight, then averaged. The result is a sensor-space pattern,
   * not a cortical source estimate, and drives only the 3D overlay tint.
   */
  private computeOverlayWeights(): Record<BandId, number> {
    const weights = emptyBandPower()
    const n = this.sampleIndex
    let enabledCount = 0
    for (const channel of CHANNELS) {
      if (this.disabled.has(channel.id)) continue
      enabledCount++
      const env = bandEnvelopeAt(this.params, channel.index, n, this.sampleRate)
      for (const id of BAND_IDS) weights[id] += env[id]
    }
    if (enabledCount > 0) {
      for (const id of BAND_IDS) weights[id] /= enabledCount
    }
    return weights
  }

  // ── read API ─────────────────────────────────────────────────────────────

  getOverlay(): OverlayFrame {
    return this.overlay
  }

  getSnapshot(): TransportSnapshot {
    // Cached: useSyncExternalStore requires a referentially stable snapshot
    // between notifications, otherwise React throws an infinite-loop error.
    return this.snapshot
  }

  /** Rebuild the cached snapshot; called only when transport state changes. */
  private refreshSnapshot(): void {
    this.snapshot = {
      state: this.state,
      sampleIndex: this.sampleIndex,
      elapsed: this.elapsedSeconds(),
      sampleRate: this.sampleRate,
      fps: this.state === 'running' ? this.fps : 0,
      dropped: 0,
    }
  }

  /**
   * Normalised emphasis (0…1) for the currently selected band, blended with a
   * slow breathing baseline so the overlay never collapses to zero.
   */
  getBandEmphasis(): number {
    const weight = this.overlay.weights[this.selectedBand] ?? 0
    const centre = BAND_BY_ID[this.selectedBand].center
    const t = this.now() / 1000
    const breath = 0.5 + 0.5 * Math.sin(2 * Math.PI * Math.min(centre, 3) * 0.12 * t)
    return Math.max(0.06, Math.min(1, weight * 0.85 + breath * 0.15))
  }

  /** Per-structure emphasis (0…1) for the current band, keyed by structure id. */
  getStructureEmphasis(): Record<string, number> {
    const weight = this.overlay.weights[this.selectedBand] ?? 0
    const emphasis: Record<string, number> = {}
    for (const channel of CHANNELS) {
      if (this.disabled.has(channel.id)) continue
      const regional = REGION_BAND_WEIGHTS[channel.position][this.selectedBand]
      const value = weight * Math.sqrt(regional)
      for (const structure of channel.overlayStructures) {
        emphasis[structure] = Math.max(emphasis[structure] ?? 0, value)
      }
    }
    return emphasis
  }

  /** Root-mean-square amplitude of a channel's retained history, in uV. */
  channelRmsOf(channelId: ChannelId, seconds = 2): number {
    const ring = this.history.channels[channelId]
    const n = Math.min(ring.length, Math.round(this.sampleRate * seconds))
    if (n === 0) return 0
    let sum = 0
    let peak = 0
    for (let i = 0; i < n; i++) {
      const value = ring.get(ring.length - n + i)
      sum += value * value
      peak = Math.max(peak, Math.abs(value))
    }
    void peak
    return Math.sqrt(sum / n)
  }
}

/** Average RMS across enabled channels, in uV. */
export function meanRms(
  rms: Record<ChannelId, number>,
  enabled: (id: ChannelId) => boolean,
): number {
  let sum = 0
  let count = 0
  for (const channel of CHANNELS) {
    if (!enabled(channel.id)) continue
    sum += rms[channel.id] ?? 0
    count++
  }
  return count > 0 ? sum / count : 0
}
