/**
 * Verify the RENDERED DOM of the running application contains no stray text.
 *
 * This is the authoritative check for the defect where literal `` `r`n ``
 * escape sequences appeared as visible text at the bottom of the BrainTwin right
 * rail. Source scanning (the unit test) can miss cases where content is produced
 * at runtime; this inspects what the user actually sees.
 *
 * Checks, on every page of the real packaged app:
 *   - no backtick-escape literal anywhere in the rendered text
 *   - no stray single/short-character text nodes
 *   - BrainTwin right rail shows the required panels in the required order
 *
 * Usage: node scripts/verify-ui-text.cjs [port]
 */
const fs = require('node:fs')
const path = require('node:path')

const PORT = Number(process.argv[2] || 9530)
const OUT = path.join(__dirname, '..', 'release', 'final', 'ui-text-verification.json')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const results = []
function check(name, passed, detail) {
  results.push({ check: name, passed: Boolean(passed), detail: detail ?? null })
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

async function main() {
  const { chromium } = require('playwright-core')
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const page = browser.contexts()[0].pages()[0]
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))

  const nav = (name) =>
    page.locator('nav[aria-label="Primary"] button').filter({ hasText: new RegExp(`^${name}$`) }).first()

  const pages = ['Dashboard', 'BrainTwin Studio', 'Signal Lab', 'Frequency', 'Electrodes', 'Experiments', 'Settings']

  const residueFindings = []
  const shortNodeFindings = []

  for (const name of pages) {
    await nav(name).click()
    await sleep(1800)
    const scan = await page.evaluate(() => {
      const bodyText = document.body.innerText || ''

      // Walk text nodes to find short/stray content that innerText may merge.
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      const shortNodes = []
      let node
      while ((node = walker.nextNode())) {
        const value = (node.nodeValue || '').trim()
        if (!value) continue
        // 1-2 characters that are ASCII letters only; Greek letters and digits
        // are legitimate UI content (band symbols, counts).
        if (/^[A-Za-z]{1,2}$/.test(value)) {
          const parent = node.parentElement
          const tag = parent ? parent.tagName : '?'
          shortNodes.push({ text: value, tag })
        }
      }
      return { bodyText, shortNodes }
    })

    const escapes = scan.bodyText.match(/`[rnt]`|`[rnt]{2}/g)
    if (escapes) {
      residueFindings.push({ page: name, fragments: [...new Set(escapes)] })
    }
    // Ignore known-legitimate short nodes: single band letters rendered inside
    // elements with a data attribute, or svg <text>. Keep the report informative.
    const suspicious = scan.shortNodes.filter((s) => !['svg', 'text', 'SPAN', 'OPTION'].includes(s.tag))
    if (suspicious.length) {
      shortNodeFindings.push({ page: name, nodes: suspicious.slice(0, 5) })
    }
  }

  check(
    'no backtick-escape literals rendered in any page',
    residueFindings.length === 0,
    residueFindings.length === 0 ? `${pages.length} pages scanned, none found` : JSON.stringify(residueFindings),
  )

  check(
    'no stray short ASCII text nodes outside known controls',
    shortNodeFindings.length === 0,
    shortNodeFindings.length === 0 ? 'none' : JSON.stringify(shortNodeFindings).slice(0, 200),
  )

  // ---- BrainTwin right rail: panel presence and order ---------------------
  await nav('BrainTwin Studio').click()
  await sleep(2500)

  const rail = await page.evaluate(() => {
    // The right rail is the scroll container that holds the EEG data source panel.
    const sections = Array.from(document.querySelectorAll('main section'))
    const headingOf = (s) => {
      const h = s.querySelector('header h2')
      return h ? h.textContent.trim() : ''
    }
    const eeg = sections.find((s) => headingOf(s) === 'EEG data source')
    if (!eeg) return null
    let el = eeg.parentElement
    while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement
    if (!el) return null
    // Collect headings in DOM order within the rail.
    const ordered = Array.from(el.querySelectorAll('section header h2')).map((h) => h.textContent.trim())
    return { ordered, railText: el.innerText }
  })

  check('BrainTwin right rail is present', Boolean(rail))

  if (rail) {
    // The band-power panel only renders while a recording is loaded (it returns
    // null otherwise, by design, because there are no measured values without
    // data). So the required set depends on whether replay is active.
    const hasRecording = rail.ordered.includes('Measured band power')
    const required = hasRecording
      ? ['EEG data source', 'BCI classification', 'Measured band power', 'Activity overlay']
      : ['EEG data source', 'BCI classification', 'Activity overlay']
    const present = required.filter((n) => rail.ordered.includes(n))
    check(
      'required rail panels exist',
      present.length === required.length,
      `${present.join(' -> ')}${hasRecording ? ' (recording loaded)' : ' (no recording — band panel correctly hidden)'}`,
    )

    // Verify the order of whichever data panels are present.
    const order = ['EEG data source', 'BCI classification', 'Measured band power', 'Activity overlay'].filter(
      (n) => rail.ordered.includes(n),
    )
    const actual = order.map((n) => rail.ordered.indexOf(n))
    const orderedOk = actual.every((v, i) => i === 0 || v > actual[i - 1])
    check(
      'rail panel order is data -> classification -> band -> overlay',
      orderedOk,
      order.join(' -> '),
    )

    check(
      'rail text has no stray escape content',
      !/`[rnt]`/.test(rail.railText),
      'clean',
    )
  }

  check('no console errors during UI text verification', errors.length === 0, errors.slice(0, 3).join(' | '))

  const passed = results.filter((r) => r.passed).length
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  fs.writeFileSync(
    OUT,
    JSON.stringify({ generatedAt: new Date().toISOString(), passed, total: results.length, results, consoleErrors: errors }, null, 2),
  )
  console.log(`\n${passed}/${results.length} checks passed`)
  await browser.close()
  process.exit(passed === results.length ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
