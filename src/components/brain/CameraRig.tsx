/**
 * Camera rig for the anatomy stage.
 *
 * Provides smooth orbit / zoom / pan (OrbitControls with damping) plus
 * animated named anatomical views and camera reset. View requests arrive from
 * React as (id, nonce) pairs; the rig animates toward the target rather than
 * snapping, which keeps the interaction smooth.
 */

import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { Vector3 } from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { VIEW_DIRECTIONS, type ViewId } from '@/core/anatomy/structures'

/** Distance that frames the whole model comfortably at fov 30. */
export const DEFAULT_DISTANCE = 9.6
const MIN_DISTANCE = 5.2
const MAX_DISTANCE = 26
const TARGET = new Vector3(0, 0.02, 0)

export interface CameraRigProps {
  requestedView: { id: ViewId; nonce: number } | null
  resetNonce: number
  autoRotate: boolean
  reducedMotion: boolean
  onInteract?: () => void
  children?: React.ReactNode
}

export function CameraRig({
  requestedView,
  resetNonce,
  autoRotate,
  reducedMotion,
  onInteract,
}: CameraRigProps) {
  const controls = useRef<OrbitControlsImpl | null>(null)
  const { camera } = useThree()

  // Desired spherical destination; null when idle.
  const goal = useRef<{ position: Vector3; target: Vector3 } | null>(null)
  const interacted = useRef(onInteract)
  interacted.current = onInteract

  const goTo = (direction: [number, number, number], distance = DEFAULT_DISTANCE) => {
    const position = new Vector3(...direction).normalize().multiplyScalar(distance).add(TARGET)
    goal.current = { position, target: TARGET.clone() }
  }

  useEffect(() => {
    if (!requestedView) return
    goTo(VIEW_DIRECTIONS[requestedView.id])
    controls.current?.dispatchEvent({ type: 'start' } as never)
  }, [requestedView?.nonce, requestedView?.id])

  useEffect(() => {
    if (resetNonce === 0) return
    goTo(VIEW_DIRECTIONS.anterior)
  }, [resetNonce])

  useFrame(() => {
    const ctl = controls.current
    if (!ctl) return
    const dest = goal.current
    if (!dest) return
    const lerpFactor = reducedMotion ? 1 : 0.14
    camera.position.lerp(dest.position, lerpFactor)
    ctl.target.lerp(dest.target, lerpFactor)
    ctl.update()
    if (camera.position.distanceTo(dest.position) < 0.02) {
      camera.position.copy(dest.position)
      ctl.target.copy(dest.target)
      ctl.update()
      goal.current = null
    }
  })

  return (
    <OrbitControls
      ref={controls as never}
      makeDefault
      target={TARGET}
      enablePan
      enableZoom
      enableRotate
      enableDamping={!reducedMotion}
      dampingFactor={0.075}
      rotateSpeed={0.72}
      zoomSpeed={0.9}
      panSpeed={0.7}
      minDistance={MIN_DISTANCE}
      maxDistance={MAX_DISTANCE}
      autoRotate={autoRotate}
      autoRotateSpeed={0.55}
      onStart={() => {
        // Any manual interaction cancels an in-flight programmatic move.
        goal.current = null
        interacted.current?.()
      }}
      mouseButtons={{ LEFT: 0, MIDDLE: 1, RIGHT: 2 }}
    />
  )
}
