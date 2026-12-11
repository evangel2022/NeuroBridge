/**
 * Electrode layout projection for the anatomical model.
 *
 * The bundled BodyParts3D mesh is an anatomical brain (cerebrum + cerebellum +
 * brainstem), not a scalp. Placing 10-20 electrode labels on a brain surface
 * would be anatomically wrong, so the markers sit on a faint *sensor-space*
 * ellipsoid that envelops the brain: the classic "helmet" convention of EEG
 * visualisation. The overlay is explicitly labelled as illustrative sensor space
 * in the UI.
 *
 * Model scale: the brain spans roughly x ±1.39, y ±1.66, z ±1.80 units, so the
 * envelope is sized just outside that with a small margin.
 */

import { CHANNELS, type ChannelDefinition } from './channels'

/** Half-extents of the sensor ellipsoid in model units. */
export const SENSOR_SPACE = {
  rx: 1.78,
  ry: 2.02,
  rz: 2.22,
  centerY: -0.02,
} as const

export interface ElectrodePoint {
  channel: ChannelDefinition
  /** Model-space position of the marker on the sensor ellipsoid. */
  position: [number, number, number]
  /** Outward unit normal, used to orient the marker. */
  normal: [number, number, number]
}

/**
 * Project a channel's (x, y, z) scanner coordinates onto the sensor ellipsoid.
 *
 * Coordinates are cast into a direction vector (anterior = +Z, superior = +Y)
 * and normalised onto the ellipsoid surface. This keeps front/back and
 * left/right relationships exact while placing every marker outside the brain.
 */
export function projectElectrode(x: number, y: number, z: number): [number, number, number] {
  const dx = x * 0.96
  const dy = y * 0.72 + z * 0.48
  const dz = -y * 0.6 + z * 0.8
  const len = Math.hypot(dx, dy, dz) || 1
  const nx = dx / len
  const ny = dy / len
  const nz = dz / len
  return [nx * SENSOR_SPACE.rx, SENSOR_SPACE.centerY + ny * SENSOR_SPACE.ry, nz * SENSOR_SPACE.rz]
}

export const ELECTRODE_POINTS: readonly ElectrodePoint[] = CHANNELS.map((channel) => {
  const position = projectElectrode(channel.x, channel.y, channel.z)
  const len = Math.hypot(position[0], position[1] - SENSOR_SPACE.centerY, position[2]) || 1
  const normal: [number, number, number] = [
    position[0] / len,
    (position[1] - SENSOR_SPACE.centerY) / len,
    position[2] / len,
  ]
  return { channel, position, normal }
})

export const ELECTRODE_POINT_BY_ID = Object.fromEntries(
  ELECTRODE_POINTS.map((p) => [p.channel.id, p]),
) as Record<string, ElectrodePoint>
