/**
 * The anatomical brain.
 *
 * One mesh per BodyParts3D source structure (19 in total). Each mesh owns a
 * custom-shaded surface material whose uniforms are driven imperatively from the
 * live overlay subscription inside `useFrame` — React never re-renders this tree
 * while the simulation streams.
 */

import { useEffect, useMemo, useRef } from 'react'
import type { ThreeEvent } from '@react-three/fiber'
import { useFrame } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'
import { Color, DoubleSide, Mesh, ShaderMaterial } from 'three'
import { STRUCTURE_BY_ID } from '@/core/anatomy/structures'
import {
  createSurfaceUniforms,
  MODEL_BOUNDS_Y,
  SURFACE_FRAGMENT,
  SURFACE_VERTEX,
  type SurfaceUniforms,
} from './surfaceMaterial'
import { getOverlay, startOverlay, stopOverlay, subscribeOverlay, type LiveOverlay } from './liveOverlay'
import type { VisualSettings } from '@/state/store'
import { MODEL_URL } from './modelLoader'

export interface BrainModelProps {
  selectedId: string | null
  isolatedId: string | null
  hidden: ReadonlySet<string>
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
  visual: VisualSettings
}

interface MeshEntry {
  id: string
  mesh: Mesh
  uniforms: SurfaceUniforms
  overlayEmphasis: number
  opacity: number
  ghost: number
  selected: number
}

const MODEL_OFFSET: [number, number, number] = [0, 0, 0]

function overlayIntensity(level: VisualSettings['overlayIntensity']): number {
  if (level === 'subtle') return 0.55
  if (level === 'strong') return 1.5
  return 1
}

export function BrainModel({
  selectedId,
  isolatedId,
  hidden,
  onSelect,
  onHover,
  visual,
}: BrainModelProps) {
  const gltf = useGLTF(MODEL_URL)
  const propsRef = useRef({ selectedId, isolatedId, hidden, visual })
  propsRef.current = { selectedId, isolatedId, hidden, visual }
  const live = useRef<LiveOverlay>(getOverlay())

  // Clone once; the cached GLTF scene is shared across remounts.
  const entries = useMemo(() => {
    const root = gltf.scene.clone(true)
    const list: MeshEntry[] = []
    root.traverse((object) => {
      if (!(object instanceof Mesh)) return
      const id = object.name
      const def = STRUCTURE_BY_ID[id]
      if (!def) return
      const uniforms = createSurfaceUniforms(def.color, MODEL_BOUNDS_Y)
      const material = new ShaderMaterial({
        uniforms: uniforms as unknown as Record<string, { value: unknown }>,
        vertexShader: SURFACE_VERTEX,
        fragmentShader: SURFACE_FRAGMENT,
        transparent: true,
        depthWrite: true,
        side: DoubleSide,
      })
      object.material = material
      object.userData.structureId = id
      // Deep structures start slightly transparent so the cerebrum reads first.
      const opacity = def.internal ? 0.55 : 1
      uniforms.uOpacity.value = opacity
      list.push({
        id,
        mesh: object,
        uniforms,
        overlayEmphasis: 0,
        opacity,
        ghost: 0,
        selected: 0,
      })
    })
    return { root, list }
  }, [gltf])

  useEffect(() => {
    // One shared engine subscription for the whole scene; `startOverlay`
    // returns the current frame so the first render is already correct.
    live.current = startOverlay()
    const unsubscribe = subscribeOverlay((overlay) => {
      live.current = overlay
    })
    return () => {
      unsubscribe()
      stopOverlay()
      for (const entry of entries.list) {
        if (entry.mesh.material instanceof ShaderMaterial) entry.mesh.material.dispose()
      }
    }
  }, [entries])

  useFrame((state) => {
    const { selectedId: sel, isolatedId: iso, hidden: hid, visual: vis } = propsRef.current
    const overlay = live.current
    const time = state.clock.elapsedTime
    const anyIsolation = iso !== null
    const k = overlayIntensity(vis.overlayIntensity)
    const accent = new Color(overlay.color)

    for (const entry of entries.list) {
      const isHidden = hid.has(entry.id) || (anyIsolation && entry.id !== iso)
      const isSelected = entry.id === sel
      const def = STRUCTURE_BY_ID[entry.id]
      const u = entry.uniforms

      const targetGhost = isHidden ? 1 : sel !== null && !isSelected ? 1 : 0
      const targetSelected = isSelected ? 1 : 0
      const structureEmphasis = overlay.structures[entry.id] ?? 0
      const targetOverlay = Math.min(1.4, (structureEmphasis * 0.72 + overlay.selected * 0.28) * k)
      const baseOpacity = def.internal ? 0.5 : 1
      const targetOpacity = isHidden ? 0 : baseOpacity

      entry.ghost += (targetGhost - entry.ghost) * 0.16
      entry.selected += (targetSelected - entry.selected) * 0.2
      entry.overlayEmphasis += (targetOverlay - entry.overlayEmphasis) * 0.12
      entry.opacity += (targetOpacity - entry.opacity) * 0.2

      u.uGhost.value = entry.ghost
      u.uSelected.value = entry.selected
      u.uOverlay.value = entry.overlayEmphasis
      u.uOpacity.value = entry.opacity
      u.uAccentColor.value.lerp(accent, 0.25)
      u.uSulci.value = vis.renderQuality === 'performance' ? 0.5 : 1
      u.uRim.value = vis.renderQuality === 'high' ? 0.26 : 0.18
      u.uTime.value = time

      entry.mesh.visible = entry.opacity > 0.02
      entry.mesh.renderOrder = isSelected ? 3 : entry.ghost > 0.5 ? 1 : 0
    }
  })

  const pick = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation()
    let node: unknown = event.object
    while (node) {
      const candidate = node as { userData?: { structureId?: string }; parent?: unknown }
      if (candidate.userData?.structureId) return candidate.userData.structureId
      node = candidate.parent
    }
    return null
  }

  return (
    <group position={MODEL_OFFSET}>
      <primitive
        object={entries.root}
        onPointerDown={(event: ThreeEvent<PointerEvent>) => {
          const id = pick(event)
          if (id) onSelect(id)
        }}
        onPointerOver={(event: ThreeEvent<PointerEvent>) => {
          const id = pick(event)
          if (id) onHover(id)
        }}
        onPointerOut={() => onHover(null)}
      />
    </group>
  )
}
