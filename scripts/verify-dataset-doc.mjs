/**
 * Verify the factual claims made in DATASET.md against the actual implementation.
 *
 * Documentation that drifts from code is worse than no documentation, so the
 * specific numbers quoted to developers are asserted here.
 *
 * Usage: npx vite-node scripts/verify-dataset-doc.mjs
 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { parseEdf, edfToRecording } from '../src/core/eeg/edf.ts'

const results = []
function check(name, passed, detail) {
  results.push({ name, passed, detail })
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

// ---- 1. DATASET.md claims about file structure ---------------------------
const sample = 'data/eegmmidb/S004/S004R03.edf'
if (existsSync(sample)) {
  const buf = readFileSync(sample)
  const parsed = parseEdf(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
  const { recording } = edfToRecording(parsed, { id: 'S004R03', label: 'S004R03' })

  check('DATASET.md: 64 EEG channels + 1 annotation', parsed.channels.length === 65,
    `${parsed.channels.length} signals`)
  const eeg = recording.channels.filter((c) => !c.isAnnotation)
  check('DATASET.md: 64 EEG channels', eeg.length === 64, `${eeg.length} EEG channels`)
  check('DATASET.md: 160 Hz sampling rate', parsed.sampleRate === 160, `${parsed.sampleRate} Hz`)

  const duration = parsed.sampleCount / parsed.sampleRate
  check('DATASET.md: ~123 s per file', Math.abs(duration - 123) < 3, `${duration.toFixed(1)} s`)

  // R03/R07/R11 have 15 trials (T1/T2, excluding T0 rest markers).
  const taskEvents = parsed.annotations.filter((a) => a.code === 'T1' || a.code === 'T2')
  check('DATASET.md: 15 trials per recording', taskEvents.length === 15, `${taskEvents.length} T1/T2 events`)

  // T1 = right fist, T2 = left fist for unilateral runs.
  const labels = new Set(recording.annotations.map((a) => a.code))
  check('DATASET.md: annotation codes are T0/T1/T2', ['T0', 'T1', 'T2'].every((c) => labels.has(c)),
    [...labels].sort().join(','))
}

// ---- 2. The montage quoted in DATASET.md --------------------------------
// MOTOR_CHANNELS in epochs.py is written in mixed case ("Cp3", "Fc3"); channel
// matching is case-insensitive (normalise_channel). DATASET.md quotes the names
// as they appear in code, so compare case-insensitively.
const epochsSrc = readFileSync('py/nb_eeg/epochs.py', 'utf8')
const montageMatch = epochsSrc.match(/MOTOR_CHANNELS = \[([\s\S]*?)\]/)
const montage = montageMatch ? [...montageMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1].toUpperCase()) : []
const documented = ['C3', 'C4', 'CZ', 'CP3', 'CP4', 'CPZ', 'FC3', 'FC4', 'FCZ', 'C1', 'C2', 'F3', 'F4', 'P3', 'P4']
const montageOk = montage.length === 15 && documented.every((c) => montage.includes(c))
check('DATASET.md: 15-channel motor montage matches epochs.py',
  montageOk,
  montageOk ? montage.join(' ') : `code has ${montage.join(' ')}`)
check('epochs.py: montage normalises case for matching',
  /def normalise_channel/.test(epochsSrc) && /\.upper\(\)/.test(epochsSrc),
  'normalise_channel() upper-cases names before comparison')

// ---- 3. The overlay mapping quoted in DATASET.md -----------------------
// Parse the MONTAGE_FOR_OVERLAY object literal entry by entry, tolerating
// inline trailing comments (`CP4: 'C4', // note`).
const adapterSrc = readFileSync('src/core/eeg/frameAdapter.ts', 'utf8')
const objStart = adapterSrc.indexOf('MONTAGE_FOR_OVERLAY')
const objEnd = adapterSrc.indexOf('}', objStart)
const mapBlock = adapterSrc.slice(objStart, objEnd)
const actualMap = {}
for (const m of mapBlock.matchAll(/([A-Za-z0-9]+)\s*:\s*(?:'([^']+)'|null)\s*,?/g)) {
  actualMap[m[1].toUpperCase()] = m[2] ?? null
}
const expectations = [
  ['C3', 'C3'], ['C1', 'C3'], ['C4', 'C4'], ['C2', 'C4'], ['CP4', 'C4'], ['P4', 'C4'],
  ['CP3', 'P3'], ['P3', 'P3'], ['FC3', 'F3'], ['F3', 'F3'], ['FC4', 'F4'], ['F4', 'F4'],
  ['CZ', null], ['CPZ', null], ['FCZ', null],
]
const mismatches = expectations.filter(([src, dst]) => actualMap[src] !== dst)
check('DATASET.md: overlay mapping table matches frameAdapter.ts',
  mismatches.length === 0,
  mismatches.length === 0
    ? `${expectations.length} entries verified`
    : mismatches.map(([s, d]) => `${s} documented=${d} actual=${actualMap[s]}`).join('; '))

// ---- 4. The experimental result table in DATASET.md --------------------
const baseline = JSON.parse(readFileSync('docs/nb002-baseline-17subjects.json', 'utf8'))
const perSubject = Object.fromEntries(
  baseline.results.crossSessionRunHoldout.perSubject.map((p) => [p.subject, p]),
)
for (const [subject, expectedBa] of [['S004', 0.897], ['S007', 0.800], ['S010', 0.786], ['S003', 0.500]]) {
  const entry = perSubject[subject]
  const actual = entry ? entry.balancedAccuracy.allTrials : NaN
  check(`DATASET.md: ${subject} balanced accuracy ${expectedBa}`,
    Math.abs(actual - expectedBa) < 0.001, `${actual.toFixed(3)}`)
}

// ---- 5. Playback-restart claim ----------------------------------------
const stability = JSON.parse(readFileSync('docs/nb002e-stability-wallclock.json', 'utf8'))
check('DATASET.md: 30-minute run had 0 stalls',
  stability.summary.stalledMinutes === 0, `stalledMinutes=${stability.summary.stalledMinutes}`)
// 30 min of playback over a 123 s file is ~14.6 loops; DATASET.md must not
// understate or overstate that.
const loops = (stability.summary.wallClockMinutes * 60) / 123
check('DATASET.md: loop count stated as ~15 (30 min / 123 s)',
  Math.abs(loops - 15) < 1.5, `${loops.toFixed(1)} loops`)

const failed = results.filter((r) => !r.passed)
console.log(`\n${results.length - failed.length}/${results.length} documentation claims verified`)
process.exit(failed.length === 0 ? 0 : 1)
