import { describe, expect, it } from 'vitest'
import { ChannelRing, SignalHistory } from '@/core/data/ringBuffer'
import { fft, welchPsd } from '@/core/analysis/fft'
import { hashSeed, mulberry32, gaussian, streamFor } from '@/core/sim/random'

describe('ring buffer', () => {
  it('retains only the newest capacity samples', () => {
    const ring = new ChannelRing(4)
    for (const v of [1, 2, 3, 4, 5, 6]) ring.push(v)
    expect(ring.length).toBe(4)
    const out = new Float32Array(4)
    expect(ring.copyInto(out, 4)).toBe(4)
    expect(Array.from(out)).toEqual([3, 4, 5, 6])
  })

  it('reports partial fill before capacity is reached', () => {
    const ring = new ChannelRing(8)
    ring.push(10)
    ring.push(20)
    const out = new Float32Array(8)
    expect(ring.copyInto(out, 8)).toBe(2)
    expect(out[0]).toBe(10)
    expect(out[1]).toBe(20)
  })

  it('clears to an empty buffer', () => {
    const ring = new ChannelRing(4)
    ring.push(1)
    ring.clear()
    expect(ring.length).toBe(0)
  })

  it('exposes a consistent history across all eight channels', () => {
    const history = new SignalHistory(250, 1)
    expect(Object.keys(history.channels)).toHaveLength(8)
    history.clear()
    expect(history.length).toBe(0)
  })
})

describe('fft', () => {
  it('rejects non power-of-two lengths', () => {
    expect(() => fft(new Float64Array(3), new Float64Array(3))).toThrow()
  })

  it('recovers a pure tone at the expected bin', () => {
    const n = 1024
    const fs = 1024
    const re = new Float64Array(n)
    const im = new Float64Array(n)
    const f = 64
    for (let i = 0; i < n; i++) re[i] = Math.sin((2 * Math.PI * f * i) / fs)
    fft(re, im)
    let peakBin = 0
    let peak = 0
    for (let k = 1; k < n / 2; k++) {
      const mag = Math.hypot(re[k], im[k])
      if (mag > peak) {
        peak = mag
        peakBin = k
      }
    }
    expect(peakBin).toBe(f)
  })

  it('estimates the amplitude of a sine through the PSD', () => {
    const fs = 250
    const seconds = 8
    const signal = new Float32Array(fs * seconds)
    const amplitude = 10
    for (let i = 0; i < signal.length; i++) signal[i] = amplitude * Math.sin((2 * Math.PI * 10 * i) / fs)
    const psd = welchPsd(signal, fs, 512)
    // Total power of a sine = A²/2 = 50.
    const df = psd.freq[1] - psd.freq[0]
    let total = 0
    for (let k = 0; k < psd.freq.length; k++) total += psd.power[k] * df
    expect(total).toBeGreaterThan(45)
    expect(total).toBeLessThan(55)
  })
})

describe('seeded random', () => {
  it('is reproducible for a given seed', () => {
    const a = mulberry32(42)
    const b = mulberry32(42)
    for (let i = 0; i < 20; i++) expect(a()).toBe(b())
  })

  it('produces values in [0, 1)', () => {
    const rand = mulberry32(hashSeed('neurobridge'))
    for (let i = 0; i < 5000; i++) {
      const v = rand()
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })

  it('derives independent streams per key', () => {
    const a = streamFor(7, 'Fp1:white')
    const b = streamFor(7, 'O1:white')
    const aValues = Array.from({ length: 8 }, a)
    const bValues = Array.from({ length: 8 }, b)
    expect(aValues).not.toEqual(bValues)
  })

  it('samples a roughly standard normal distribution', () => {
    const rand = gaussian(mulberry32(99))
    const values = Array.from({ length: 20000 }, rand)
    const mean = values.reduce((s, v) => s + v, 0) / values.length
    const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length
    expect(Math.abs(mean)).toBeLessThan(0.05)
    expect(variance).toBeGreaterThan(0.9)
    expect(variance).toBeLessThan(1.1)
  })
})
