/**
 * Studio palette shared by the WebGL scene and the 2D layers.
 * Mirrors the CSS custom properties in src/styles/index.css.
 */
export const COLORS = {
  background: '#070b14',
  /** Crown / superior highlight: cool lavender-grey tissue. */
  surfaceCool: '#bfa9cc',
  /** Lateral and anterior body: warm rose-coral tissue. */
  surfaceWarm: '#b8806f',
  /** Inferior / deep shadow tone. */
  surfaceDeep: '#2d1d2a',
  accentCyan: '#22d3ee',
  accentViolet: '#8b5cf6',
  accentTeal: '#14b8a6',
  ink: '#e8eef7',
  grid: '#1d2838',
  electrodeIdle: '#94a3b8',
  electrodeActive: '#22d3ee',
} as const
