/**
 * Spectrum analysis layer: turns raw channel samples into the five band powers
 * shown in the Frequency Analysis route and the overlay weights used by the
 * 3D brain.
 */

import { BANDS, BAND_IDS, emptyBandPower, type BandId, type BandPower } from '../sim/bands'
import { CHANNELS, type ChannelId } from '../sim/channels'
import { bandPowerFromPsd, welchPsd } from './fft'

export interface Spectrum {
  channelId: ChannelId
  freq: Float64Array
  /** µV²/Hz */
  power: Float64Array
  /** Integrated band power in µV². */
  bands: BandPower
  /** Band power as a share of total in-band power (sums to 1). */
  share: BandPower
  /** Total in-band power in µV². */
  total: number
  /** Peak frequency and its power across 0.5–45 Hz. */
  peakFreq: number
  peakPower: number
  /** Welch standard error of the total estimate (approx.), µV². */
  segmentCount: number
}

const SEGMENT_SIZE = 512

/**
 * Pick an analysis window length that is actually filled with data.
 *
 * Returns a power-of-two sample count between 512 and `max`, preferring the
 * longest available. A shorter window has coarser frequency resolution but
 * shows a valid spectrum immediately instead of waiting for seconds of history.
 */
export function adaptiveWindowLength(availableSamples: number, max = 2048): number {
  let size = 512
  while (size * 2 <= max && availableSamples >= size * 2) size *= 2
  return Math.min(size, Math.max(512, max))
}

/** Compute the PSD and band powers for one channel's sample window. */
export function analyseChannel(channelId: ChannelId, samples: Float32Array, fs: number): Spectrum {
  const psd = welchPsd(samples, fs, SEGMENT_SIZE)
  const bands = emptyBandPower()
  let total = 0
  for (const band of BANDS) {
    const p = bandPowerFromPsd(psd, band.from, band.to)
    bands[band.id] = p
    total += p
  }
  const share = emptyBandPower()
  for (const id of BAND_IDS) share[id] = total > 0 ? bands[id] / total : 0

  let peakFreq = 0
  let peakPower = 0
  for (let k = 0; k < psd.freq.length; k++) {
    const f = psd.freq[k]
    if (f < 0.5 || f > 45) continue
    if (psd.power[k] > peakPower) {
      peakPower = psd.power[k]
      peakFreq = f
    }
  }

  const segmentCount =
    samples.length >= SEGMENT_SIZE ? Math.floor((samples.length - SEGMENT_SIZE) / (SEGMENT_SIZE >> 1)) + 1 : 0

  return { channelId, freq: psd.freq, power: psd.power, bands, share, total, peakFreq, peakPower, segmentCount }
}

/** Average band share across several channels (used by the overlay). */
export function averageBandShare(spectra: Spectrum[]): BandPower {
  const out = emptyBandPower()
  if (spectra.length === 0) return out
  for (const s of spectra) {
    for (const id of BAND_IDS) out[id] += s.share[id]
  }
  for (const id of BAND_IDS) out[id] /= spectra.length
  return out
}

/** Convenience: analyse every channel in a snapshot map. */
export function analyseAll(
  data: Partial<Record<ChannelId, Float32Array>>,
  fs: number,
): Record<ChannelId, Spectrum> {
  const out = {} as Record<ChannelId, Spectrum>
  for (const channel of CHANNELS) {
    const samples = data[channel.id]
    if (!samples) continue
    out[channel.id] = analyseChannel(channel.id, samples, fs)
  }
  return out
}

/** Convert band share into a stable 0…1 emphasis used by the overlay. */
export function shareToEmphasis(share: number): number {
  // Gentle compression so a dominant band reads strongly without saturating
  // every other band to zero.
  return Math.min(1, Math.pow(Math.max(0, share) * 2.6, 0.75))
}

export function dominantBand(share: BandPower): BandId {
  let best: BandId = 'alpha'
  let bestValue = -1
  for (const id of BAND_IDS) {
    if (share[id] > bestValue) {
      bestValue = share[id]
      best = id
    }
  }
  return best
}
