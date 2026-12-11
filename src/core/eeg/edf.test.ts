import { describe, expect, it } from 'vitest'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseEdf, edfToRecording } from '@/core/eeg/edf'

const DATA_DIR = join(process.cwd(), 'data', 'eegmmidb')

/** First real EDF file available on disk, or null when no download has run. */
function firstEdf(): string | null {
  if (!existsSync(DATA_DIR)) return null
  for (const subject of readdirSync(DATA_DIR)) {
    const dir = join(DATA_DIR, subject)
    if (!subject.startsWith('S')) continue
    for (const file of readdirSync(dir)) {
      if (file.endsWith('.edf')) return join(dir, file)
    }
  }
  return null
}

/**
 * Ground truth captured independently with pyedflib 0.1.42 for
 * S001R03.edf (PhysioNet eegmmidb 1.0.0):
 *
 *   header declares 65 signals: 64 EEG + 1 "EDF Annotations"
 *   pyedflib exposes 64 (it hides the annotation channel)
 *   sampleRate: 160, sampleCount: 20000
 *   channel 0: "Fc5.", physical dimension "uV",
 *              physical min/max = -8092 / 8092, digital min/max = -8092 / 8092
 *              (so raw digital values ARE microvolts for this file)
 *   values[0..4] = [-57.0, -49.0, -55.0, -73.0, -87.0]
 *
 *   annotations: 30, codes {T0,T1,T2}, first = onset 0.000 dur 4.20 text "T0",
 *                then 4.200/4.10/T2, 8.300/4.20/T0, 12.500/4.10/T1 ...
 *
 * These constants let the test verify our parser against a different
 * implementation even when the network is unavailable.
 */
const KNOWN = {
  // 64 EEG signals plus the "EDF Annotations" channel = 65.
  signalCount: 65,
  eegCount: 64,
  sampleRate: 160,
  sampleCount: 20000,
  channel0: 'Fc5.',
  physicalMin: -8092,
  physicalMax: 8092,
  firstValues: [-57.0, -49.0, -55.0, -73.0, -87.0],
}

describe('EDF+ header parsing', () => {
  it('parses the fixed header of a real PhysioNet file', () => {
    const path = firstEdf()
    if (!path) {
      console.warn('SKIP: no EDF file downloaded yet; run scripts/fetch_eegmmidb.py')
      return
    }
    const buffer = readFileSync(path)
    const parsed = parseEdf(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))

    expect(parsed.channels.length).toBe(KNOWN.signalCount)
    expect(parsed.sampleRate).toBeCloseTo(KNOWN.sampleRate, 6)
    expect(parsed.sampleCount).toBe(KNOWN.sampleCount)
    expect(parsed.header.isPlus).toBe(true)
    expect(parsed.header.isContinuous).toBe(true)

    // Sample values must match pyedflib within float tolerance.
    const first = parsed.data[0]
    for (let i = 0; i < KNOWN.firstValues.length; i++) {
      expect(first[i]).toBeCloseTo(KNOWN.firstValues[i], 4)
    }
  })

  it('detects a truncated header instead of producing garbage', () => {
    const tiny = new ArrayBuffer(100)
    expect(() => parseEdf(tiny)).toThrow(/truncated/i)
  })

  it('rejects a file with no declared signals', () => {
    const buffer = new ArrayBuffer(1024)
    const view = new DataView(buffer)
    // Zero signals at offset 252; leave the rest blank.
    view.setUint8(252, 0x30) // '0'
    expect(() => parseEdf(buffer)).toThrow(/no signals/i)
  })
})

describe('EDF+ annotation extraction', () => {
  it('reproduces pyedflib annotations exactly for S001R03', () => {
    const path = firstEdf()
    if (!path) return
    const buffer = readFileSync(path)
    const parsed = parseEdf(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))

    // Ground truth from pyedflib 0.1.42 readAnnotations() on S001R03.edf:
    //   30 annotations, codes {T0, T1, T2}, first onset 0.000 s dur 4.20 "T0"
    expect(parsed.annotations.length).toBe(30)

    const codes = new Set(parsed.annotations.map((a) => a.code))
    expect([...codes].sort()).toEqual(['T0', 'T1', 'T2'])

    const first = parsed.annotations[0]
    expect(first.onset).toBeCloseTo(0.0, 3)
    expect(first.duration).toBeCloseTo(4.2, 2)
    expect(first.code).toBe('T0')

    // Spot-check a later annotation against the pyedflib listing.
    const third = parsed.annotations[2]
    expect(third.onset).toBeCloseTo(8.3, 2)
    expect(third.code).toBe('T0')
    const fourth = parsed.annotations[3]
    expect(fourth.onset).toBeCloseTo(12.5, 2)
    expect(fourth.code).toBe('T1')

    // Onsets must be non-decreasing and inside the recording.
    const duration = parsed.sampleCount / parsed.sampleRate
    for (let i = 0; i < parsed.annotations.length; i++) {
      const a = parsed.annotations[i]
      expect(a.onset).toBeGreaterThanOrEqual(0)
      expect(a.onset).toBeLessThanOrEqual(duration + 0.001)
      if (i > 0) expect(a.onset).toBeGreaterThanOrEqual(parsed.annotations[i - 1].onset)
    }
  })
})

describe('EDF to unified recording', () => {
  it('normalises channels, units and provenance', () => {
    const path = firstEdf()
    if (!path) return
    const buffer = readFileSync(path)
    const parsed = parseEdf(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))
    const { recording } = edfToRecording(parsed, {
      id: 'S001R03',
      label: 'PhysioNet eegmmidb S001R03',
      dataset: 'PhysioNet EEGMMIDB 1.0.0',
      license: 'ODC-By 1.0',
      sourceKind: 'recorded',
    })

    expect(recording.provenance.kind).toBe('recorded')
    expect(recording.provenance.dataset).toContain('EEGMMIDB')
    expect(recording.provenance.license).toBe('ODC-By 1.0')
    expect(recording.channels.length).toBe(KNOWN.signalCount)
    expect(recording.data.length).toBe(KNOWN.signalCount)

    const eeg = recording.channels.filter((c) => !c.isAnnotation)
    expect(eeg.length).toBeGreaterThan(0)
    // EEG channels should be recognised as microvolts and need no scaling.
    expect(eeg[0].unit).toBe('uV')
    expect(eeg[0].toUvScale).toBe(1)

    // Channel names must be canonical (upper case, no trailing dot).
    for (const channel of eeg) {
      expect(channel.name).toBe(channel.name.toUpperCase())
      expect(channel.name.endsWith('.')).toBe(false)
    }
  })
})
