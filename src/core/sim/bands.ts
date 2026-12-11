/**
 * Frequency band definitions for the NeuroBridge Studio EEG model.
 *
 * Bounds are the conventional clinical EEG bands. They are used both by the
 * synthesiser (to place band energy) and by the analyser (to integrate power),
 * so a visual change in one direction is always reflected in the other.
 */

export const BAND_IDS = ['delta', 'theta', 'alpha', 'beta', 'gamma'] as const
export type BandId = (typeof BAND_IDS)[number]

export interface BandDefinition {
  id: BandId
  /** Short display label, e.g. "α". */
  symbol: string
  label: string
  /** Inclusive lower edge in Hz. */
  from: number
  /** Upper edge in Hz (exclusive for binning). */
  to: number
  /** Representative centre frequency used for visual modulation. */
  center: number
  /** Stable identity colour (matches --color-band-* tokens). */
  color: string
  description: string
}

export const BANDS: readonly BandDefinition[] = [
  {
    id: 'delta',
    symbol: 'δ',
    label: 'Delta',
    from: 0.5,
    to: 4,
    center: 2,
    color: '#64748b',
    description: 'Slow, high-amplitude activity (0.5–4 Hz).',
  },
  {
    id: 'theta',
    symbol: 'θ',
    label: 'Theta',
    from: 4,
    to: 8,
    center: 6,
    color: '#8b5cf6',
    description: 'Drowsy and memory-related rhythms (4–8 Hz).',
  },
  {
    id: 'alpha',
    symbol: 'α',
    label: 'Alpha',
    from: 8,
    to: 13,
    center: 10.5,
    color: '#22d3ee',
    description: 'Relaxed wakefulness, occipital dominant (8–13 Hz).',
  },
  {
    id: 'beta',
    symbol: 'β',
    label: 'Beta',
    from: 13,
    to: 30,
    center: 20,
    color: '#14b8a6',
    description: 'Active concentration and motor control (13–30 Hz).',
  },
  {
    id: 'gamma',
    symbol: 'γ',
    label: 'Gamma',
    from: 30,
    to: 45,
    center: 38,
    color: '#e879a9',
    description: 'Fast local processing (>30 Hz).',
  },
] as const

export const BAND_BY_ID: Record<BandId, BandDefinition> = Object.fromEntries(
  BANDS.map((b) => [b.id, b]),
) as Record<BandId, BandDefinition>

export const BAND_INDEX: Record<BandId, number> = Object.fromEntries(
  BAND_IDS.map((id, i) => [id, i]),
) as Record<BandId, number>

/** Normalised in-band position of a frequency, 0 at lower edge, 1 at upper. */
export function bandPosition(band: BandId, frequency: number): number {
  const def = BAND_BY_ID[band]
  return Math.max(0, Math.min(1, (frequency - def.from) / (def.to - def.from)))
}

/** Resolve the band that owns a frequency bin. */
export function bandForFrequency(frequency: number): BandId | null {
  for (const band of BANDS) {
    if (frequency >= band.from && frequency < band.to) return band.id
  }
  return null
}

export type BandPower = Record<BandId, number>

export function emptyBandPower(): BandPower {
  return { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 }
}
