import { describe, expect, it } from 'vitest'
import { BAND_IDS, BANDS } from '@/core/sim/bands'
import { CHANNELS } from '@/core/sim/channels'
import { DEFAULT_SAMPLE_RATE, DEFAULT_SIM_PARAMS, generateSamples, expectedBandShare } from '@/core/sim/synthesizer'
import { analyseChannel } from '@/core/analysis/spectrum'
import type { BandId } from '@/core/sim/bands'

const FS = DEFAULT_SAMPLE_RATE

/** Generate a long window so Welch averaging is stable. */
function window(bandOverrides: Partial<Record<BandId, number>> = {}, seed = DEFAULT_SIM_PARAMS.seed) {
  const params = {
    ...DEFAULT_SIM_PARAMS,
    bandPower: { ...DEFAULT_SIM_PARAMS.bandPower, ...bandOverrides },
    seed,
  }
  return { params, samples: generateSamples(params, 'Fp1', 0, 8192, FS) }
}

describe('deterministic simulation', () => {
  it('produces identical samples for the same seed and start index', () => {
    const a = window()
    const b = window()
    expect(a.samples.length).toBe(b.samples.length)
    for (let i = 0; i < a.samples.length; i += 97) {
      expect(a.samples[i]).toBe(b.samples[i])
    }
  })

  it('produces different samples for a different seed', () => {
    const a = window({}, 1234)
    const b = window({}, 987654)
    let differences = 0
    for (let i = 0; i < a.samples.length; i += 97) {
      if (a.samples[i] !== b.samples[i]) differences++
    }
    expect(differences).toBeGreaterThan(a.samples.length / 97 / 2)
  })

  it('generates all eight channels at 250 Hz', () => {
    expect(CHANNELS).toHaveLength(8)
    expect(FS).toBe(250)
    for (const channel of CHANNELS) {
      const samples = generateSamples(DEFAULT_SIM_PARAMS, channel.id, 0, 500, FS)
      expect(samples).toHaveLength(500)
      const finite = Array.from(samples).every((v) => Number.isFinite(v))
      expect(finite).toBe(true)
    }
  })
})

describe('spectral behaviour matches the configured band power', () => {
  it('finds all five bands in the analysed spectrum', () => {
    const { samples } = window()
    const spectrum = analyseChannel('Fp1', samples, FS)
    for (const band of BANDS) {
      expect(spectrum.bands[band.id]).toBeGreaterThan(0)
    }
    const shareSum = BAND_IDS.reduce((s, id) => s + spectrum.share[id], 0)
    expect(shareSum).toBeCloseTo(1, 6)
  })

  it('orders band power like the analytic prediction', () => {
    const { params, samples } = window()
    const spectrum = analyseChannel('Fp1', samples, FS)
    const predicted = expectedBandShare(params, 'Fp1')
    // Compare rank order of the three strongest predicted bands.
    const predictedOrder = [...BAND_IDS].sort((a, b) => predicted[b] - predicted[a])
    const measuredOrder = [...BAND_IDS].sort((a, b) => spectrum.share[b] - spectrum.share[a])
    expect(measuredOrder.slice(0, 3)).toEqual(predictedOrder.slice(0, 3))
  })

  it('raises measured delta power when delta is amplified (predictable change)', () => {
    const baseline = analyseChannel('Fp1', window({ delta: 20 }).samples, FS)
    const boosted = analyseChannel('Fp1', window({ delta: 90 }).samples, FS)
    expect(boosted.bands.delta).toBeGreaterThan(baseline.bands.delta * 3)
    expect(boosted.share.delta).toBeGreaterThan(baseline.share.delta)
  })

  it('the dominant band follows whichever band is amplified', () => {
    for (const band of BAND_IDS) {
      const overrides = Object.fromEntries(BAND_IDS.map((id) => [id, id === band ? 95 : 8])) as Record<
        BandId,
        number
      >
      const { samples } = window(overrides)
      const spectrum = analyseChannel('Fp1', samples, FS)
      const dominant = [...BAND_IDS].sort((a, b) => spectrum.share[b] - spectrum.share[a])[0]
      expect(dominant).toBe(band)
    }
  })

  it('is monotonic in the configured power of a single band', () => {
    const values = [10, 30, 50, 70, 90]
    const measured = values.map(
      (delta) => analyseChannel('Fp1', window({ delta }).samples, FS).share.delta,
    )
    for (let i = 1; i < measured.length; i++) {
      expect(measured[i]).toBeGreaterThan(measured[i - 1])
    }
  })

  it('increasing noise raises the broadband floor without moving the alpha peak', () => {
    const quiet = window()
    const noisyParams = { ...quiet.params, noise: 14 }
    const noisySamples = generateSamples(noisyParams, 'Fp1', 0, 8192, FS)
    const quietSpectrum = analyseChannel('Fp1', quiet.samples, FS)
    const noisySpectrum = analyseChannel('Fp1', noisySamples, FS)

    // Noise must never become the spectral peak: alpha stays dominant...
    expect(quietSpectrum.peakFreq).toBeGreaterThan(7)
    expect(quietSpectrum.peakFreq).toBeLessThan(14)
    expect(noisySpectrum.peakFreq).toBeGreaterThan(7)
    expect(noisySpectrum.peakFreq).toBeLessThan(14)

    // ...and the measured delta share is stable across the whole noise range,
    // so the noise control cannot silently hijack the user's band balance.
    for (const id of BAND_IDS) {
      expect(Math.abs(noisySpectrum.share[id] - quietSpectrum.share[id])).toBeLessThan(0.12)
    }

    // Broadband power still increases: the floor is visible, as intended.
    expect(noisySpectrum.total).toBeGreaterThan(quietSpectrum.total)
  })
})

describe('regional weighting', () => {
  it('gives occipital channels more alpha share than frontal channels', () => {
    const { samples: front } = (() => {
      const w = window()
      return { samples: generateSamples(w.params, 'Fp1', 0, 8192, FS) }
    })()
    const { samples: back } = (() => {
      const w = window()
      return { samples: generateSamples(w.params, 'O1', 0, 8192, FS) }
    })()
    const frontalShare = analyseChannel('Fp1', front, FS).share.alpha
    const occipitalShare = analyseChannel('O1', back, FS).share.alpha
    expect(occipitalShare).toBeGreaterThan(frontalShare)
  })
})
