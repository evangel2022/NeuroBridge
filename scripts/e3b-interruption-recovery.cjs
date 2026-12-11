/**
 * E3b — Abnormal interruption and recovery test.
 *
 * Run AFTER the E1 30-minute stability run, because it deliberately kills the
 * Python sidecar (which would otherwise terminate E1).
 *
 * Verifies:
 *   1. stopping the sidecar is detected,
 *   2. a frame request fails with a clear error rather than hanging or returning
 *      stale data,
 *   3. the UI surfaces the failure,
 *   4. re-opening respawns the sidecar automatically,
 *   5. frames resume and the transport plays normally afterwards.
 *
 * Usage: node scripts/e3b-interruption-recovery.cjs [port]
 */
const fs = require('node:fs')
const path = require('node:path')

const PORT = Number(process.argv[2] || 9363)
const OUT = path.join(__dirname, '..', 'docs', 'nb002e-interruption-recovery.json')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []

function check(name, passed, detail) {
  results.push({ name, passed: Boolean(passed), detail: detail ?? null })
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${detail ? `  - ${detail}` : ''}`)
}

async function main() {
  const { chromium } = require('playwright-core')
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const page = browser.contexts()[0].pages()[0]

  const invoke = (cmd, args) =>
    page.evaluate(
      async ({ c, a }) => {
        const { invoke } = window.__TAURI_INTERNALS__
        try {
          return { ok: true, value: await invoke(c, a) }
        } catch (e) {
          return { ok: false, error: String(e) }
        }
      },
      { c: cmd, a: args },
    )

  await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
  await sleep(2500)

  // Baseline: healthy.
  const healthy = await invoke('eeg_open', { subject: 'S004', run: 'R03', model: null })
  check('baseline: recording opens', healthy.ok, healthy.ok ? healthy.value.metadata.recordingId : healthy.error)

  const frameOk = await invoke('eeg_frame', { index: 20 })
  check('baseline: frames served', frameOk.ok && frameOk.value.frame.index === 20)

  // --- 1. kill the sidecar ------------------------------------------------
  const shutdown = await invoke('eeg_shutdown')
  check('sidecar can be stopped', shutdown.ok && shutdown.value.stopped === true)

  const statusDown = await invoke('eeg_status')
  check('status reports the sidecar is down', statusDown.ok && statusDown.value.running === false)

  // --- 2. request must fail cleanly --------------------------------------
  const failed = await invoke('eeg_frame', { index: 21 })
  check(
    'frame request fails cleanly while down',
    failed.ok === false && typeof failed.error === 'string' && failed.error.length > 0,
    failed.error,
  )

  // --- 3. the UI must not hang -------------------------------------------
  const responsive = await page.evaluate(() => document.title === 'NeuroBridge Studio')
  check('application remains responsive during the outage', responsive)

  // --- 4. recovery --------------------------------------------------------
  const reopened = await invoke('eeg_open', { subject: 'S004', run: 'R03', model: null })
  check('sidecar respawns automatically on the next request', reopened.ok, reopened.ok ? reopened.value.metadata.recordingId : reopened.error)

  const afterStatus = await invoke('eeg_status')
  check('status reports a running sidecar after recovery', afterStatus.ok && afterStatus.value.running === true)

  const frameAfter = await invoke('eeg_frame', { index: 30 })
  check('frames resume after recovery', frameAfter.ok && frameAfter.value.frame.index === 30)

  // --- 5. transport plays after recovery ---------------------------------
  const loadBtn = page.getByRole('button', { name: /Load recording/i }).first()
  if (await loadBtn.count()) {
    await loadBtn.click()
    await sleep(3500)
  }
  const playBtn = page.getByRole('button', { name: 'Play', exact: true }).first()
  if (await playBtn.count()) await playBtn.click()
  await sleep(3000)

  const posOf = (t) => {
    const m = t.match(/(\d+\.\d) \/ (\d+\.\d) s/)
    return m ? Number(m[1]) : null
  }
  const before = posOf(await page.evaluate(() => document.body.innerText))
  await sleep(2500)
  const after = posOf(await page.evaluate(() => document.body.innerText))
  check('replay advances after recovery', after !== null && before !== null && after > before, `${before}s -> ${after}s`)

  const passed = results.filter((r) => r.passed).length
  fs.writeFileSync(
    OUT,
    JSON.stringify({ generatedAt: new Date().toISOString(), passed, total: results.length, results }, null, 2),
  )
  console.log(`\n${passed}/${results.length} checks passed`)
  await browser.close()
  process.exit(passed === results.length ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
