/**
 * Electrode markers and the sensor-space envelope.
 *
 * Markers sit on a faint ellipsoid that encloses the brain — the conventional
 * "helmet" representation. They are explicitly labelled as illustrative sensor
 * space in the UI; nothing here claims an electrode touches the cortex.
 *
 * Marker size and colour track each channel's live RMS through the shared
 * overlay registry and are mutated per frame with pre-allocated scratch objects,
 * so the streaming loop allocates nothing.
 *
 * Channel labels are plain DOM driven by a manual world→screen projection. They
 * deliberately avoid drei's <Html> (spawns an inner React root whose cleanup
 * races React's render) and drei's <Text> (fetches font data from a CDN).
 */

import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { AdditiveBlending, Color, Matrix4, Vector3 } from 'three'
import { CHANNELS, type ChannelId } from '@/core/sim/channels'
import { ELECTRODE_POINTS, SENSOR_SPACE } from '@/core/sim/electrodes'
import { getOverlay, startOverlay, stopOverlay, subscribeOverlay, type LiveOverlay } from './liveOverlay'
import { COLORS } from './palette'

/** RMS that maps to full marker activity, in µV (synthetic scale). */
const PEAK_RMS = 42

export interface ElectrodeLayerProps {
  showElectrodes: boolean
  showSensorVolume: boolean
  focusedChannelId: string | null
  selectedBandColor: string
  onSelectChannel: (id: ChannelId) => void
  onHoverChannel: (id: ChannelId | null) => void
}

const scratchMatrix = new Matrix4()
const scratchColor = new Color()
const scratchVector = new Vector3()
const white = new Color('#ffffff')

export function ElectrodeLayer({
  showElectrodes,
  showSensorVolume,
  focusedChannelId,
  selectedBandColor,
  onSelectChannel,
  onHoverChannel,
}: ElectrodeLayerProps) {
  const markers = useRef<import('three').InstancedMesh>(null)
  const halos = useRef<import('three').InstancedMesh>(null)
  const live = useRef<LiveOverlay>(getOverlay())
  const focusRef = useRef(focusedChannelId)
  focusRef.current = focusedChannelId
  const bandRef = useRef(new Color(selectedBandColor))
  bandRef.current.set(selectedBandColor)

  useEffect(() => {
    live.current = startOverlay()
    const unsubscribe = subscribeOverlay((overlay) => {
      live.current = overlay
    })
    return () => {
      unsubscribe()
      stopOverlay()
    }
  }, [])

  useFrame((state) => {
    const markerMesh = markers.current
    const haloMesh = halos.current
    if (!markerMesh || !haloMesh) return
    const overlay = live.current
    const t = state.clock.elapsedTime
    const focus = focusRef.current
    const band = bandRef.current

    for (let i = 0; i < ELECTRODE_POINTS.length; i++) {
      const point = ELECTRODE_POINTS[i]
      const channelId = point.channel.id
      const isFocused = channelId === focus
      const rms = overlay.channelRms[channelId] ?? 0
      const activity = Math.min(1, rms / PEAK_RMS)
      const pulse = 0.5 + 0.5 * Math.sin(t * (1.4 + activity * 2.4) + i * 0.9)
      const scale = (isFocused ? 0.075 : 0.052) * (1 + activity * 0.42 + pulse * 0.05)
      const [x, y, z] = point.position

      scratchMatrix.makeScale(scale, scale, scale)
      scratchMatrix.setPosition(x, y, z)
      markerMesh.setMatrixAt(i, scratchMatrix)

      const haloScale = scale * (2.2 + activity * 2.6 + pulse * 0.5)
      scratchMatrix.makeScale(haloScale, haloScale, haloScale)
      scratchMatrix.setPosition(x, y, z)
      haloMesh.setMatrixAt(i, scratchMatrix)

      scratchColor.set(point.channel.color).lerp(band, 0.2 + activity * 0.5)
      if (isFocused) scratchColor.lerp(white, 0.4)
      markerMesh.setColorAt(i, scratchColor)
      haloMesh.setColorAt(i, scratchColor)
    }

    markerMesh.instanceMatrix.needsUpdate = true
    haloMesh.instanceMatrix.needsUpdate = true
    if (markerMesh.instanceColor) markerMesh.instanceColor.needsUpdate = true
    if (haloMesh.instanceColor) haloMesh.instanceColor.needsUpdate = true
  })

  const channelFromEvent = (event: ThreeEvent<MouseEvent>): ChannelId | null => {
    const index = event.instanceId
    if (index === undefined) return null
    return CHANNELS[index]?.id ?? null
  }

  return (
    <group>
      {showSensorVolume ? <SensorEnvelope /> : null}

      {showElectrodes ? (
        <>
          <instancedMesh
            ref={markers}
            args={[undefined, undefined, CHANNELS.length]}
            frustumCulled={false}
            renderOrder={6}
            onClick={(event) => {
              event.stopPropagation()
              const id = channelFromEvent(event)
              if (id) onSelectChannel(id)
            }}
            onPointerOver={(event) => {
              event.stopPropagation()
              const id = channelFromEvent(event)
              if (id) onHoverChannel(id)
            }}
            onPointerOut={(event) => {
              event.stopPropagation()
              onHoverChannel(null)
            }}
          >
            <sphereGeometry args={[1, 20, 20]} />
            <meshStandardMaterial
              roughness={0.28}
              metalness={0.35}
              emissive={COLORS.accentCyan}
              emissiveIntensity={0.5}
              toneMapped={false}
              transparent
              opacity={0.96}
            />
          </instancedMesh>

          <instancedMesh
            ref={halos}
            args={[undefined, undefined, CHANNELS.length]}
            frustumCulled={false}
            renderOrder={5}
          >
            <sphereGeometry args={[1, 14, 14]} />
            <meshBasicMaterial
              transparent
              opacity={0.085}
              blending={AdditiveBlending}
              depthWrite={false}
              toneMapped={false}
            />
          </instancedMesh>

          <ElectrodeLabels focusedChannelId={focusedChannelId} />
        </>
      ) : null}
    </group>
  )
}

/**
 * Channel labels projected from 3D to screen space and written straight to DOM
 * nodes. No React root per label and no per-frame React work.
 */
function ElectrodeLabels({ focusedChannelId }: { focusedChannelId: string | null }) {
  const { camera, size, gl } = useThree()
  const nodes = useRef<HTMLSpanElement[]>([])
  const focusRef = useRef(focusedChannelId)
  focusRef.current = focusedChannelId

  // Create/destroy the label nodes once per mount, outside React's tree.
  useEffect(() => {
    const host = gl.domElement.parentElement
    if (!host) return
    const container = document.createElement('div')
    container.setAttribute('aria-hidden', 'true')
    container.style.cssText =
      'position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:2;'
    host.appendChild(container)

    const created = ELECTRODE_POINTS.map((point) => {
      const span = document.createElement('span')
      span.textContent = point.channel.id
      span.style.cssText =
        'position:absolute;left:0;top:0;transform:translate(-50%,-50%);' +
        'font:500 9px/13px ui-monospace,"Cascadia Mono",Consolas,monospace;' +
        'padding:0 3px;border-radius:3px;border:1px solid rgba(29,40,56,0.9);' +
        'background:rgba(8,13,23,0.6);color:#9fb3c8;white-space:nowrap;' +
        'transition:color 120ms,border-color 120ms,background-color 120ms;'
      container.appendChild(span)
      return span
    })
    nodes.current = created

    return () => {
      container.remove()
      nodes.current = []
    }
  }, [gl])

  useFrame(() => {
    const spans = nodes.current
    if (spans.length === 0) return
    const focus = focusRef.current
    const halfW = size.width / 2
    const halfH = size.height / 2
    for (let i = 0; i < ELECTRODE_POINTS.length; i++) {
      const point = ELECTRODE_POINTS[i]
      const span = spans[i]
      const [x, y, z] = point.position
      scratchVector.set(x * 1.06, y + 0.26, z * 1.06).project(camera)
      const px = scratchVector.x * halfW + halfW
      const py = -scratchVector.y * halfH + halfH
      span.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%,-50%)`
      const isFocused = point.channel.id === focus
      span.style.color = isFocused ? '#ffffff' : '#9fb3c8'
      span.style.borderColor = isFocused ? 'rgba(34,211,238,0.55)' : 'rgba(29,40,56,0.9)'
      span.style.backgroundColor = isFocused ? 'rgba(8,13,23,0.88)' : 'rgba(8,13,23,0.6)'
    }
  })

  return null
}

/**
 * Subtle sensor reference: three faint great-circle rings marking the
 * left-right, anterior-posterior and axial planes of the sensor envelope.
 * Deliberately not a wire sphere - a dense mesh of lines over the cortex hides
 * the anatomy the stage exists to show.
 */
function SensorEnvelope() {
  const rings = useMemo(
    () =>
      [
        [0, 0, 0],
        [Math.PI / 2, 0, 0],
        [0, 0, Math.PI / 2],
      ] as [number, number, number][],
    [],
  )
  const scale: [number, number, number] = [SENSOR_SPACE.rx, SENSOR_SPACE.ry, SENSOR_SPACE.rz]
  return (
    <group position={[0, SENSOR_SPACE.centerY, 0]} renderOrder={1}>
      {rings.map((rotation, i) => (
        <mesh key={i} rotation={rotation} scale={scale}>
          <torusGeometry args={[1, 0.0016, 6, 128]} />
          <meshBasicMaterial color="#2f4a63" transparent opacity={0.5} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
    </group>
  )
}
