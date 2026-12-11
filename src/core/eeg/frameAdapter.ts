/**
 * Adapters between recorded-EEG frames and the shared visualisation contract.
 *
 * The 3D overlay consumes `LiveOverlay` (band emphasis 0…1 plus per-channel
 * RMS). Recorded replay produces per-channel band power in µV². This module is
 * the single place that converts between them, so the mapping is auditable and
 * testable rather than buried inside a component.
 *
 * IMPORTANT — what the resulting overlay means
 * -------------------------------------------
 * The overlay is a *sensor-space* illustration: each electrode's measured band
 * power is projected onto the anatomical structures nearest that electrode. It
 * is NOT cortical source localisation, and a lit region does not mean "this
 * brain area is active". The UI states this next to the visualisation.
 */

import type { BandId } from '@/core/sim/bands'
import { BAND_IDS, emptyBandPower } from '@/core/sim/bands'
import type { ChannelId } from '@/core/sim/channels'
import type { EegFrame } from '@/core/events/protocol'
import type { EegReplayFrame } from './bridge'
import type { LiveOverlay } from '@/components/brain/liveOverlay'

/**
 * Map overlay channel names (10-20 style) onto the montage ids the 3D scene
 * knows about.
 *
 * The BrainTwin electrode layer exposes eight markers (Fp1 Fp2 F3 F4 C3 C4 P3
 * O1). Recorded motor-imagery data uses a denser montage, so each source
 * channel is projected onto the nearest available marker of the SAME hemisphere.
 * Mapping is explicit rather than nearest-neighbour-approximated, so what the
 * UI shows can be audited. Midline electrodes (Cz, CPz, FCz) have no lateralised
 * marker and contribute only to the averaged band emphasis.
 */
export const MONTAGE_FOR_OVERLAY: Record<string, ChannelId | null> = {
  C3: 'C3',
  C4: 'C4',
  CZ: null,
  CP3: 'P3',
  CP4: 'C4', // no right parietal marker exists; nearest right-hemisphere one
  CPZ: null,
  FC3: 'F3',
  FC4: 'F4',
  FCZ: null,
  C1: 'C3',
  C2: 'C4',
  F3: 'F3',
  F4: 'F4',
  P3: 'P3',
  P4: 'C4', // see CP4
}

/** Which anatomical structures an electrode's activity is illustrated on. */
const STRUCTURE_FOR_CHANNEL: Record<ChannelId, readonly string[]> = {
  Fp1: ['left-frontal'],
  Fp2: ['right-frontal'],
  F3: ['left-frontal'],
  F4: ['right-frontal'],
  C3: ['left-parietal'],
  C4: ['right-parietal'],
  P3: ['left-parietal'],
  O1: ['left-occipital'],
}

/**
 * Convert relative band power shares into the overlay's emphasis scale.
 *
 * Shares are normalised across the five bands (they sum to ~1), so a dominant
 * band lands near 0.4–0.7. The scale factor maps that into a visually readable
 * 0…1 ramp without saturating every band — the same compression used by the
 * synthetic engine, keeping the two sources visually comparable.
 */
export function emphasise(share: number): number {
  return Math.min(1, Math.max(0, share * 2.6))
}

/**
 * Build the overlay payload from one replay frame for a chosen band.
 *
 * `bandWeights` is per-band averaged relative power. Per-structure emphasis is
 * derived from the channels that map onto each structure, using the selected
 * band's share at those channels.
 */
export function replayToOverlay(frame: EegReplayFrame, selectedBand: BandId): LiveOverlay {
  const bands = emptyBandPower()
  for (const id of BAND_IDS) {
    bands[id] = emphasise(frame.bandMean[id] ?? 0)
  }

  const structures: Record<string, number> = {}
  const channelRms: Record<string, number> = {}
  for (const channel of frame.channels) {
    const montageId = MONTAGE_FOR_OVERLAY[channel.name.toUpperCase()]
    // RMS proxy for marker size: sqrt of total power is the natural analogue.
    channelRms[channel.name] = Math.sqrt(Math.max(0, channel.totalUv2))
    if (!montageId) continue
    const share = channel.relative[selectedBand] ?? 0
    const value = emphasise(share)
    for (const structure of STRUCTURE_FOR_CHANNEL[montageId]) {
      structures[structure] = Math.max(structures[structure] ?? 0, value)
    }
  }

  return {
    bands,
    selected: emphasise(frame.bandMean[selectedBand] ?? 0),
    structures,
    channelRms: channelRms as LiveOverlay['channelRms'],
    color: '#22d3ee',
    selectedBand,
    frame: frame.index,
  }
}

/**
 * Project a replay frame into the shared `EegFrame` shape used by the data channel.
 * The sample payload is the per-channel band power, which is what downstream
 * charting needs; raw samples stay in the sidecar.
 */
export function bandPowerToFrame(frame: EegReplayFrame): EegFrame {
  return {
    recordingId: frame.recordingId,
    sourceKind: 'replay',
    startSample: frame.sampleIndex,
    sampleCount: 1,
    sampleRate: frame.sampleRate,
    channelNames: frame.channels.map((c) => c.name),
    data: frame.channels.map((c) => {
      const out = new Float32Array(BAND_IDS.length)
      BAND_IDS.forEach((id, i) => {
        out[i] = c.bandUv2[id] ?? 0
      })
      return out
    }),
    startTime: Date.parse(frame.provenance.recordedAt ?? '1970-01-01T00:00:00Z') + frame.timeSeconds * 1000,
  }
}

/** Human-readable provenance sentence for the UI. */
export function describeReplaySource(frame: EegReplayFrame | null, metadataChannelCount = 0): string {
  if (!frame) return 'No recording loaded'
  const p = frame.provenance
  const channels = metadataChannelCount > 0 ? `${metadataChannelCount} source channels` : ''
  return `${p.label}${channels ? ` · ${channels}` : ''}`
}
