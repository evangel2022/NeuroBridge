/**
 * R7 — Acceptance test of the packaged Release Candidate.
 *
 * Launches nothing (the caller starts the app); verifies through CDP that the
 * packaged build:
 *   - starts and renders,
 *   - sees its own Python service,
 *   - reports an honest, actionable state when the dataset is absent,
 *   - replays correctly when data IS present,
 *   - has no console errors.
 *
 * Usage: node scripts/verify-rc-package.cjs [port]
 */
const fs = require('node:fs')
const path = require('node:path')

const PORT = Number(process.argv[2] || 9480)
const OUT = path.join(__dirname, '..', 'docs', 'r7-rc-verification.json')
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

  check('packaged app window opens', (await page.title()) === 'NeuroBridge Studio', await page.title())

  const info = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__
    try {
      return { ok: true, value: await invoke('app_info') }
    } catch (e) {
      return { ok: false, error: String(e) }
    }
  })
  check('app_info responds', info.ok, info.ok ? JSON.stringify(info.value).slice(0, 120) : info.error)

  // The Python service must be reachable from the packaged build.
  const catalog = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__
    try {
      const r = await invoke('eeg_list_recordings')
      return { ok: true, recordings: r.recordings.length, models: Object.keys(r.models).length }
    } catch (e) {
      return { ok: false, error: String(e) }
    }
  })
  // Reaching the service at all is the pass condition; recordings may legitimately
  // be zero because the release package ships no dataset.
  check(
    'Python EEG service reachable from the package',
    catalog.ok,
    catalog.ok ? `${catalog.recordings} recordings, ${catalog.models} models` : catalog.error,
  )

  await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
  await sleep(3000)
  let body = await page.evaluate(() => document.body.innerText)
  check('BrainTwin page renders', /BrainTwin|Anatomy/i.test(body))

  if (catalog.recordings === 0) {
    check(
      'fresh install shows actionable empty state',
      /No EEG recordings found/.test(body) && /fetch_eegmmidb\.py/.test(body),
      'explains how to fetch data instead of showing empty dropdowns',
    )
  } else {
    // Data present: verify a real replay end to end.
    const opened = await page.evaluate(async () => {
      const { invoke } = window.__TAURI_INTERNALS__
      try {
        const r = await invoke('eeg_open', { subject: 'S004', run: 'R03', model: null })
        return { ok: true, recording: r.metadata.recordingId, model: r.metadata.model.version }
      } catch (e) {
        return { ok: false, error: String(e) }
      }
    })
    check('recording opens through the packaged service', opened.ok, opened.ok ? opened.recording : opened.error)

    const frame = await page.evaluate(async () => {
      const { invoke } = window.__TAURI_INTERNALS__
      try {
        const f = await invoke('eeg_frame', { index: 104 })
        return {
          ok: true,
          index: f.frame.index,
          bands: f.frame.bandMean ? Object.keys(f.frame.bandMean).length : 0,
          label: f.frame.classification ? f.frame.classification.label : null,
        }
      } catch (e) {
        return { ok: false, error: String(e) }
      }
    })
    check('frames are produced with five bands', frame.ok && frame.bands === 5,
      frame.ok ? `frame ${frame.index}, ${frame.bands} bands, label=${frame.label}` : frame.error)
  }

  // Every page still works (NB-UI-001 regression).
  const pages = ['Dashboard', 'Signal Lab', 'Frequency', 'Electrodes', 'Experiments', 'Settings', 'BrainTwin Studio']
  let pageFailures = 0
  for (const p of pages) {
    await page.locator('nav[aria-label="Primary"] button').filter({ hasText: new RegExp(`^${p}$`) }).first().click()
    await sleep(1400)
    const text = await page.evaluate(() => document.body.innerText)
    if (text.length < 100) pageFailures += 1
  }
  check('all seven pages render', pageFailures === 0, `${pages.length - pageFailures}/${pages.length}`)

  check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '))

  const passed = results.filter((r) => r.passed).length
  fs.writeFileSync(
    OUT,
    JSON.stringify(
      { generatedAt: new Date().toISOString(), port: PORT, passed, total: results.length, results, consoleErrors: errors },
      null,
      2,
    ),
  )
  console.log(`\n${passed}/${results.length} checks passed`)
  await browser.close()
  process.exit(passed === results.length ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
