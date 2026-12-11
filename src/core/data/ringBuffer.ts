/**
 * Pre-allocated circular buffers for live EEG history.
 *
 * These are the persistent rendering buffers required by the UI spec: sample
 * storage is allocated once per channel and never reallocated while streaming.
 * Canvases read directly from these buffers, so React never sees per-sample
 * updates and the GC never sees per-frame arrays.
 */

import { CHANNELS, type ChannelId } from '../sim/channels'

export class ChannelRing {
  readonly capacity: number
  readonly data: Float32Array
  /** Absolute index of the next sample to be written. */
  head = 0
  /** Number of valid samples currently stored (≤ capacity). */
  length = 0

  constructor(capacity: number) {
    this.capacity = capacity
    this.data = new Float32Array(capacity)
  }

  push(value: number): void {
    this.data[this.head] = value
    this.head = (this.head + 1) % this.capacity
    if (this.length < this.capacity) this.length++
  }

  clear(): void {
    this.head = 0
    this.length = 0
    this.data.fill(0)
  }

  /** Map a logical index (0 = oldest retained sample) to the physical index. */
  private physical(logical: number): number {
    const start = (this.head - this.length + this.capacity) % this.capacity
    return (start + logical) % this.capacity
  }

  get(logical: number): number {
    return this.data[this.physical(logical)]
  }

  /**
   * Copy the last `count` samples into `out` (oldest → newest).
   * Returns the number of samples actually copied (fewer if not yet filled).
   * Writes in place — no allocation.
   */
  copyInto(out: Float32Array, count: number): number {
    const n = Math.min(count, this.length, out.length)
    const from = this.length - n
    for (let i = 0; i < n; i++) out[i] = this.data[this.physical(from + i)]
    return n
  }

  /** Copy a contiguous absolute-index slice into `out`, zero-filling gaps. */
  copyWindow(startAbs: number, count: number, out: Float32Array): void {
    for (let i = 0; i < count; i++) {
      const abs = startAbs + i
      const back = this.head - abs // 1 = newest
      out[i] = back >= 1 && back <= this.length ? this.data[(abs + this.capacity * 2) % this.capacity] : 0
    }
  }
}

/**
 * A fixed-capacity history for every montage channel.
 * Capacity covers 60 s at 250 Hz, far above any UI time window.
 */
export class SignalHistory {
  readonly sr: number
  readonly channels: Record<ChannelId, ChannelRing>
  readonly capacity: number

  constructor(sr: number, seconds = 60) {
    this.sr = sr
    this.capacity = Math.ceil(sr * seconds)
    this.channels = Object.fromEntries(
      CHANNELS.map((c) => [c.id, new ChannelRing(this.capacity)]),
    ) as Record<ChannelId, ChannelRing>
  }

  clear(): void {
    for (const channel of CHANNELS) this.channels[channel.id].clear()
  }

  /** Number of samples currently retained (identical across channels). */
  get length(): number {
    return this.channels.Fp1.length
  }

  /** Absolute index of the oldest retained sample. */
  get oldestAbs(): number {
    return this.channels.Fp1.head - this.channels.Fp1.length
  }
}

/**
 * Reusable analysis window per channel, so `Spectrum` computation allocates
 * once rather than per refresh.
 */
export class AnalysisWindows {
  readonly size: number
  readonly buffers: Record<ChannelId, Float32Array>

  constructor(size: number) {
    this.size = size
    this.buffers = Object.fromEntries(
      CHANNELS.map((c) => [c.id, new Float32Array(size)]),
    ) as Record<ChannelId, Float32Array>
  }

  /** Fill every channel's window with its most recent `size` samples. */
  fill(history: SignalHistory): number {
    let copied = 0
    for (const channel of CHANNELS) {
      copied = history.channels[channel.id].copyInto(this.buffers[channel.id], this.size)
    }
    return copied
  }

  /**
   * Fill using the largest power-of-two window that the retained history can
   * actually satisfy (512 … size). Returns the number of samples analysed.
   */
  fillAdaptive(history: SignalHistory): number {
    const available = history.length
    let size = 512
    while (size * 2 <= this.size && available >= size * 2) size *= 2
    for (const channel of CHANNELS) {
      history.channels[channel.id].copyInto(this.buffers[channel.id], size)
      // Zero the remainder so a stale tail can never leak into the FFT.
      this.buffers[channel.id].fill(0, size)
    }
    this.analysedSize = Math.min(size, this.size)
    return this.analysedSize
  }

  /** Size used by the most recent fillAdaptive call. */
  analysedSize = 0
}
