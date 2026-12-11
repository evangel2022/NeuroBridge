/**
 * Unified EEG data model — the single contract every data source implements.
 *
 * The point of this module is that the rest of the application must not care
 * where samples came from. A PhysioNet EDF file, a BrainFlow board stream and
 * the built-in generator all normalise into the same shapes:
 *
 *   - `EegRecording`  : an immutable block of samples plus metadata
 *   - `ChannelSpec`   : canonical channel identity (name, unit, position)
 *   - `Annotation`    : time-stamped events (stimulus onsets, markers)
 *   - `EegSourceKind`: provenance, so real / replay / synthetic is never ambiguous
 *
 * Provenance is not decorative. `sourceKind` is carried through processing,
 * classification and visualisation so the UI can state plainly whether a number
 * came from a recorded human or from a generator.
 */

/** Where samples ultimately came from. */
export type EegSourceKind =
  /** A recorded human EEG file (e.g. PhysioNet EDF). */
  | 'recorded'
  /** Replaying a previously recorded file through the live pipeline. */
  | 'replay'
  /** Physically recorded, streamed from hardware via an adapter (not yet wired). */
  | 'device'
  /** Deterministic generator (NB-UI-001 simulation). */
  | 'synthetic'

export interface SourceProvenance {
  kind: EegSourceKind
  /** Human-readable source, e.g. "PhysioNet eegmmidb S001R03". */
  label: string
  /** Dataset or device identifier. */
  dataset?: string
  /** SPDX-style or named licence of the source data, when applicable. */
  license?: string
  /** Citation string required by the data provider. */
  citation?: string
  /** SHA-256 of the originating file, for reproducibility. */
  fileSha256?: string
  /** Subject / participant identifier as provided by the dataset. */
  subject?: string
  /** Session identifier (a file or a device session). */
  session?: string
  /** ISO-8601 timestamp of acquisition, when known. */
  recordedAt?: string
}

/** Canonical physical unit for a signal channel. */
export type SignalUnit = 'uV' | 'mV' | 'V' | 'unknown'

export interface ChannelSpec {
  /** Canonical label, e.g. "C3", "Fp1". Upper-case 10-20 style where possible. */
  name: string
  /**
   * Index within the recording's sample matrix (column order). Kept explicit
   * because EDF channel order differs between files and must not be assumed.
   */
  index: number
  unit: SignalUnit
  /** Scale factor to convert raw values into microvolts. */
  toUvScale: number
  /** True when the channel carries annotated events rather than an EEG signal. */
  isAnnotation: boolean
  /** True when every sample is non-finite or flat; such channels are excluded. */
  invalid: boolean
  /** Physical transducer description from the file header, when present. */
  transducer?: string
  /** Prefilter description from the EDF header, when present. */
  prefilter?: string
  /** 10-20 position if the montage is known. */
  position?: { x: number; y: number; z: number }
}

/** A discrete, time-stamped event (stimulus onset, marker, artifact flag). */
export interface Annotation {
  /** Seconds from the start of the recording. */
  onset: number
  /** Seconds; 0 for instantaneous markers. */
  duration: number
  /** Raw code from the source, e.g. EDF+ "T1" / "T0". */
  code: string
  /** Normalised label, e.g. "left_fist_imagery". */
  label?: string
  /** Free-form description. */
  description?: string
  /** Where the annotation came from. */
  origin: 'file' | 'derived' | 'user'
}

/**
 * A block of EEG samples.
 *
 * `data` is channel-major: `data[channelIndex][sampleIndex]`. This matches what
 * the analysis code wants (per-channel filtering) and avoids transpose copies.
 * Values are in `unit`; use `toMicrovolts()` rather than assuming.
 */
export interface EegRecording {
  id: string
  provenance: SourceProvenance
  /** Sampling rate in Hz. */
  sampleRate: number
  /** Sample count per channel (all channels equal). */
  sampleCount: number
  channels: ChannelSpec[]
  /** Channel-major sample data, already converted to `unit`. */
  data: Float32Array[]
  annotations: Annotation[]
  /** ISO-8601 time of the first sample. */
  startTime: string
  /** Warnings raised during import (e.g. "channel X flat"). */
  warnings: string[]
}

/** Convert a channel into microvolts (no copy when already µV). */
export function channelMicrovolts(recording: EegRecording, channelIndex: number): Float32Array {
  const channel = recording.channels[channelIndex]
  const source = recording.data[channelIndex]
  if (channel.toUvScale === 1) return source
  const out = new Float32Array(source.length)
  const scale = channel.toUvScale
  for (let i = 0; i < source.length; i++) out[i] = source[i] * scale
  return out
}

/** Convert every non-annotation channel to microvolts (new arrays). */
export function toMicrovolts(recording: EegRecording): Float32Array[] {
  return recording.channels.map((channel, i) =>
    channel.isAnnotation ? recording.data[i] : channelMicrovolts(recording, i),
  )
}

/** Duration in seconds. */
export function recordingDuration(recording: EegRecording): number {
  return recording.sampleRate > 0 ? recording.sampleCount / recording.sampleRate : 0
}

/** Channels that carry EEG signal (excludes annotation/status channels). */
export function signalChannels(recording: EegRecording): ChannelSpec[] {
  return recording.channels.filter((c) => !c.isAnnotation)
}

/** Look up a channel by canonical name (case-insensitive). */
export function findChannel(recording: EegRecording, name: string): ChannelSpec | undefined {
  const target = name.trim().toUpperCase()
  return recording.channels.find((c) => c.name.toUpperCase() === target)
}

/**
 * Slice a recording to [startSec, endSec). Used for epoching and for replaying
 * a window without copying the whole file.
 */
export function sliceRecording(
  recording: EegRecording,
  startSec: number,
  endSec: number,
): EegRecording {
  const start = Math.max(0, Math.floor(startSec * recording.sampleRate))
  const end = Math.min(recording.sampleCount, Math.ceil(endSec * recording.sampleRate))
  const count = Math.max(0, end - start)
  const data = recording.data.map((channel) => channel.slice(start, end))
  const annotations = recording.annotations
    .filter((a) => a.onset >= startSec && a.onset < endSec)
    .map((a) => ({ ...a, onset: a.onset - startSec }))
  return {
    ...recording,
    id: `${recording.id}@${startSec.toFixed(3)}-${endSec.toFixed(3)}`,
    sampleCount: count,
    data,
    annotations,
    startTime: new Date(
      new Date(recording.startTime).getTime() + startSec * 1000,
    ).toISOString(),
  }
}

/**
 * Human-readable provenance sentence for the UI.
 * Never returns text that could be mistaken for a clinical claim.
 */
export function describeProvenance(provenance: SourceProvenance): string {
  switch (provenance.kind) {
    case 'recorded':
      return `Recorded human EEG · ${provenance.dataset ?? provenance.label}`
    case 'replay':
      return `Replay of recorded EEG · ${provenance.label}`
    case 'device':
      return `Live device stream · ${provenance.label}`
    case 'synthetic':
      return `Synthetic generator · ${provenance.label}`
  }
}

/** True when the data originates from a real recording (recorded, replay, device). */
export function isRealRecording(provenance: SourceProvenance): boolean {
  return provenance.kind === 'recorded' || provenance.kind === 'replay' || provenance.kind === 'device'
}
