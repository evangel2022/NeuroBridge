/**
 * Replay controller for real (recorded) EEG.
 *
 * Responsibilities:
 *  - own playback transport (play / pause / stop / seek / rate / window);
 *  - prefetch frames in batches off the UI thread so a 20 fps visual loop never
 *    waits on Python;
 *  - publish frames through the existing `frameChannel` so the 3D overlay and
 *    canvases consume them exactly like the synthetic source;
 *  - emit `NBEvent` control events for status, errors and classification.
 *
 * This deliberately does NOT reuse the synthetic `EegEngine`: real replay is a
 * different data source with its own clock and failure modes. Both publish the
 * same `EegFrame` shape, so consumers stay source-agnostic.
 */

import { bandPowerToFrame } from './frameAdapter'
import { eegBridge, EegBridgeUnavailableError, isDesktopApp } from './bridge'
import type { EegCatalog, EegReplayFrame, EegReplayMetadata } from './bridge'
import { controlBus } from '@/core/events/protocol'

export type ReplayState = 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'ended' | 'error'

export interface ReplayStatus {
  state: ReplayState
  recordingId: string | null
  subject: string | null
  run: string | null
  metadata: EegReplayMetadata | null
  /** Current frame index. */
  index: number
  /** Total frames available. */
  frameCount: number
  /** Playback position in recording seconds. */
  positionSeconds: number
  durationSeconds: number
  /** Playback speed multiplier. */
  rate: number
  /** Shown in the UI so the owner knows the source is real data. */
  sourceKind: string
  error: string | null
  /** Last measured one-way latency for a frame fetch, ms. */
  lastLatencyMs: number
  /** Rolling average latency, ms. */
  meanLatencyMs: number
  droppedFrames: number
  /** Frames fetched and cached. */
  buffered: number
}

type Listener = () => void

const PREFETCH_BATCH = 60
const PREFETCH_THRESHOLD = 15

export class ReplayController {
  private status: ReplayStatus = {
    state: 'idle',
    recordingId: null,
    subject: null,
    run: null,
    metadata: null,
    index: 0,
    frameCount: 0,
    positionSeconds: 0,
    durationSeconds: 0,
    rate: 1,
    sourceKind: 'recorded',
    error: null,
    lastLatencyMs: 0,
    meanLatencyMs: 0,
    droppedFrames: 0,
    buffered: 0,
  }

  private listeners = new Set<Listener>()
  private frameListeners = new Set<(frame: EegReplayFrame) => void>()
  private buffer = new Map<number, EegReplayFrame>()
  private prefetching = false
  private timer: ReturnType<typeof setInterval> | null = null
  private lastTickAt = 0
  private accumulator = 0
  private catalog: EegCatalog | null = null
  private latencySamples: number[] = []
  /** Exact frame currently published (for the UI). */
  private current: EegReplayFrame | null = null

  // ── subscription ────────────────────────────────────────────────────────

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getStatus = (): ReplayStatus => this.status

  getCurrentFrame = (): EegReplayFrame | null => this.current

  /** Subscribe to decoded frames (called at the replay frame rate). */
  onFrame(handler: (frame: EegReplayFrame) => void): () => void {
    this.frameListeners.add(handler)
    return () => this.frameListeners.delete(handler)
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }

  private patch(next: Partial<ReplayStatus>): void {
    this.status = { ...this.status, ...next }
    this.emit()
  }

  // ── catalog / open ──────────────────────────────────────────────────────

  async loadCatalog(): Promise<EegCatalog | null> {
    if (!isDesktopApp()) {
      this.patch({ state: 'error', error: new EegBridgeUnavailableError().message })
      return null
    }
    try {
      const catalog = await eegBridge.listRecordings()
      this.catalog = catalog
      return catalog
    } catch (error) {
      this.fail(error)
      return null
    }
  }

  getCatalog(): EegCatalog | null {
    return this.catalog
  }

  async open(subject: string, run: string, model?: string, rejectBelow?: number): Promise<boolean> {
    this.stop()
    const correlationId = `${subject}-${run}`
    this.patch({ state: 'loading', error: null, subject, run })
    controlBus.emit('source.loading', 'eeg-source', { subject, run }, correlationId)
    const started = performance.now()
    try {
      const { metadata } = await eegBridge.open(subject, run, model, rejectBelow)
      this.buffer.clear()
      this.current = null
      this.patch({
        state: 'ready',
        metadata,
        recordingId: metadata.recordingId,
        frameCount: metadata.frameCount,
        durationSeconds: metadata.durationSeconds,
        positionSeconds: 0,
        index: 0,
        sourceKind: metadata.provenance.kind,
        buffered: 0,
      })
      controlBus.emit(
        'source.loaded',
        'eeg-source',
        {
          recordingId: metadata.recordingId,
          durationSeconds: metadata.durationSeconds,
          loadMs: Math.round(performance.now() - started),
          model: metadata.model,
        },
        correlationId,
      )
      // Publish frame 0 immediately so the UI is never blank after open.
      await this.publishIndex(0)
      void this.prefetch()
      return true
    } catch (error) {
      this.fail(error)
      controlBus.emit('source.error', 'eeg-source', { message: String(error) }, correlationId)
      return false
    }
  }

  private fail(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    this.patch({ state: 'error', error: message })
  }

  // ── transport ───────────────────────────────────────────────────────────

  play(): void {
    if (this.status.state === 'ended') this.seek(0)
    if (this.status.state !== 'ready' && this.status.state !== 'paused' && this.status.state !== 'ended') {
      return
    }
    this.patch({ state: 'playing' })
    this.lastTickAt = performance.now()
    this.accumulator = 0
    if (this.timer === null) this.timer = setInterval(() => this.tick(), 16)
    controlBus.emit('replay.started', 'eeg-source', { index: this.status.index })
  }

  pause(): void {
    if (this.status.state !== 'playing') return
    this.patch({ state: 'paused' })
    this.stopTimer()
    controlBus.emit('replay.paused', 'eeg-source', { index: this.status.index })
  }

  stop(): void {
    this.stopTimer()
    if (this.status.state === 'idle') return
    this.seek(0)
    this.patch({ state: this.status.metadata ? 'ready' : 'idle' })
    this.publishIndex(0)?.catch?.(() => undefined)
  }

  seek(index: number): void {
    const clamped = Math.max(0, Math.min(Math.round(index), Math.max(0, this.status.frameCount - 1)))
    const metadata = this.status.metadata
    const positionSeconds = metadata ? clamped / metadata.frameRate : 0
    this.patch({ index: clamped, positionSeconds, state: this.status.state === 'ended' ? 'paused' : this.status.state })
    void this.publishIndex(clamped)
    void this.prefetch()
    controlBus.emit('replay.seeked', 'eeg-source', { index: clamped })
  }

  setRate(rate: number): void {
    this.patch({ rate: Math.max(0.25, Math.min(4, rate)) })
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private tick(): void {
    if (this.status.state !== 'playing') return
    const metadata = this.status.metadata
    if (!metadata) return
    const now = performance.now()
    const dt = (now - this.lastTickAt) / 1000
    this.lastTickAt = now
    // Advance in recording seconds, independent of the render frame rate.
    this.accumulator += dt * this.status.rate * metadata.frameRate
    const advance = Math.floor(this.accumulator)
    if (advance <= 0) return
    this.accumulator -= advance

    const next = this.status.index + advance
    if (next >= metadata.frameCount - 1) {
      this.stopTimer()
      this.patch({ state: 'ended', index: metadata.frameCount - 1 })
      void this.publishIndex(metadata.frameCount - 1)
      controlBus.emit('replay.ended', 'eeg-source', { index: metadata.frameCount - 1 })
      return
    }

    // Advance the position FIRST, unconditionally. Previously the index only
    // moved in the "frame already buffered" branch, so an unbuffered tick
    // requested a frame but never progressed the clock — the playback reported
    // "Playing" while sitting at 0 s forever (observed during the E1 30-minute
    // run). The buffer is a latency optimisation, never the clock.
    this.patch({ index: next, positionSeconds: next / metadata.frameRate })

    const frame = this.buffer.get(next)
    if (frame) {
      this.buffer.delete(next)
      this.publish(frame)
      this.patch({ buffered: this.buffer.size })
    } else {
      // Not buffered yet: request it directly rather than stall.
      this.patch({ droppedFrames: this.status.droppedFrames + 1 })
      void this.publishIndex(next)
    }
    void this.prefetch()
  }

  // ── frame fetching ──────────────────────────────────────────────────────

  private async publishIndex(index: number): Promise<void> {
    const cached = this.buffer.get(index)
    if (cached) {
      this.publish(cached)
      return
    }
    if (!this.status.recordingId) return
    try {
      const { frame, latencyMs } = await eegBridge.frame(index)
      this.recordLatency(latencyMs)
      this.publish(frame)
    } catch (error) {
      this.fail(error)
    }
  }

  private recordLatency(latencyMs: number): void {
    this.latencySamples.push(latencyMs)
    if (this.latencySamples.length > 120) this.latencySamples.shift()
    const mean = this.latencySamples.reduce((a, b) => a + b, 0) / this.latencySamples.length
    this.patch({ lastLatencyMs: latencyMs, meanLatencyMs: Math.round(mean * 100) / 100 })
  }

  private publish(frame: EegReplayFrame): void {
    this.current = frame
    for (const handler of this.frameListeners) handler(frame)
  }

  /** Keep a small look-ahead buffer filled without blocking the UI. */
  private async prefetch(): Promise<void> {
    if (this.prefetching || !this.status.recordingId) return
    if (this.buffer.size >= PREFETCH_THRESHOLD) return
    this.prefetching = true
    try {
      // Start after the HIGHEST buffered frame, not after the playhead.
      //
      // Using `status.index + 1` refetched the same batch every time once the
      // playhead outran the buffer, so the buffer never covered the frame the
      // clock was actually asking for and playback froze. Filling forward from
      // the buffer's leading edge guarantees continuous coverage.
      const highest = this.buffer.size > 0 ? Math.max(...this.buffer.keys()) : this.status.index
      const start = Math.max(this.status.index + 1, highest + 1)
      const remaining = this.status.frameCount - start
      const count = Math.min(PREFETCH_BATCH, Math.max(0, remaining))
      if (count <= 0) return
      const { frames } = await eegBridge.frames(start, count)
      for (const frame of frames) this.buffer.set(frame.index, frame)
      this.patch({ buffered: this.buffer.size })
    } catch {
      // Prefetch failures are non-fatal: the next tick requests individually.
    } finally {
      this.prefetching = false
    }
  }

  /** Read-only transport internals, for tests and diagnostics. */
  debugSnapshot() {
    return {
      state: this.status.state,
      index: this.status.index,
      frameCount: this.status.frameCount,
      rate: this.status.rate,
      accumulator: this.accumulator,
      timerActive: this.timer !== null,
      buffered: this.buffer.size,
      prefetching: this.prefetching,
      dropped: this.status.droppedFrames,
      recordingId: this.status.recordingId,
    }
  }

  /** Build an `EegFrame` for the shared data channel (3D overlay consumers). */
  currentAsEegFrame() {
    return this.current ? bandPowerToFrame(this.current) : null
  }
}

/** Single shared controller for the application. */
export const replayController = new ReplayController()

// Expose a read-only diagnostic handle in development builds so integration
// tests can inspect transport internals (timer liveness, accumulator, buffer)
// without guessing from the DOM. This was added after a real bug where the UI
// reported "Playing" while the position never advanced.
if (typeof window !== 'undefined' && import.meta.env.DEV) {
  ;(window as unknown as { __nbReplay: unknown }).__nbReplay = {
    snapshot: () => replayController.debugSnapshot(),
  }
}
