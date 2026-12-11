/**
 * Shared types for the simulation engine ↔ UI contract.
 */

import type { BandId } from '../sim/bands'
import type { ChannelId } from '../sim/channels'

export type TransportState = 'idle' | 'running' | 'paused'

export interface TransportSnapshot {
  state: TransportState
  /** Samples emitted since the last start/reset (absolute sample clock). */
  sampleIndex: number
  /** Wall-clock seconds of streamed data. */
  elapsed: number
  /** Effective sampling rate in Hz. */
  sampleRate: number
  /** Frames per second actually achieved (EMA), for the status readout. */
  fps: number
  /** Synthetic "dropouts" counter — always 0 for the in-process synthesiser. */
  dropped: number
}

/** Live band emphasis used to tint the illustrative brain overlay. */
export interface OverlayFrame {
  /** Weight for each band, 0…1 after normalisation. */
  weights: Record<BandId, number>
  /** RMS µV per channel, used for electrode marker sizing. */
  channelRms: Record<ChannelId, number>
  /** Wall-clock time this frame was produced. */
  at: number
}

export const BUFFER_SECONDS = 60
