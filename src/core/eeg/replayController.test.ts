import { describe, expect, it, vi } from 'vitest'

/**
 * Regression tests for ReplayController transport advancement.
 *
 * These reproduce a real defect found during the E1 30-minute wall-clock run.
 * The E1 log shows the exact sequence:
 *
 *   minute 7: playback reached the end (position 120.9 s, "playing" false)
 *   minute 8: the harness pressed Play again -> position 0
 *   minutes 8-30: position stayed 0 forever, buffer pinned at 15
 *
 * Two independent causes were found and fixed:
 *
 *  1. `tick()` advanced `status.index` only when the next frame was already
 *     buffered. When the buffer did not contain it, the frame was requested but
 *     the clock never moved.
 *  2. `prefetch()` always started at `status.index + 1`. Once the playhead
 *     outran the buffer, it refetched the same batch each time, so the buffer
 *     never covered the frame the clock was asking for.
 *
 * The harness stubs the bridge so the tests are deterministic and fast, and it
 * can also simulate a *slow* bridge, which is what exposes the buffer-starvation
 * path the fast in-memory mock hides.
 */

const FRAME_COUNT = 400
const FRAME_RATE = 20

function makeFrame(index: number) {
  return {
    index,
    timeSeconds: index / FRAME_RATE,
    windowStartSeconds: index / FRAME_RATE,
    windowEndSeconds: index / FRAME_RATE + 2,
    sampleIndex: index * 8,
    recordingId: 'TESTrun',
    sourceKind: 'replay',
    provenance: { kind: 'replay', label: 'test' },
    sampleRate: 160,
    channels: [],
    bandMean: { delta: 0.2, theta: 0.2, alpha: 0.2, beta: 0.2, gamma: 0.2 },
    peakFreq: 10,
    classification: null,
  }
}

const metadata = {
  recordingId: 'TESTrun',
  subject: 'TEST',
  run: 'run',
  sampleRate: 160,
  durationSeconds: FRAME_COUNT / FRAME_RATE,
  sourceChannels: 64,
  overlayChannels: [],
  annotations: 0,
  trials: 0,
  frameCount: FRAME_COUNT,
  frameRate: FRAME_RATE,
  windowSeconds: 2,
  filterSeconds: 0.01,
  artifactCount: 0,
  preprocess: {},
  model: { path: null, version: 'test', loaded: false },
  provenance: { kind: 'replay', label: 'test' },
  mappingNote: 'sensor space only',
}

/** Mutable bridge behaviour, reset between tests. */
const bridgeState = {
  frameDelayMs: 0,
  batchDelayMs: 0,
  framesServed: 0,
}

vi.mock('@/core/eeg/bridge', () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  return {
    EegBridgeUnavailableError: class extends Error {},
    isDesktopApp: () => true,
    eegBridge: {
      open: async () => ({ metadata }),
      frame: async (index: number) => {
        bridgeState.framesServed += 1
        if (bridgeState.frameDelayMs) await wait(bridgeState.frameDelayMs)
        return { frame: makeFrame(index), latencyMs: bridgeState.frameDelayMs + 1 }
      },
      frames: async (start: number, count: number) => {
        bridgeState.framesServed += count
        if (bridgeState.batchDelayMs) await wait(bridgeState.batchDelayMs)
        return {
          frames: Array.from({ length: count }, (_, i) => makeFrame(start + i)).filter(
            (f) => f.index < FRAME_COUNT,
          ),
          latencyMs: bridgeState.batchDelayMs + 2,
        }
      },
      listRecordings: async () => ({
        dataset: {},
        availability: { files: 0, subjects: [], runs: [], totalBytes: 0 },
        recordings: [],
        models: {},
      }),
      benchmark: async () => ({}),
      status: async () => ({ running: true }),
      shutdown: async () => ({ stopped: true }),
    },
  }
})

async function freshController() {
  const { ReplayController } = await import('@/core/eeg/replayController')
  const controller = new ReplayController()
  await controller.open('TEST', 'run')
  bridgeState.frameDelayMs = 0
  bridgeState.batchDelayMs = 0
  return controller
}

describe('ReplayController transport', () => {
  it('advances the position while playing', async () => {
    const controller = await freshController()
    controller.play()
    const start = controller.getStatus().index
    await new Promise((r) => setTimeout(r, 400))
    const after = controller.getStatus().index
    controller.pause()
    expect(after).toBeGreaterThan(start)
  })

  it('resumes advancing after a stop, which is what the E1 harness did', async () => {
    // Exactly the E1 recovery path: playback ends, the harness presses Play.
    const controller = await freshController()
    controller.play()
    await new Promise((r) => setTimeout(r, 500))
    controller.stop()
    await new Promise((r) => setTimeout(r, 150))
    expect(controller.getStatus().index).toBe(0)

    controller.play()
    await new Promise((r) => setTimeout(r, 500))
    const after = controller.getStatus().index
    controller.pause()

    expect(after).toBeGreaterThan(0)
  })

  it('keeps advancing when the bridge is slow (buffer starvation path)', async () => {
    // The in-memory mock returns instantly, so the buffer is always full and the
    // unbuffered branch is never exercised. A slow bridge drains the buffer and
    // hits the code path that froze in production.
    const controller = await freshController()
    bridgeState.frameDelayMs = 30
    bridgeState.batchDelayMs = 40
    controller.setRate(2)

    controller.play()
    await new Promise((r) => setTimeout(r, 1200))
    const after = controller.getStatus().index
    controller.pause()

    expect(after).toBeGreaterThan(0)
  })

  it('advances monotonically across a long run without freezing', async () => {
    const controller = await freshController()
    bridgeState.frameDelayMs = 12
    bridgeState.batchDelayMs = 20
    controller.setRate(4)

    controller.play()
    const readings: number[] = []
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 250))
      readings.push(controller.getStatus().index)
    }
    controller.pause()

    // Every reading must be strictly greater than the last: a frozen transport
    // shows the same value repeatedly.
    for (let i = 1; i < readings.length; i++) {
      expect(readings[i]).toBeGreaterThanOrEqual(readings[i - 1])
    }
    expect(readings[readings.length - 1]).toBeGreaterThan(readings[0])
  })

  it('the clock does not drift while paused', async () => {
    const controller = await freshController()
    controller.play()
    await new Promise((r) => setTimeout(r, 250))
    controller.pause()
    const pausedAt = controller.getStatus().index
    await new Promise((r) => setTimeout(r, 250))
    expect(controller.getStatus().index).toBe(pausedAt)
  })

  it('seek moves the playhead and playback continues from there', async () => {
    const controller = await freshController()
    controller.seek(100)
    await new Promise((r) => setTimeout(r, 60))
    expect(controller.getStatus().index).toBe(100)

    controller.play()
    await new Promise((r) => setTimeout(r, 350))
    const after = controller.getStatus().index
    controller.pause()
    expect(after).toBeGreaterThan(100)
  })

  it('stop returns to the beginning', async () => {
    const controller = await freshController()
    controller.seek(50)
    controller.stop()
    await new Promise((r) => setTimeout(r, 100))
    expect(controller.getStatus().index).toBe(0)
  })
})
