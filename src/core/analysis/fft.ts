/**
 * Minimal radix-2 FFT and Welch-style power spectral density estimation.
 *
 * Written in-house (no dependency) because the analyser must be deterministic,
 * dependency-free and testable, and because the input length is fixed at a
 * power of two by the signal buffer.
 */

/**
 * In-place iterative radix-2 Cooley–Tukey FFT.
 * `re` and `im` must have the same power-of-two length (≥ 2).
 */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  if (n <= 1) return
  if ((n & (n - 1)) !== 0) throw new Error(`fft length must be a power of two, got ${n}`)

  // Bit-reversal permutation.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      let t = re[i]
      re[i] = re[j]
      re[j] = t
      t = im[i]
      im[i] = im[j]
      im[j] = t
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len
    const wRe = Math.cos(angle)
    const wIm = Math.sin(angle)
    const half = len >> 1
    for (let i = 0; i < n; i += len) {
      let curRe = 1
      let curIm = 0
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j]
        const uIm = im[i + j]
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe
        re[i + j] = uRe + vRe
        im[i + j] = uIm + vIm
        re[i + j + half] = uRe - vRe
        im[i + j + half] = uIm - vIm
        const nextRe = curRe * wRe - curIm * wIm
        curIm = curRe * wIm + curIm * wRe
        curRe = nextRe
      }
    }
  }
}

/** Hann window coefficients, cached per length. */
const hannCache = new Map<number, Float64Array>()
export function hannWindow(n: number): Float64Array {
  const cached = hannCache.get(n)
  if (cached) return cached
  const w = new Float64Array(n)
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))
  hannCache.set(n, w)
  return w
}

/**
 * Power spectral density in µV²/Hz for a real signal.
 *
 * Splits `signal` into overlapping Hann-windowed segments (50 % overlap),
 * averages their periodograms (Welch's method) and returns one-sided bins.
 * Averaging is what makes the five band powers stable enough for a live UI.
 */
export function welchPsd(
  signal: Float32Array,
  fs: number,
  segmentSize = 512,
): { freq: Float64Array; power: Float64Array } {
  const n = segmentSize
  const half = n >> 1
  const window = hannWindow(n)
  // Window power normalisation: sum(w²) / n keeps amplitudes comparable.
  let windowPower = 0
  for (let i = 0; i < n; i++) windowPower += window[i] * window[i]

  const bins = half + 1
  const power = new Float64Array(bins)
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  const hop = n >> 1

  let segments = 0
  const total = signal.length
  for (let start = 0; start + n <= total; start += hop) {
    for (let i = 0; i < n; i++) {
      re[i] = signal[start + i] * window[i]
      im[i] = 0
    }
    fft(re, im)
    for (let k = 0; k < bins; k++) {
      power[k] += re[k] * re[k] + im[k] * im[k]
    }
    segments++
  }

  // Two-sided → one-sided scaling, density normalisation and segment average.
  const densityScale = 2 / (fs * windowPower)
  for (let k = 0; k < bins; k++) {
    const oneSided = k === 0 || k === half ? 0.5 : 1
    const avg = segments > 0 ? power[k] / segments : 0
    power[k] = avg * densityScale * oneSided
  }

  const freq = new Float64Array(bins)
  for (let k = 0; k < bins; k++) freq[k] = (k * fs) / n
  return { freq, power }
}

/** Integrate PSD within [from, to) using bin-centre rectangles. */
export function bandPowerFromPsd(
  psd: { freq: Float64Array; power: Float64Array },
  from: number,
  to: number,
): number {
  const df = psd.freq.length > 1 ? psd.freq[1] - psd.freq[0] : 1
  let sum = 0
  for (let k = 0; k < psd.freq.length; k++) {
    const f = psd.freq[k]
    if (f >= from && f < to) sum += psd.power[k] * df
  }
  return sum
}
