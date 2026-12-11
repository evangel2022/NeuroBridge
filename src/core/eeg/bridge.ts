/**
 * Typed client for the EEG sidecar exposed by the Tauri backend.
 *
 * The whole point of this module is that the UI never talks to Python directly
 * and never blocks on it: every call returns a Promise, and the caller renders a
 * status while it is in flight. If the app is running in a plain browser (no
 * Tauri), calls reject with a clear `EegBridgeUnavailableError` so the UI can
 * show an honest "desktop app required" state instead of pretending.
 *
 * Data contract mirrors `py/nb_eeg/replay.py::ReplayFrame.to_dict()`.
 */

import type { BandId } from '@/core/sim/bands'

export interface EegProvenance {
  kind: 'recorded' | 'replay' | 'device' | 'synthetic'
  label: string
  dataset?: string
  license?: string
  citation?: string
  subject?: string
  session?: string
  recordedAt?: string
}

export interface EegChannelFeature {
  name: string
  bandUv2: Record<BandId, number>
  totalUv2: number
  relative: Record<BandId, number>
}

export interface EegClassification {
  task: string
  label: string
  margin: number
  confidence: number
  rejected: boolean
  reason: string
  probabilities: Record<string, number>
  modelVersion: string
  subject: string
  session: string
  trialOnset: number | null
}

export interface EegReplayFrame {
  index: number
  timeSeconds: number
  windowStartSeconds: number
  windowEndSeconds: number
  sampleIndex: number
  recordingId: string
  sourceKind: string
  provenance: EegProvenance
  sampleRate: number
  channels: EegChannelFeature[]
  bandMean: Record<BandId, number>
  peakFreq: number
  classification: EegClassification | null
}

export interface EegReplayMetadata {
  recordingId: string
  subject: string
  run: string
  sampleRate: number
  durationSeconds: number
  sourceChannels: number
  overlayChannels: string[]
  annotations: number
  trials: number
  frameCount: number
  frameRate: number
  windowSeconds: number
  filterSeconds: number
  artifactCount: number
  preprocess: Record<string, unknown>
  model: { path: string | null; version: string; loaded: boolean }
  provenance: EegProvenance
  mappingNote: string
}

export interface EegRecordingEntry {
  subject: string
  runs: string[]
  model: string | null
}

export interface EegCatalog {
  dataset: Record<string, string>
  availability: { files: number; subjects: string[]; runs: string[]; totalBytes: number }
  recordings: EegRecordingEntry[]
  models: Record<string, string>
}

export interface EegBenchmark {
  recordingId: string
  openMs: number
  frames: number
  meanMs: number
  p50Ms: number
  p95Ms: number
  p99Ms: number
  maxMs: number
  achievableFps: number
}

export class EegBridgeUnavailableError extends Error {
  constructor() {
    super(
      'The EEG processing service is only available in the NeuroBridge Studio desktop app (Tauri).',
    )
    this.name = 'EegBridgeUnavailableError'
  }
}

/** True when running inside the Tauri shell. */
export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isDesktopApp()) throw new EegBridgeUnavailableError()
  const { invoke: tauriInvoke } = await import('@tauri-apps/api/core')
  // `eeg_*` commands return a payload object; the Rust side has already verified
  // `ok: true` and dropped the envelope.
  return (await tauriInvoke(command, args)) as T
}

export const eegBridge = {
  isAvailable: isDesktopApp,

  listRecordings(): Promise<EegCatalog> {
    return invoke<EegCatalog>('eeg_list_recordings')
  },

  open(subject: string, run: string, model?: string, rejectBelow?: number): Promise<{ metadata: EegReplayMetadata }> {
    // Tauri 2 expects JS camelCase argument names and maps them onto the Rust
    // command's snake_case parameters. Sending `reject_below` here is silently
    // ignored, leaving the option at its default — which cost an hour of
    // debugging once, hence this comment.
    return invoke<{ metadata: EegReplayMetadata }>('eeg_open', {
      subject,
      run,
      model,
      rejectBelow: rejectBelow ?? null,
    })
  },

  frame(index: number): Promise<{ frame: EegReplayFrame; latencyMs: number }> {
    return invoke<{ frame: EegReplayFrame; latencyMs: number }>('eeg_frame', { index })
  },

  frames(start: number, count: number, step = 1): Promise<{ frames: EegReplayFrame[]; latencyMs: number }> {
    return invoke<{ frames: EegReplayFrame[]; latencyMs: number }>('eeg_frames', { start, count, step })
  },

  classify(
    subject: string,
    run: string,
  ): Promise<{ predictions: (EegClassification & { onset: number; trueCode: string })[]; count: number; model: string }> {
    return invoke('eeg_classify', { subject, run })
  },

  benchmark(subject: string, run: string, frames = 300): Promise<EegBenchmark> {
    return invoke<EegBenchmark>('eeg_benchmark', { subject, run, frames })
  },

  status(): Promise<{ running: boolean; python: string; uptimeSeconds: number; repoRoot: string }> {
    return invoke('eeg_status')
  },

  shutdown(): Promise<{ stopped: boolean }> {
    return invoke('eeg_shutdown')
  },
}
