/**
 * Unified event protocol for NeuroBridge.
 *
 * Two channels with different delivery guarantees:
 *
 *  1. **Control channel** — `NBEvent<T>` over a normal pub/sub bus. Carries UI
 *     state, import progress, processing status, classification results. Low
 *     rate, ordered, small payloads, safe to renderer-throttle.
 *
 *  2. **Data channel** — high-rate EEG frames (`EegFrame`). Deliberately *not*
 *     an `NBEvent`: it never goes through the control bus, is never dispatched
 *     into React, and is read imperatively by consumers. This keeps 250–16000
 *     samples/second off the UI event loop.
 *
 * Every control event is versioned so a stored/replayed stream can be validated.
 */

import type { EegSourceKind } from '@/core/eeg/types'

export const NB_EVENT_VERSION = 1 as const

export type NBEventSource =
  | 'eeg-source'
  | 'signal-processing'
  | 'classifier'
  | 'calibration'
  | 'braintwin'
  | 'experiment'
  | 'ui'

export type NBEventType =
  // Data source lifecycle
  | 'source.attached'
  | 'source.detached'
  | 'source.loading'
  | 'source.loaded'
  | 'source.error'
  | 'replay.started'
  | 'replay.paused'
  | 'replay.seeked'
  | 'replay.ended'
  // Signal processing
  | 'processing.started'
  | 'processing.progress'
  | 'processing.completed'
  | 'processing.failed'
  // Classification
  | 'classification.started'
  | 'classification.result'
  | 'classification.failed'
  | 'model.trained'
  | 'model.loaded'
  // Calibration
  | 'calibration.started'
  | 'calibration.progress'
  | 'calibration.completed'
  // Experiment
  | 'experiment.started'
  | 'experiment.progress'
  | 'experiment.completed'

export interface NBEvent<T = unknown> {
  /** Unique event id. */
  id: string
  /** Discriminated event type. */
  type: NBEventType
  /** Protocol version of the payload shape. */
  version: typeof NB_EVENT_VERSION
  /** Milliseconds since the Unix epoch (wall clock). */
  timestamp: number
  /** Producer of the event. */
  source: NBEventSource
  /**
   * Correlates a causal chain, e.g. every event belonging to one import.
   * Empty string when the event is not part of a chain.
   */
  correlationId: string
  payload: T
}

export type NBEventHandler = (event: NBEvent) => void

let counter = 0

/** Monotonic id generator, collision-safe within a session. */
export function nextEventId(prefix = 'evt'): string {
  counter += 1
  return `${prefix}_${Date.now().toString(36)}_${counter.toString(36)}`
}

/**
 * Control-channel event bus.
 *
 * Ordering is FIFO. Handlers are isolated: one throwing handler cannot prevent
 * the others from receiving the event (a UI panel must never be able to break
 * the data pipeline).
 */
export class ControlBus {
  private handlers = new Map<NBEventType | '*', Set<NBEventHandler>>()
  private history: NBEvent[] = []
  private readonly historyLimit: number

  constructor(historyLimit = 500) {
    this.historyLimit = historyLimit
  }

  on(type: NBEventType | '*', handler: NBEventHandler): () => void {
    let set = this.handlers.get(type)
    if (!set) {
      set = new Set()
      this.handlers.set(type, set)
    }
    set.add(handler)
    return () => {
      set?.delete(handler)
    }
  }

  emit<T>(
    type: NBEventType,
    source: NBEventSource,
    payload: T,
    correlationId = '',
  ): NBEvent<T> {
    const event: NBEvent<T> = {
      id: nextEventId(),
      type,
      version: NB_EVENT_VERSION,
      timestamp: Date.now(),
      source,
      correlationId,
      payload,
    }
    this.history.push(event)
    if (this.history.length > this.historyLimit) this.history.shift()

    const targets = [this.handlers.get(type), this.handlers.get('*')]
    for (const set of targets) {
      if (!set) continue
      for (const handler of set) {
        try {
          handler(event)
        } catch (error) {
          console.error(`[NBEvent] handler failed for ${type}`, error)
        }
      }
    }
    return event
  }

  /** Recent events, newest last. Useful for debug panels and tests. */
  recent(limit = 50): NBEvent[] {
    return this.history.slice(-limit)
  }

  clear(): void {
    this.history = []
  }
}

/** Shared application control bus. */
export const controlBus = new ControlBus()

/**
 * One high-rate block of EEG samples travelling to renderers and analysers.
 * This is the data-channel counterpart to `NBEvent` and is intentionally a
 * plain, allocation-reusing object rather than a dispatched event.
 */
export interface EegFrame {
  /** Recording id this frame belongs to. */
  recordingId: string
  /** Source provenance kind, so consumers can label live vs replay vs synthetic. */
  sourceKind: EegSourceKind
  /** First sample index of this frame within the recording. */
  startSample: number
  /** Number of samples in this frame. */
  sampleCount: number
  /** Recording sample rate, Hz. */
  sampleRate: number
  /** Channel names, parallel to `data`. */
  channelNames: string[]
  /** Channel-major samples in microvolts. Valid for `sampleCount` samples. */
  data: Float32Array[]
  /** Milliseconds since epoch corresponding to `startSample`. */
  startTime: number
}

export type FrameHandler = (frame: EegFrame) => void

/**
 * Data channel: a single-slot, lock-free "latest frame" plus optional tap.
 *
 * Consumers that need every frame subscribe; consumers that only need the
 * newest state (the 3D overlay, meters) call `latest()`. This avoids queuing
 * under load — a slow renderer drops frames instead of growing a backlog, which
 * is the correct behaviour for real-time visualisation.
 */
export class FrameChannel {
  private tap = new Set<FrameHandler>()
  private newest: EegFrame | null = null
  private delivered = 0
  private dropped = 0

  subscribe(handler: FrameHandler): () => void {
    this.tap.add(handler)
    return () => this.tap.delete(handler)
  }

  publish(frame: EegFrame): void {
    this.delivered += 1
    if (this.tap.size === 0) {
      this.newest = frame
      return
    }
    try {
      for (const handler of this.tap) handler(frame)
      this.newest = frame
    } catch (error) {
      this.dropped += 1
      console.error('[EegFrame] consumer failed', error)
    }
  }

  latest(): EegFrame | null {
    return this.newest
  }

  stats(): { delivered: number; dropped: number; subscribers: number } {
    return { delivered: this.delivered, dropped: this.dropped, subscribers: this.tap.size }
  }

  reset(): void {
    this.newest = null
    this.delivered = 0
    this.dropped = 0
  }
}

/** Shared data channel for EEG frames. */
export const frameChannel = new FrameChannel()
