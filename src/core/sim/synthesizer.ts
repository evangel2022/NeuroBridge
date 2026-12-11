/**
 * Deterministic multi-channel EEG synthesiser.
 *
 * Design contract for the Visual MVP:
 *
 *  - Every channel is a sum of five narrowband oscillations (one per band) plus
 *    seeded white/pink noise and a slow baseline wander.
 *  - The rhythm generators are *phase-continuous across sample indices*: the
 *    phase at sample n is n * f / fs, not accumulated from runtime time. Resetting
 *    or re-seeking the stream therefore reproduces identical data.
 *  - Band amplitudes are expressed against the configured band power, so raising
 *    the power of band B raises the in-band energy of the output in a directly
 *    predictable, monotonic way (verified in simulation.test.ts).
 *  - Noise is seeded per (seed, channel) stream, so enabling/disabling a channel
 *    never perturbs any other channel's samples.
 *
 * All values are microvolts (uV) of synthetic potential. Nothing here is a
 * measurement, and nothing models cortical topography.
 */

import { BANDS, BAND_IDS, type BandId } from './bands'
import { CHANNELS, REGION_BAND_WEIGHTS, type ChannelId } from './channels'
import { streamFor, gaussian } from './random'

export interface SimParams {
  /** Master frequency-band magnitudes, 0…100 (a UI scale, not uV). */
  bandPower: Record<BandId, number>
  /** White-noise amplitude, 0…20 (UI scale). */
  noise: number
  /** Overall signal gain, 0.25…2. */
  gain: number
  /** Reproducibility seed. */
  seed: number
}

export const DEFAULT_SIM_PARAMS: SimParams = {
  // Shaped like a normal eyes-closed spectrum: alpha dominant, delta/theta
  // present, beta and gamma at the tail.
  bandPower: { delta: 34, theta: 30, alpha: 78, beta: 38, gamma: 22 },
  noise: 3.2,
  gain: 1,
  seed: 20260101,
}

export const DEFAULT_SAMPLE_RATE = 250
export const DEFAULT_SEED = 20260101

/**
 * Local band weight, equal to the square root of the regional band weight.
 *
 * The synthesiser applies the regional weight to *power*; the analyser measures
 * power. Weighting amplitudes by sqrt(weight) therefore makes the observed band
 * share proportional to the configured band power — exactly what the
 * "predictable change" requirement needs.
 */
function localWeight(position: keyof typeof REGION_BAND_WEIGHTS, band: BandId): number {
  return Math.sqrt(REGION_BAND_WEIGHTS[position][band])
}

/** UI band scale (0–100) → rhythm amplitude in microvolts. */
function bandAmplitude(power: number): number {
  return (Math.max(0, Math.min(100, power)) / 100) * 34
}

/** Estimated in-band RMS of a single rhythm, in microvolts. */
export function rhythmRms(power: number): number {
  return bandAmplitude(power) / Math.SQRT2
}

/**
 * Deterministic centre frequency for `band` on channel `channelIndex`.
 *
 * The offset is additive, not multiplicative: a multiplicative detune would push
 * low-frequency bands (delta starts at 0.5 Hz) outside their own analysis window
 * on some channels, silently moving energy between bands.
 */
function rhythmFrequency(band: BandId, channelIndex: number): number {
  const def = BANDS.find((b) => b.id === band)!
  const detune = (((channelIndex * 37) % 11) / 11 - 0.5) * 0.18 // ±0.09 Hz
  return def.center + detune
}

/** Per-channel phase offset so channels are not in lockstep. */
function channelPhaseOffset(channelIndex: number, bandIndex: number): number {
  return ((channelIndex * 1.7 + bandIndex * 2.3) % 1) * Math.PI * 2
}

/** Per-channel noise generators, rebuilt only when the seed changes. */
export interface ChannelNoise {
  white: () => number
  pink: () => number
  wanderPhase: number
}

/**
 * One synthesised sample of channel `channelIndex` at absolute sample index `n`.
 * This is the single source of truth used by both the live stream and tests.
 */
export function sampleAt(
  params: SimParams,
  channelIndex: number,
  n: number,
  fs: number,
  noise: ChannelNoise,
): number {
  const channel = CHANNELS[channelIndex]
  const t = n / fs

  let signal = 0
  for (let b = 0; b < BANDS.length; b++) {
    const band = BANDS[b]
    const amplitude = bandAmplitude(params.bandPower[band.id])
    if (amplitude === 0) continue
    const f = rhythmFrequency(band.id, channelIndex)
    const phase = 2 * Math.PI * f * t + channelPhaseOffset(channelIndex, b)
    signal += amplitude * localWeight(channel.position, band.id) * Math.sin(phase)
  }

  // Noise floor: white + lightly smoothed (pink-ish) component.
  const white = noise.white() * params.noise
  const pink = noise.pink() * params.noise * 0.85

  // Slow baseline wander (~0.15 Hz). Kept deliberately small: it sits inside the
  // delta band's edge, so a large wander would flood the lowest band and swamp
  // the user-set band balance.
  const wander = Math.sin(2 * Math.PI * 0.15 * t + noise.wanderPhase) * 0.9

  return (signal + white + pink + wander) * params.gain
}

export function createChannelNoise(seed: number, channelId: ChannelId): ChannelNoise {
  const whiteGen = gaussian(streamFor(seed, `${channelId}:white`))
  const warmGen = streamFor(seed, `${channelId}:pink`)
  let pinkState = 0
  const wanderPhase = streamFor(seed, `${channelId}:wander`)() * Math.PI * 2
  return {
    white: whiteGen,
    // First-order smoothing of white noise approximates 1/f colour.
    pink: () => {
      pinkState = pinkState * 0.72 + (warmGen() * 2 - 1) * 0.62
      return pinkState
    },
    wanderPhase,
  }
}

/** Generator over a whole channel. Used by tests and offline analysis. */
export function* channelSampleGenerator(
  params: SimParams,
  channelId: ChannelId,
  fs: number = DEFAULT_SAMPLE_RATE,
): Generator<number, never, void> {
  const index = CHANNELS.find((c) => c.id === channelId)!.index
  const noise = createChannelNoise(params.seed, channelId)
  let n = 0
  for (;;) {
    yield sampleAt(params, index, n, fs, noise)
    n++
  }
}

/**
 * Generate `count` contiguous samples for a channel starting at `startIndex`.
 * Pure: identical arguments always produce identical output.
 */
export function generateSamples(
  params: SimParams,
  channelId: ChannelId,
  startIndex: number,
  count: number,
  fs: number = DEFAULT_SAMPLE_RATE,
): Float32Array {
  const index = CHANNELS.find((c) => c.id === channelId)!.index
  const noise = createChannelNoise(params.seed, channelId)
  const out = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    out[i] = sampleAt(params, index, startIndex + i, fs, noise)
  }
  return out
}

/**
 * Per-band instantaneous contributions for a channel at sample `n`, used to drive
 * the illustrative spatial overlay. Values are normalised against a full-scale
 * rhythm (0…1) and never negative.
 */
export function bandEnvelopeAt(
  params: SimParams,
  channelIndex: number,
  n: number,
  fs: number,
): Record<BandId, number> {
  const channel = CHANNELS[channelIndex]
  const t = n / fs
  const out = {} as Record<BandId, number>
  for (let b = 0; b < BANDS.length; b++) {
    const band = BANDS[b]
    const amplitude = bandAmplitude(params.bandPower[band.id]) * localWeight(channel.position, band.id)
    const f = rhythmFrequency(band.id, channelIndex)
    const phase = 2 * Math.PI * f * t + channelPhaseOffset(channelIndex, b)
    out[band.id] = Math.max(0, Math.sin(phase)) * Math.min(1, amplitude / 34)
  }
  return out
}

/**
 * Expected relative in-band power of a channel, per band.
 *
 * This is the analytic prediction used to assert the "predictable change"
 * requirement: the generated spectrum must follow this shape.
 */
export function expectedBandShare(params: SimParams, channelId: ChannelId): Record<BandId, number> {
  const channel = CHANNELS.find((c) => c.id === channelId)!
  const raw = {} as Record<BandId, number>
  let total = 0
  for (const band of BANDS) {
    // Power is proportional to amplitude squared.
    const v = Math.pow(bandAmplitude(params.bandPower[band.id]) * localWeight(channel.position, band.id), 2)
    raw[band.id] = v
    total += v
  }
  const out = {} as Record<BandId, number>
  if (total === 0) {
    for (const id of BAND_IDS) out[id] = 0
    return out
  }
  for (const id of BAND_IDS) out[id] = raw[id] / total
  return out
}
