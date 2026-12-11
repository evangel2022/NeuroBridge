import { describe, expect, it } from 'vitest'

/**
 * Regression tests for UI rendering defects found in the packaged app.
 *
 * Both defects these cover were invisible to the existing test suite:
 *   1. Literal `` `r`n `` escape sequences rendered as visible text at the bottom
 *      of the BrainTwin right rail, because a PowerShell-generated edit wrote the
 *      escape sequence into JSX as literal characters instead of real newlines.
 *   2. The right-rail panels had to appear in a specific order after that edit.
 *
 * These scan the SOURCE for the residue class rather than mocking a renderer:
 * the components depend on the Tauri bridge and WebGL, so a full DOM mount is not
 * practical in a unit test. The live rendered-DOM check lives in
 * `scripts/verify-ui-text.cjs`, which drives the real packaged application —
 * that is the authoritative check, and it runs as part of release verification.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'

const SRC = join(__dirname, '..')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      walk(full, out)
    } else if (['.ts', '.tsx', '.css', '.json'].includes(extname(full))) {
      out.push(full)
    }
  }
  return out
}

describe('UI source hygiene', () => {
  const files = walk(SRC)

  it('contains no literal PowerShell escape sequences', () => {
    // The exact sequences that leaked into JSX. A backtick followed by `r`&`n`
    // or `n` is always an accident in TypeScript/TSX.
    //
    // This file is excluded from its own scan: it necessarily contains the
    // sequence in comments and in the regex used to detect it.
    const self = __filename
    const offenders: string[] = []
    for (const file of files) {
      if (file === self) continue
      const text = readFileSync(file, 'utf8')
      const lines = text.split('\n')
      lines.forEach((line, index) => {
        if (/`r`n|`n`n|`t`t/.test(line)) {
          offenders.push(`${file}:${index + 1}`)
        }
      })
    }
    expect(offenders).toEqual([])
  })

  it('contains no stray single-letter JSX text nodes', () => {
    // A JSX text node whose entire content is one or two letters is almost
    // certainly a mangled escape. Ignore legitimate short content such as
    // Greek band letters handled via {BANDS.map(...)} expressions.
    const suspicious: string[] = []
    for (const file of files) {
      if (!file.endsWith('.tsx')) continue
      const text = readFileSync(file, 'utf8')
      const lines = text.split('\n')
      lines.forEach((line, index) => {
        // `>` followed by 1-2 word chars, then only whitespace and end-of-line.
        if (/>\s{0,3}[A-Za-z]{1,2}\s*$/.test(line)) {
          // Exclude ternaries, comparisons, generics, and closing tags.
          if (/=>|<\/|\/>|<[A-Z]|\?\s|:/.test(line)) return
          suspicious.push(`${file}:${index + 1}: ${line.trim()}`)
        }
      })
    }
    expect(suspicious).toEqual([])
  })
})

describe('BrainTwin right-rail panel order', () => {
  const source = readFileSync(join(SRC, 'pages', 'BrainTwinPage.tsx'), 'utf8')

  it('renders the data, classification and band panels in order', () => {
    const replay = source.indexOf('<ReplayPanel')
    const classification = source.indexOf('<ClassificationPanel')
    const bandValues = source.indexOf('<BandValuesPanel')

    expect(replay).toBeGreaterThan(-1)
    expect(classification).toBeGreaterThan(-1)
    expect(bandValues).toBeGreaterThan(-1)

    // Required order: data source -> classification -> band power.
    expect(replay).toBeLessThan(classification)
    expect(classification).toBeLessThan(bandValues)
  })

  it('places the activity overlay panel after the band panel', () => {
    const bandValues = source.indexOf('<BandValuesPanel')
    const overlay = source.indexOf('title="Activity overlay"')
    const electrodes = source.indexOf('title="Electrodes"')

    expect(overlay).toBeGreaterThan(bandValues)
    // Electrodes panel follows the overlay (it is where the marker toggles live).
    expect(electrodes).toBeGreaterThan(overlay)
  })

  it('wires the selected band into the band panel', () => {
    expect(source).toMatch(/<BandValuesPanel\s+selectedBand=\{ui\.selectedBand\}/)
  })
})
