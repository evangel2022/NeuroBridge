/**
 * Class-name helper used throughout the component layer.
 * Small and dependency-free; no style conflicts are resolved — later wins.
 */
export type ClassValue =
  | string
  | number
  | null
  | undefined
  | false
  | Record<string, boolean | null | undefined>
  | ClassValue[]

export function cx(...values: ClassValue[]): string {
  const out: string[] = []
  const walk = (value: ClassValue): void => {
    if (!value) return
    if (typeof value === 'string' || typeof value === 'number') {
      out.push(String(value))
      return
    }
    if (Array.isArray(value)) {
      for (const v of value) walk(v)
      return
    }
    for (const [key, active] of Object.entries(value)) {
      if (active) out.push(key)
    }
  }
  for (const v of values) walk(v)
  return out.join(' ')
}
