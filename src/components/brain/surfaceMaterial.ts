/**
 * Vivid material for the anatomical brain surface.
 *
 * A single MeshStandardMaterial-style custom surface is shaded with a
 * model-space gradient derived from the world normal and height: a cool
 * violet-blue crown, a warm rose/coral lateral body and a deep plum underside,
 * plus fine sulcal darkening and a restrained rim light. This reads as a
 * realistic anatomical model under studio lighting without texture assets, and
 * lets the simulated-activity overlay bias each structure's tint by band
 * strength.
 */

import { Color, Vector3 } from 'three'
import { COLORS } from './palette'

export const SURFACE_VERTEX = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vViewDirW;
  varying vec3 vPositionW;
  varying vec3 vNormalO;

  void main() {
    vNormalO = normalize(normal);
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vPositionW = worldPosition.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDirW = normalize(cameraPosition - worldPosition.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`

export const SURFACE_FRAGMENT = /* glsl */ `
  precision highp float;

  uniform vec3 uBaseColor;
  uniform vec3 uWarmColor;
  uniform vec3 uCoolColor;
  uniform vec3 uDeepColor;
  uniform vec3 uAccentColor;
  uniform float uOverlay;       // 0..1 activity emphasis
  uniform float uSelected;      // 0 = none, 1 = selected or hovered
  uniform float uGhost;         // 0 = solid, 1 = ghosted by a selection
  uniform float uOpacity;       // 0..1 final alpha multiplier
  uniform float uTime;
  uniform float uSulci;         // sulcal detail strength
  uniform float uRim;           // rim light strength
  uniform vec2 uBoundsY;        // model Y extent for the vertical gradient

  varying vec3 vNormalW;
  varying vec3 vViewDirW;
  varying vec3 vPositionW;
  varying vec3 vNormalO;

  vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }

  // Cheap 3D value noise for fine mottling only, never for structure.
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
          mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
          mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
      f.z);
  }

  // Sulcal darkening: ridged noise on the object-space normal produces fine,
  // winding grooves that follow the folded surface.
  float sulci(vec3 n, float scale) {
    float ridge = 1.0 - abs(noise(n * scale) * 2.0 - 1.0);
    ridge = pow(ridge, 5.0);
    float fine = 1.0 - abs(noise(n * scale * 2.7 + 11.0) * 2.0 - 1.0);
    fine = pow(fine, 9.0);
    return clamp(1.0 - (ridge * 0.5 + fine * 0.5), 0.0, 1.0);
  }

  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(vViewDirW);

    // Vertical gradient: crown is cool/light, underside is deep and shadowed.
    float h = clamp((vPositionW.y - uBoundsY.x) / max(0.0001, uBoundsY.y - uBoundsY.x), 0.0, 1.0);
    vec3 gradient = mix(uDeepColor, uCoolColor, smoothstep(0.0, 0.55, h));
    gradient = mix(gradient, uWarmColor, smoothstep(0.22, 0.92, h) * 0.68);
    // Lateral warmth: side-facing normals pick up the coral tone.
    float lateral = 1.0 - abs(N.y);
    gradient = mix(gradient, uWarmColor, lateral * lateral * 0.42);

    // The structure's own colour keeps neighbouring lobes readable.
    vec3 albedo = mix(uBaseColor, gradient, 0.55);

    // Fine tissue mottling.
    float mottle = noise(vNormalO * 24.0 + 3.7);
    albedo *= 0.9 + mottle * 0.2;

    // Sulcal geometry detail.
    float groove = mix(1.0, sulci(vNormalO, 11.0), uSulci);
    albedo *= mix(0.30, 1.10, groove);

    vec3 L1 = normalize(vec3(-0.55, 0.82, 0.62));
    vec3 L2 = normalize(vec3(0.72, 0.18, -0.5));
    vec3 L3 = normalize(vec3(0.05, -0.42, 0.9));

    float d1 = max(dot(N, L1), 0.0);
    float d2 = max(dot(N, L2), 0.0);
    float d3 = max(dot(N, L3), 0.0);
    float wrap = max(dot(N, normalize(vec3(-0.2, -0.6, -0.5))) * 0.5 + 0.5, 0.0);

    vec3 color = albedo * (0.16 + pow(d1, 1.35) * 1.05 + d2 * 0.38 + d3 * 0.2);
    color += toLinear(vec3(0.20, 0.13, 0.22)) * wrap * 0.22 * h;

    // Rim light: tight sheen, not a glow.
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.2);
    color += vec3(0.38, 0.48, 0.62) * rim * uRim * 0.72;

    // Activity accent (illustrative sensor-space emphasis, deliberately soft).
    color = mix(color, uAccentColor * (0.5 + d1 * 0.55), clamp(uOverlay, 0.0, 1.0) * 0.42);

    // Selection brightens; ghosting fades and desaturates toward the stage tone.
    vec3 lum = vec3(dot(color, vec3(0.299, 0.587, 0.114)));
    color = mix(color, lum * 0.85 + vec3(0.02, 0.035, 0.055), uGhost * 0.6);
    color = mix(color, color * 1.18 + vec3(0.02, 0.035, 0.05), uSelected * 0.7);

    float edge = smoothstep(0.3, 0.92, 1.0 - abs(dot(N, V)));
    color += uAccentColor * edge * edge * uSelected * 0.5;

    float alpha = uOpacity * mix(1.0, 0.34, uGhost);
    gl_FragColor = vec4(color, alpha);
    #include <colorspace_fragment>
  }
`

export interface SurfaceUniforms {
  uBaseColor: { value: Color }
  uWarmColor: { value: Color }
  uCoolColor: { value: Color }
  uDeepColor: { value: Color }
  uAccentColor: { value: Color }
  uOverlay: { value: number }
  uSelected: { value: number }
  uGhost: { value: number }
  uOpacity: { value: number }
  uTime: { value: number }
  uSulci: { value: number }
  uRim: { value: number }
  uBoundsY: { value: [number, number] }
}

/** Create the uniform block for one structure mesh. */
export function createSurfaceUniforms(baseColor: string, boundsY: [number, number]): SurfaceUniforms {
  return {
    uBaseColor: { value: new Color(baseColor) },
    uWarmColor: { value: new Color(COLORS.surfaceWarm) },
    uCoolColor: { value: new Color(COLORS.surfaceCool) },
    uDeepColor: { value: new Color(COLORS.surfaceDeep) },
    uAccentColor: { value: new Color(COLORS.accentCyan) },
    uOverlay: { value: 0 },
    uSelected: { value: 0 },
    uGhost: { value: 0 },
    uOpacity: { value: 1 },
    uTime: { value: 0 },
    uSulci: { value: 1 },
    uRim: { value: 0.22 },
    uBoundsY: { value: boundsY },
  }
}

/** Model-space Y extent, used to normalise the vertical gradient. */
export const MODEL_BOUNDS_Y: [number, number] = [-1.75, 1.7]
export const MODEL_CENTER = new Vector3(0, 0, 0)
