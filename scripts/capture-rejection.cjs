/**
 * Capture the rejection ("Uncertain") UI state.
 *
 * Opens S003R03 with an artificially high margin threshold so the decoder
 * rejects, proving the low-confidence path renders correctly rather than
 * silently asserting a label.
 *
 * Usage: node scripts/capture-rejection.cjs [port]
 */
const path = require('node:path')

const PORT = Number(process.argv[2] || 9339)
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const { chromium } = require('playwright-core')
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const page = browser.contexts()[0].pages()[0]

  await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
  await sleep(3000)

  // Open S003R03 with an elevated rejection threshold via the bridge.
  const opened = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__
    try {
      const r = await invoke('eeg_open', {
        subject: 'S003',
        run: 'R03',
        model: null,
        reject_below: 40.0,
      })
      return { ok: true, recordingId: r.metadata.recordingId }
    } catch (e) {
      return { ok: false, error: String(e) }
    }
  })
  console.log('open with reject_below:', JSON.stringify(opened))
  if (!opened.ok) throw new Error('failed to open S003R03')

  // Reload through the UI so the controller reflects the new recording.
  const load = page.getByRole('button', { name: /Load recording/i }).first()
  if (await load.count()) {
    await page.selectOption('select[aria-label="EEG subject"]', 'S003').catch(() => {})
    await sleep(500)
    await load.click()
    await sleep(4000)
  }
  const play = page.getByRole('button', { name: 'Play', exact: true }).first()
  if (await play.count()) {
    await play.click()
    await sleep(9000)
  }

  const body = await page.evaluate(() => document.body.innerText)
  console.log('shows Uncertain:', body.includes('Uncertain'))
  console.log('shows rejected reason:', body.includes('margin'))

  const sections = await page.$$('main section')
  for (const section of sections) {
    const heading = await section.$('header h2').catch(() => null)
    if (!heading) continue
    if ((await heading.innerText()).trim() !== 'BCI classification') continue
    await section.scrollIntoViewIfNeeded()
    await sleep(500)
    await section.screenshot({ path: path.join(OUT, '26-panel-rejection.png') })
    console.log('captured rejection panel')
    break
  }

  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
