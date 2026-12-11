/**
 * WebGL capability detection used to decide between the live 3D stage and the
 * accessible fallback, *before* constructing a renderer.
 */

export type WebGLSupport = 'webgl2' | 'webgl1' | 'none'

let cached: WebGLSupport | null = null

export function detectWebGL(): WebGLSupport {
  if (cached) return cached
  if (typeof document === 'undefined') return 'none'
  try {
    const canvas = document.createElement('canvas')
    const attrs: WebGLContextAttributes = {
      alpha: true,
      antialias: false,
      depth: true,
      powerPreference: 'default',
      // Software rasterisers report success but render extremely slowly; the
      // failIfMajorPerformanceCaveat flag lets us route to the fallback instead.
      failIfMajorPerformanceCaveat: true,
    }
    if (canvas.getContext('webgl2', attrs)) {
      cached = 'webgl2'
    } else if (canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl')) {
      cached = 'webgl1'
    } else {
      cached = 'none'
    }
    // Always release the probe context so it cannot count against the limit.
    const ctx = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
    if (ctx && 'getExtension' in ctx) {
      const lose = (ctx as WebGLRenderingContext).getExtension('WEBGL_lose_context')
      lose?.loseContext()
    }
  } catch {
    cached = 'none'
  }
  return cached
}

/** Reduced DPR for lower render-quality presets. */
export function dprForQuality(quality: 'high' | 'balanced' | 'performance'): [number, number] {
  switch (quality) {
    case 'high':
      return [1, 2]
    case 'balanced':
      return [1, 1.5]
    case 'performance':
      return [1, 1]
  }
}
