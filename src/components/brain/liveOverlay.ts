/**
 * Imperative bridge between the simulation engine and the 3D scene.
 *
 * The engine emits ~25 frames per second. Passing those through React state
 * would re-render the whole scene graph at that rate. Instead the scene
 * subscribes here once and mutates materials/instances inside `useFrame`.
 */

import { BAND_BY_ID, BAND_IDS, emptyBandPower, type BandId } from '@/core/sim/bands'
import { CHANNELS, type ChannelId } from '@/core/sim/channels'
import { store } from '@/state/store'

export interface LiveOverlay {
  /** Normalised emphasis per band, 0…1. */
  bands: Record<BandId, number>
  /** Emphasis of the currently selected band, 0…1. */
  selected: number
  /** Per-structure emphasis keyed by structure id, 0…1. */
  structures: Record<string, number>
  /** Per-channel RMS in µV. */
  channelRms: Record<ChannelId, number>
  /** Selected band identity colour. */
  color: string
  selectedBand: BandId
  /** Monotonic frame counter; lets consumers cheaply detect freshness. */
  frame: number
}

const channelRms = Object.fromEntries(CHANNELS.map((c) => [c.id, 0])) as Record<ChannelId, number>

let current: LiveOverlay = {
  bands: emptyBandPower(),
  selected: 0,
  structures: {},
  channelRms: { ...channelRms },
  color: BAND_BY_ID.alpha.color,
  selectedBand: 'alpha',
  frame: 0,
}

type Listener = (overlay: LiveOverlay) => void
const listeners = new Set<Listener>()
let started = false
let engineUnsub: (() => void) | null = null
let replayUnsub: (() => void) | null = null

/**
 * Source arbitration.
 *
 * The overlay has two possible producers:
 *   1. the built-in synthetic engine (NB-UI-001), which emits frames at ~25 Hz;
 *   2. a recorded-EEG replay (NB-002-D), which emits decoded frames.
 *
 * Replay wins while a recording is loaded and playing; otherwise the synthetic
 * engine drives the overlay. Exactly one is subscribed at a time, so the frozen
 * NB-UI-001 behaviour is unchanged when no recording is loaded.
 */
let replayActive = false

function publish(next: LiveOverlay): void {
  current = next
  for (const listener of listeners) listener(next)
}

function refresh(): void {
  if (replayActive) return
  const engine = store.engine
  const emphasis = engine.getBandEmphasis()
  const overlay = engine.getOverlay()
  const selectedBand = engine.getSelectedBand()
  publish({
    bands: { ...overlay.weights },
    selected: emphasis,
    structures: engine.getStructureEmphasis(),
    channelRms: { ...overlay.channelRms },
    color: BAND_BY_ID[selectedBand].color,
    selectedBand,
    frame: current.frame + 1,
  })
}

/**
 * Switch the overlay to recorded-EEG data.
 *
 * `mapper` converts a replay frame into an overlay payload; it lives in
 * `core/eeg/frameAdapter` so the sensor-space → illustration mapping stays
 * testable and separate from the scene.
 */
export function attachReplaySource(
  subscribe: (handler: (frame: unknown) => void) => () => void,
  mapper: (frame: unknown) => LiveOverlay,
): void {
  replayUnsub?.()
  replayActive = true
  engineUnsub?.()
  engineUnsub = null
  replayUnsub = subscribe((frame) => publish(mapper(frame)))
}

/** Return the overlay to the synthetic engine. */
export function detachReplaySource(): void {
  replayUnsub?.()
  replayUnsub = null
  replayActive = false
  ensureStarted()
}

/** True when recorded-EEG replay is currently driving the overlay. */
export function isReplayActive(): boolean {
  return replayActive
}

function ensureStarted(): void {
  if (started) return
  started = true
  if (!replayActive) engineUnsub = store.engine.subscribeFrame(refresh)
}

export function getOverlay(): LiveOverlay {
  return current
}

/**
 * Start the shared engine subscription and return the current overlay.
 * The subscription stays alive until `stopOverlay` is called; this is the
 * intended entry point for imperative consumers (the 3D scene).
 */
export function startOverlay(): LiveOverlay {
  ensureStarted()
  return current
}

/** Release the shared engine subscription. */
export function stopOverlay(): void {
  if (!started) return
  started = false
  engineUnsub?.()
  engineUnsub = null
  replayUnsub?.()
  replayUnsub = null
}

/**
 * Subscribe to overlay frames. Returns an unsubscribe function; the underlying
 * engine subscription is shared and torn down with the last listener.
 */
export function subscribeOverlay(listener: Listener): () => void {
  ensureStarted()
  listeners.add(listener)
  listener(current)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && started) {
      started = false
      engineUnsub?.()
      engineUnsub = null
      replayUnsub?.()
      replayUnsub = null
      replayActive = false
    }
  }
}

/** Every band id in a stable order, for iteration. */
export const OVERLAY_BANDS = BAND_IDS
