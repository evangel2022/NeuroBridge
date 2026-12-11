/**
 * Deterministic, seeded pseudo-random number generation.
 *
 * Every simulated signal in NeuroBridge Studio derives from a single 32-bit
 * seed so that a session is byte-for-byte reproducible: the same seed, sample
 * budget and parameters always yield the same waveform. No `Math.random` is
 * used anywhere in the simulation path.
 */

/** Hash an arbitrary string into a 32-bit seed (FNV-1a). */
export function hashSeed(input: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/**
 * Mulberry32 — a compact, well-distributed 32-bit PRNG.
 * Returns floats in [0, 1). Deterministic for a given seed.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return function next(): number {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Box–Muller normal sampler driven by a uniform PRNG.
 * Values are clamped to ±5σ so a rare extreme can never dominate a view.
 */
export function gaussian(rand: () => number): () => number {
  let spare: number | null = null
  return function next(): number {
    if (spare !== null) {
      const v = spare
      spare = null
      return v
    }
    let u = 0
    let v = 0
    while (u === 0) u = rand()
    while (v === 0) v = rand()
    const mag = Math.sqrt(-2.0 * Math.log(u))
    spare = mag * Math.sin(2 * Math.PI * v)
    const z = mag * Math.cos(2 * Math.PI * v)
    return Math.max(-5, Math.min(5, z))
  }
}

/**
 * A deterministic stream keyed by (seed, channel, purpose).
 * Deriving independent streams per channel prevents one channel's noise from
 * perturbing another's — enabling channel enable/disable without reshaping the
 * remaining channels' history.
 */
export function streamFor(seed: number, key: string): () => number {
  return mulberry32((seed ^ hashSeed(key)) >>> 0)
}
