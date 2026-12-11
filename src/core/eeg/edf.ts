/**
 * EDF / EDF+ reader.
 *
 * Implemented in-house rather than pulled from a dependency, because:
 *  - the EDF+ spec is compact and fully documented;
 *  - it keeps the desktop bundle free of a native/WASM parser;
 *  - byte-level control is needed to surface header anomalies honestly (which
 *    is half of what this module is for).
 *
 * Reference: Kemp, B. et al. (2003) "European data format 'plus' (EDF+), an EDF
 * alike standard format for the exchange of physiological data."
 * Clinical Neurophysiology 114(9):1755-1761.
 *
 * Layout recap
 * ------------
 *   Header fixed part : 256 bytes
 *      8  version
 *      80 patient identification
 *      80 recording identification
 *      8  start date (dd.mm.yy)
 *      8  start time (hh.mm.ss)
 *      8  header size in bytes
 *      44 reserved (EDF+ uses "EDF+C" / "EDF+D" here)
 *      8  number of data records (-1 if unknown)
 *      8  duration of a data record, seconds
 *      4  number of signals (ns)
 *   Per-signal header (ns blocks of 104 bytes each):
 *      label, transducer, physical dimension, physical min, physical max,
 *      digital min, digital max, prefiltering, samples per data record, reserved
 *
 * Values are stored as little-endian 16-bit integers and must be scaled:
 *   physical = (digital - digMin) * (physMax - physMin) / (digMax - digMin) + physMin
 *
 * EDF+ annotation channel: each data record's samples are grouped into
 * TALs (time-stamped annotation lists) beginning with "+<onset>[.<frac>]<0x14><0x14>"
 * followed by "<duration><0x14><text><0x14>".
 */

import type { Annotation, ChannelSpec, EegRecording, SignalUnit } from './types'

const HEADER_FIXED = 256
const SIGNAL_HEADER = 256

export interface EdfHeader {
  version: string
  patientId: string
  recordingId: string
  startTime: Date
  headerBytes: number
  /** Reserved field; "EDF+C" or "EDF+D" for EDF+, empty for classic EDF. */
  reserved: string
  recordCount: number
  recordDuration: number
  signalCount: number
  isPlus: boolean
  isContinuous: boolean
}

export interface EdfChannelHeader {
  label: string
  transducer: string
  unitRaw: string
  unit: SignalUnit
  physicalMin: number
  physicalMax: number
  digitalMin: number
  digitalMax: number
  prefilter: string
  samplesPerRecord: number
  reserved: string
}

export interface EdfParseResult {
  header: EdfHeader
  channels: EdfChannelHeader[]
  /** Channel-major physical values, EDF order. */
  data: Float32Array[]
  annotations: Annotation[]
  sampleRate: number
  sampleCount: number
  warnings: string[]
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = ''
  for (let i = 0; i < length; i++) {
    const code = view.getUint8(offset + i)
    if (code === 0) break
    out += String.fromCharCode(code)
  }
  return out.trim()
}

function readNumber(view: DataView, offset: number, length: number, fallback = 0): number {
  const text = readAscii(view, offset, length).replace(/,/g, '.')
  if (text === '') return fallback
  const value = Number(text)
  return Number.isFinite(value) ? value : fallback
}

function parseUnit(raw: string): SignalUnit {
  const unit = raw.trim().toLowerCase()
  // EDF uses the micro sign (U+00B5) or 'u' for microvolts.
  if (unit === 'uv' || unit === 'µv' || unit === '\u00b5v') return 'uV'
  if (unit === 'mv') return 'mV'
  if (unit === 'v') return 'V'
  return 'unknown'
}

function unitToMicrovoltScale(unit: SignalUnit): number {
  switch (unit) {
    case 'V':
      return 1e6
    case 'mV':
      return 1e3
    case 'uV':
      return 1
    default:
      // Unknown unit: EDF EEG is conventionally microvolts, but we do not
      // invent a conversion. Scale 1 with a recorded warning.
      return 1
  }
}

function parseStartTime(dateText: string, timeText: string): Date {
  // "dd.mm.yy" and "hh.mm.ss"
  const [dd, mm, yy] = dateText.split('.').map((v) => Number(v))
  const [hh, mi, ss] = timeText.split('.').map((v) => Number(v))
  if (!Number.isFinite(dd) || !Number.isFinite(mm) || !Number.isFinite(yy)) {
    return new Date(0)
  }
  // Two-digit year: EDF spec says yy; interpret 85-99 as 19xx, else 20xx.
  const year = yy >= 85 ? 1900 + yy : 2000 + yy
  return new Date(Date.UTC(year, mm - 1, dd, hh || 0, mi || 0, ss || 0))
}

/** Build the TAL byte stream from raw annotation sample codes. */
function buildAnnotationStream(codes: readonly number[], bytesPerSample: 1 | 2): string {
  let out = ''
  for (const code of codes) {
    if (code === 0) {
      // Preserve NULs: they terminate TALs.
      out += '\u0000'
      if (bytesPerSample === 2) out += '\u0000'
      continue
    }
    out += String.fromCharCode(code & 0xff)
    if (bytesPerSample === 2) out += String.fromCharCode((code >> 8) & 0xff)
  }
  return out
}

/**
 * Parse the EDF+ 'EDF Annotations' signal.
 *
 * Per the EDF+ specification (edfplus.info §2.2.2) a TAL is:
 *
 *     Onset [0x15 Duration] 0x14 <annotation> 0x14 ... 0x00
 *
 *  - `0x15` (called "byte21" in the spec) separates Onset from Duration,
 *  - `0x14` ("byte20") separates fields, and
 *  - a NUL byte (`0x00`) ends the TAL, padding the remainder of the record.
 *
 * The crucial detail — and the reason a per-record parser silently loses
 * events — is that BCI2000 packs a data record's bytes tightly, and the
 * time-keeping TAL and the event TAL of one record are separated by a NUL while
 * unused bytes are also NUL. Parsing therefore operates on the concatenated
 * byte stream of all records and splits on NUL, which reproduces pyedflib's
 * output exactly (verified on S001R03: 30 annotations, T0/T1/T2).
 *
 * The first TAL of each record is the mandatory time-keeping annotation
 * (empty text); those are skipped rather than emitted as events.
 */
function parseAnnotationStream(stream: string, warnings: string[]): Annotation[] {
  const SEP = '\u0014'
  const DUR = '\u0015'
  const out: Annotation[] = []

  // NUL-terminated TALs, flattened across records.
  for (const tal of stream.split('\u0000')) {
    const text = tal.replace(/\u0000+$/g, '')
    if (text.length === 0) continue
    if (text[0] !== '+' && text[0] !== '-') continue

    const fields = text.split(SEP)
    const stamp = fields[0]

    let onsetText: string
    let duration = 0
    if (stamp.includes(DUR)) {
      const [on, du] = stamp.split(DUR)
      onsetText = on
      duration = Number(du) || 0
    } else {
      onsetText = stamp
    }

    const onset = Number(onsetText)
    if (!Number.isFinite(onset)) {
      if (onsetText.trim() !== '') warnings.push(`Unparseable EDF+ onset "${onsetText.trim()}"`)
      continue
    }

    // Everything after the timestamp field is one or more annotations.
    const annotations = fields.slice(1).filter((f) => f.length > 0)
    if (annotations.length === 0) continue // time-keeping annotation

    for (const code of annotations) {
      out.push({ onset, duration, code, origin: 'file' })
    }
  }
  return out
}

/**
 * Classify annotation channels.
 *
 * EDF+ reserves the label "EDF Annotations" (case-insensitive) for the
 * time-stamped annotation channel. Some writers also use "EDF_Annotations" or
 * "Annotations". Channel count therefore differs from the physiological channel
 * count by the number of annotation channels, which is why this must be checked
 * by label rather than assumed.
 */
function isAnnotationChannel(label: string): boolean {
  const upper = label.toUpperCase().replace(/[\s_]/g, ' ')
  return upper === 'EDF ANNOTATIONS' || upper === 'EDF ANNOTATIONS ' || upper === 'ANNOTATIONS' || upper === 'ANNOTATION'
}

/**
 * Parse an EDF or EDF+ file from an ArrayBuffer.
 *
 * Throws only for structurally invalid files; recoverable issues (unknown
 * units, flat channels, truncated tail) are reported in `warnings`.
 */
export function parseEdf(buffer: ArrayBuffer): EdfParseResult {
  const warnings: string[] = []
  const view = new DataView(buffer)

  if (buffer.byteLength < HEADER_FIXED) {
    throw new Error(`EDF header truncated: ${buffer.byteLength} bytes, need at least ${HEADER_FIXED}`)
  }

  const version = readAscii(view, 0, 8)
  const patientId = readAscii(view, 8, 80)
  const recordingId = readAscii(view, 88, 80)
  const startDate = readAscii(view, 168, 8)
  const startTimeText = readAscii(view, 176, 8)
  const headerBytes = readNumber(view, 184, 8, HEADER_FIXED)
  const reserved = readAscii(view, 192, 44)
  const recordCount = readNumber(view, 236, 8, -1)
  const recordDuration = readNumber(view, 244, 8, 1)
  const signalCount = readNumber(view, 252, 4, 0)

  if (signalCount <= 0) throw new Error('EDF file declares no signals')
  if (headerBytes < HEADER_FIXED + signalCount * SIGNAL_HEADER) {
    warnings.push(`Header size ${headerBytes} is smaller than ${signalCount} signal headers require`)
  }
  const isPlus = reserved.startsWith('EDF+')
  const isContinuous = reserved.startsWith('EDF+C')
  if (recordDuration <= 0) throw new Error('EDF record duration must be positive')

  // Per-signal headers are stored FIELD-BY-FIELD across all signals, not as one
  // contiguous 256-byte block per signal. The layout after the fixed header is:
  //
  //   label[ns]  transducer[ns]  dimension[ns]  phys_min[ns] ... samples[ns]
  //
  // Each field has a fixed width and repeats ns times. Getting this wrong
  // silently produces zero sample counts, so it is spelled out explicitly.
  const fieldLayout: Array<{ key: string; offset: number; width: number }> = []
  let cursor = HEADER_FIXED
  const addField = (key: string, width: number) => {
    fieldLayout.push({ key, offset: cursor, width })
    cursor += width * signalCount
  }
  addField('label', 16)
  addField('transducer', 80)
  addField('unitRaw', 8)
  addField('physicalMin', 8)
  addField('physicalMax', 8)
  addField('digitalMin', 8)
  addField('digitalMax', 8)
  addField('prefilter', 80)
  addField('samplesPerRecord', 8)
  addField('reserved', 32)

  const fieldOffset = (key: string) => fieldLayout.find((f) => f.key === key)!.offset
  const fieldAt = (key: string, signal: number): number => fieldOffset(key) + signal * (fieldLayout.find((f) => f.key === key)!.width)

  const channels: EdfChannelHeader[] = []
  let samplesTotal = 0
  for (let s = 0; s < signalCount; s++) {
    const label = readAscii(view, fieldAt('label', s), 16)
    const transducer = readAscii(view, fieldAt('transducer', s), 80)
    const unitRaw = readAscii(view, fieldAt('unitRaw', s), 8)
    const physicalMin = readNumber(view, fieldAt('physicalMin', s), 8)
    const physicalMax = readNumber(view, fieldAt('physicalMax', s), 8)
    const digitalMin = readNumber(view, fieldAt('digitalMin', s), 8)
    const digitalMax = readNumber(view, fieldAt('digitalMax', s), 8)
    const prefilter = readAscii(view, fieldAt('prefilter', s), 80)
    const samplesPerRecord = readNumber(view, fieldAt('samplesPerRecord', s), 8, 0)
    const reservedField = readAscii(view, fieldAt('reserved', s), 32)

    channels.push({
      label,
      transducer,
      unitRaw,
      unit: parseUnit(unitRaw),
      physicalMin,
      physicalMax,
      digitalMin,
      digitalMax,
      prefilter,
      samplesPerRecord,
      reserved: reservedField,
    })
    samplesTotal += samplesPerRecord
  }

  // Sample rate: all channels of one record share the record duration.
  const first = channels[0]
  if (!first.samplesPerRecord) throw new Error('EDF channel declares zero samples per record')
  const sampleRate = first.samplesPerRecord / recordDuration
  for (const channel of channels) {
    const rate = channel.samplesPerRecord / recordDuration
    if (Math.abs(rate - sampleRate) > 1e-6) {
      warnings.push(
        `Mixed sample rates detected: "${channel.label}" is ${rate} Hz vs ${sampleRate} Hz`,
      )
    }
  }

  const recordBytes = samplesTotal * 2
  const dataStart = headerBytes > 0 ? headerBytes : HEADER_FIXED + signalCount * SIGNAL_HEADER
  const available = buffer.byteLength - dataStart
  let records = Math.floor(available / recordBytes)
  if (recordCount > 0 && records > recordCount) records = recordCount
  if (recordCount > 0 && records < recordCount) {
    warnings.push(`File truncated: ${records} of ${recordCount} data records present`)
  }
  if (records <= 0) throw new Error('EDF file contains no complete data records')

  const samplesPerChannel = records * first.samplesPerRecord
  const data: Float32Array[] = channels.map(() => new Float32Array(samplesPerChannel))
  const annotations: Annotation[] = []

  // Pre-compute scaling per channel.
  const scale: number[] = []
  const offset: number[] = []
  for (const channel of channels) {
    const digitalSpan = channel.digitalMax - channel.digitalMin
    const physSpan = channel.physicalMax - channel.physicalMin
    if (digitalSpan === 0) {
      warnings.push(`Channel "${channel.label}" has a zero digital span; treated as flat`)
      scale.push(0)
      offset.push(channel.physicalMin)
    } else {
      scale.push(physSpan / digitalSpan)
      offset.push(channel.physicalMin - channel.digitalMin * (physSpan / digitalSpan))
    }
  }

  let recordCursor = dataStart
  const scratch = new Int16Array(Math.max(1, ...channels.map((c) => c.samplesPerRecord)))
  // The 'EDF Annotations' signal is decoded as one continuous byte stream across
  // all records: a TAL may be split so that its time-keeping part lands in one
  // record's tail and its event part at the next record's start.
  //
  // Two packings exist in the wild:
  //   * one character per 16-bit sample, and
  //   * two characters per sample, low byte first (what BCI2000 writes).
  // Both are decoded and the stream that parses into valid TALs wins, which is
  // deterministic and needs no per-writer special case.
  const rawAnnotationCodes: number[] = []

  for (let r = 0; r < records; r++) {
    for (let s = 0; s < signalCount; s++) {
      const channel = channels[s]
      const n = channel.samplesPerRecord
      const target = data[s]
      const base = r * channel.samplesPerRecord
      for (let i = 0; i < n; i++) {
        const raw = view.getInt16(recordCursor + i * 2, true)
        scratch[i] = raw
        target[base + i] = raw * scale[s] + offset[s]
      }
      recordCursor += n * 2

      if (isAnnotationChannel(channel.label)) {
        const span = channel.digitalMax - channel.digitalMin
        const physSpan = channel.physicalMax - channel.physicalMin
        const codes: number[] = []
        for (let i = 0; i < n; i++) {
          const value =
            span === 0 ? 0 : ((scratch[i] - channel.digitalMin) * physSpan) / span + channel.physicalMin
          codes.push(Math.round(value))
        }
        rawAnnotationCodes.push(...codes)
      }
    }
  }

  if (rawAnnotationCodes.length > 0) {
    // Try one-character-per-sample first, then two-characters-per-sample.
    // The packing that yields more genuine annotations wins.
    const single = buildAnnotationStream(rawAnnotationCodes, 1)
    const double = buildAnnotationStream(rawAnnotationCodes, 2)
    const singleEvents = parseAnnotationStream(single, []).length
    const doubleEvents = parseAnnotationStream(double, []).length
    const useDouble = doubleEvents > singleEvents
    const chosen = useDouble ? double : single
    if (useDouble) {
      warnings.push('EDF annotation channel stores two characters per 16-bit sample')
    }
    annotations.push(...parseAnnotationStream(chosen, warnings))
  }

  // Time-keeping annotations (empty text) are already skipped by the parser;
  // sort so downstream code can assume chronological order.
  annotations.sort((a, b) => a.onset - b.onset)

  const startTime = parseStartTime(startDate, startTimeText)

  return {
    header: {
      version,
      patientId,
      recordingId,
      startTime,
      headerBytes: dataStart,
      reserved,
      recordCount,
      recordDuration,
      signalCount,
      isPlus,
      isContinuous,
    },
    channels,
    data,
    annotations,
    sampleRate,
    sampleCount: samplesPerChannel,
    warnings,
  }
}

/** Convert a parsed EDF into the unified recording model. */
export function edfToRecording(  parsed: EdfParseResult,
  options: {
    id: string
    label: string
    fileSha256?: string
    dataset?: string
    license?: string
    citation?: string
    sourceKind?: 'recorded' | 'replay'
    /** 10-20 positions keyed by channel name, when the montage is known. */
    positions?: Record<string, { x: number; y: number; z: number }>
    /** Map raw channel labels to canonical names. */
    rename?: Record<string, string>
  },
): { recording: EegRecording; warnings: string[] } {
  const warnings = [...parsed.warnings]
  const channels: ChannelSpec[] = []
  const data: Float32Array[] = []

  for (let i = 0; i < parsed.channels.length; i++) {
    const raw = parsed.channels[i]
    const annotation = isAnnotationChannel(raw.label)
    // Some writers emit "Fc5." / "C3 " with trailing punctuation or padding.
    // Canonicalising here keeps matching reliable across files.
    const canonical = options.rename?.[raw.label] ?? raw.label
    const name = canonical
      .trim()
      .replace(/\.+$/, '')
      .toUpperCase()

    let unit = raw.unit
    if (unit === 'unknown' && !annotation) {
      warnings.push(`Channel "${raw.label}" declares unit "${raw.unitRaw}"; treated as µV without conversion`)
    }

    const values = parsed.data[i]
    let invalid = annotation
    if (!annotation) {
      let finite = 0
      let min = Infinity
      let max = -Infinity
      // Sample the channel rather than scanning every value on huge files.
      const step = Math.max(1, Math.floor(values.length / 20000))
      for (let k = 0; k < values.length; k += step) {
        const v = values[k]
        if (Number.isFinite(v)) {
          finite++
          if (v < min) min = v
          if (v > max) max = v
        }
      }
      if (finite === 0) {
        invalid = true
        warnings.push(`Channel "${raw.label}" contains no finite samples; excluded`)
      } else if (max - min === 0) {
        invalid = true
        warnings.push(`Channel "${raw.label}" is flat (constant ${min}); excluded`)
      }
    }

    const position = options.positions?.[name]
    channels.push({
      name,
      index: i,
      unit,
      toUvScale: unitToMicrovoltScale(unit),
      isAnnotation: annotation,
      invalid,
      transducer: raw.transducer || undefined,
      prefilter: raw.prefilter || undefined,
      ...(position ? { position } : {}),
    })
    data.push(values)
  }

  const subjectMatch = /(?:^|[: ])S(\d{3})(?:\s|$)/i.exec(parsed.header.patientId)
  const subject = subjectMatch ? `S${subjectMatch[1]}` : parsed.header.patientId || undefined

  const recording: EegRecording = {
    id: options.id,
    provenance: {
      kind: options.sourceKind ?? 'recorded',
      label: options.label,
      dataset: options.dataset,
      license: options.license,
      citation: options.citation,
      fileSha256: options.fileSha256,
      subject,
      session: options.id,
      recordedAt: parsed.header.startTime.toISOString(),
    },
    sampleRate: parsed.sampleRate,
    sampleCount: parsed.sampleCount,
    channels,
    data,
    annotations: parsed.annotations,
    startTime: parsed.header.startTime.toISOString(),
    warnings,
  }

  return { recording, warnings }
}
