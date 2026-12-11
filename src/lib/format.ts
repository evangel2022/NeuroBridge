/** Shared formatting helpers — all readouts use these so units stay consistent. */

export function formatClock(seconds: number): string {
  const s = Math.max(0, seconds)
  const mm = Math.floor(s / 60)
  const ss = Math.floor(s % 60)
  const cs = Math.floor((s * 100) % 100)
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

export function formatHz(hz: number): string {
  return `${hz.toFixed(hz % 1 === 0 ? 0 : 1)} Hz`
}

export function formatUv(value: number, digits = 1): string {
  return `${value.toFixed(digits)} µV`
}

export function formatPercent(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`
}

export function formatSigned(value: number, digits = 2): string {
  const sign = value > 0 ? '+' : ''
  return `${sign}${value.toFixed(digits)}`
}

/** Format band power in µV² with sensible magnitude prefixes. */
export function formatPower(uv2: number): string {
  if (!Number.isFinite(uv2)) return '—'
  if (uv2 >= 1000) return `${(uv2 / 1000).toFixed(2)} mV²`
  if (uv2 >= 1) return `${uv2.toFixed(1)} µV²`
  if (uv2 >= 0.001) return `${(uv2 * 1000).toFixed(2)} nV²`
  return `${uv2.toExponential(1)} µV²`
}

export function formatCount(value: number): string {
  return value.toLocaleString('en-US')
}

/** Clamp helper shared by numeric controls. */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}
