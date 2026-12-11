/**
 * The eight-channel montage used by the Visual MVP.
 *
 * Positions are physical electrode locations on a simplified 10–20 layout in
 * *sensor space*, expressed in decibel-like scalp coordinates:
 *
 *   x : -1 (left ear) … +1 (right ear)
 *   y : +1 (nasion) … -1 (inion)
 *   z :  0 (scalp plane) … 1 (vertex)
 *
 * These coordinates drive the electrode markers and the illustrative sensor
 * overlay only. They are NOT source localisation: nothing in this app infers
 * cortical generators from the signals.
 */

export const CHANNEL_IDS = ['Fp1', 'Fp2', 'F3', 'F4', 'C3', 'C4', 'P3', 'O1'] as const
export type ChannelId = (typeof CHANNEL_IDS)[number]

export type AnatomicalPosition = 'Frontal' | 'Central' | 'Parietal' | 'Occipital'

export interface ChannelDefinition {
  id: ChannelId
  index: number
  /** Long anatomical name shown in the Electrode Explorer. */
  label: string
  side: 'Left' | 'Right'
  position: AnatomicalPosition
  /** Sensor-space coordinates in [-1, 1]. */
  x: number
  y: number
  z: number
  /** Reference impedance shown in the explorer, in kΩ (synthetic). */
  impedance: number
  /** Signal identity colour, cycled per channel for waveform separation. */
  color: string
  /** Which anatomical lobe the illustrative overlay lights for this channel. */
  overlayStructures: readonly string[]
}

const WAVEFORM_COLORS = [
  '#22d3ee',
  '#5eead4',
  '#a78bfa',
  '#67e8f9',
  '#2dd4bf',
  '#c4b5fd',
  '#38bdf8',
  '#818cf8',
] as const

export const CHANNELS: readonly ChannelDefinition[] = [
  {
    id: 'Fp1',
    index: 0,
    label: 'Frontopolar 1',
    side: 'Left',
    position: 'Frontal',
    x: -0.31,
    y: 0.92,
    z: 0.24,
    impedance: 3.4,
    color: WAVEFORM_COLORS[0],
    overlayStructures: ['left-frontal'],
  },
  {
    id: 'Fp2',
    index: 1,
    label: 'Frontopolar 2',
    side: 'Right',
    position: 'Frontal',
    x: 0.31,
    y: 0.92,
    z: 0.24,
    impedance: 3.9,
    color: WAVEFORM_COLORS[1],
    overlayStructures: ['right-frontal'],
  },
  {
    id: 'F3',
    index: 2,
    label: 'Frontal 3',
    side: 'Left',
    position: 'Frontal',
    x: -0.58,
    y: 0.64,
    z: 0.5,
    impedance: 2.8,
    color: WAVEFORM_COLORS[2],
    overlayStructures: ['left-frontal'],
  },
  {
    id: 'F4',
    index: 3,
    label: 'Frontal 4',
    side: 'Right',
    position: 'Frontal',
    x: 0.58,
    y: 0.64,
    z: 0.5,
    impedance: 3.1,
    color: WAVEFORM_COLORS[3],
    overlayStructures: ['right-frontal'],
  },
  {
    id: 'C3',
    index: 4,
    label: 'Central 3',
    side: 'Left',
    position: 'Central',
    x: -0.82,
    y: 0.0,
    z: 0.57,
    impedance: 2.6,
    color: WAVEFORM_COLORS[4],
    overlayStructures: ['left-parietal'],
  },
  {
    id: 'C4',
    index: 5,
    label: 'Central 4',
    side: 'Right',
    position: 'Central',
    x: 0.82,
    y: 0.0,
    z: 0.57,
    impedance: 2.9,
    color: WAVEFORM_COLORS[5],
    overlayStructures: ['right-parietal'],
  },
  {
    id: 'P3',
    index: 6,
    label: 'Parietal 3',
    side: 'Left',
    position: 'Parietal',
    x: -0.62,
    y: -0.6,
    z: 0.5,
    impedance: 3.6,
    color: WAVEFORM_COLORS[6],
    overlayStructures: ['left-parietal'],
  },
  {
    id: 'O1',
    index: 7,
    label: 'Occipital 1',
    side: 'Left',
    position: 'Occipital',
    x: -0.3,
    y: -0.95,
    z: 0.2,
    impedance: 4.2,
    color: WAVEFORM_COLORS[7],
    overlayStructures: ['left-occipital'],
  },
] as const

export const CHANNEL_BY_ID: Record<ChannelId, ChannelDefinition> = Object.fromEntries(
  CHANNELS.map((c) => [c.id, c]),
) as Record<ChannelId, ChannelDefinition>

export const CHANNEL_INDEX: Record<ChannelId, number> = Object.fromEntries(
  CHANNELS.map((c) => [c.id, c.index]),
) as Record<ChannelId, number>

/**
 * Region weights: how strongly each band is expressed at each sensor.
 * Alpha is strongest over occipital electrodes, beta over central/frontal,
 * delta/theta more frontal — a conventional qualitative pattern.
 */
export const REGION_BAND_WEIGHTS: Record<
  AnatomicalPosition,
  Record<'delta' | 'theta' | 'alpha' | 'beta' | 'gamma', number>
> = {
  Frontal: { delta: 1.25, theta: 1.2, alpha: 0.8, beta: 1.15, gamma: 1.0 },
  Central: { delta: 1.0, theta: 1.0, alpha: 1.05, beta: 1.3, gamma: 0.9 },
  Parietal: { delta: 0.9, theta: 0.95, alpha: 1.3, beta: 1.05, gamma: 1.05 },
  Occipital: { delta: 0.75, theta: 0.85, alpha: 1.45, beta: 0.85, gamma: 1.1 },
}
