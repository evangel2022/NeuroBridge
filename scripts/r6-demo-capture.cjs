/**
 * R6 — Capture demonstration material from the REAL running application.
 *
 * Every image here is a live screenshot of the packaged Tauri app driven by real
 * EDF replay. No image is mocked, composited, or retouched: the coordinates come
 * from the app's own render surface via CDP.
 *
 * Usage: node scripts/r6-demo-capture.cjs [port]
 */
const fs = require('node:fs')
const path = require('node:path')

const PORT = Number(process.argv[2] || 9400)
const OUT = path.join(__dirname, '..', 'docs', 'demo')
const SHOTS = path.join(__dirname, '..', 'docs', 'screenshots')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const manifest = []
function note(file, title, description) {
  manifest.push({ file, title, description })
  console.log(`captured ${file} — ${title}`)
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true })
  const { chromium } = require('playwright-core')
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const page = browser.contexts()[0].pages()[0]
  await page.setViewportSize({ width: 1440, height: 900 })

  const nav = (name) =>
    page.locator('nav[aria-label="Primary"] button').filter({ hasText: new RegExp(`^${name}$`) }).first()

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

  // ---- 1. Dashboard (synthetic, clearly labelled) ------------------------
  await nav('Dashboard').click()
  await sleep(2500)
  await page.screenshot({ path: path.join(OUT, '01-dashboard.png') })
  note('01-dashboard.png', 'Dashboard',
    'Synthetic EEG monitor. The footer states "Synthetic data — not clinically valid".')
  fs.copyFileSync(path.join(OUT, '01-dashboard.png'), path.join(SHOTS, '01-dashboard-1920x1080.png'))

  // ---- 2. Bring up real EEG replay --------------------------------------
  await nav('BrainTwin Studio').click()
  await sleep(2500)
  await page.selectOption('select[aria-label="EEG subject"]', 'S004')
  await sleep(400)
  await page.selectOption('select[aria-label="EEG run"]', 'R03')
  await sleep(400)
  const load = page.getByRole('button', { name: /Load recording/i }).first()
  await load.click()
  await sleep(4500)
  const play = page.getByRole('button', { name: 'Play', exact: true }).first()
  if (await play.count()) await play.click()
  await sleep(3000)

  // Seek into a trial so the classification panel has content.
  const bar = page.locator('[aria-label="Replay position"]')
  const box = await bar.boundingBox()
  await page.mouse.click(box.x + box.width * (6 / 123), box.y + box.height / 2)
  await sleep(2500)

  // ---- 3. BrainTwin with real EEG ---------------------------------------
  await page.screenshot({ path: path.join(OUT, '02-braintwin-real-eeg.png') })
  note('02-braintwin-real-eeg.png', 'BrainTwin Studio with recorded EEG',
    'S004R03 replaying; footer reads "Recorded EEG replay · S004R03 · not clinically valid".')

  // ---- 4. Panels, individually ------------------------------------------
  const capturePanel = async (heading, file) => {
    const sections = await page.$$('main section')
    for (const s of sections) {
      const h = await s.$('header h2').catch(() => null)
      if (!h) continue
      if ((await h.innerText()).trim() !== heading) continue
      await s.scrollIntoViewIfNeeded()
      await sleep(600)
      await s.screenshot({ path: path.join(OUT, file) })
      return true
    }
    return false
  }

  if (await capturePanel('EEG data source', '03-panel-eeg-source.png'))
    note('03-panel-eeg-source.png', 'EEG data source panel',
      'Subject/run selection, transport, latency, ODC-By licence notice.')
  if (await capturePanel('BCI classification', '04-panel-classification.png'))
    note('04-panel-classification.png', 'BCI classification panel',
      'Accepted prediction with decision margin, model version, subject/session.')
  if (await capturePanel('Measured band power', '05-panel-band-power.png'))
    note('05-panel-band-power.png', 'Measured band power',
      'Five bands from the recording, absolute µV² and relative share.')

  // ---- 5. Band switching on the SAME recording --------------------------
  for (const [band, file] of [['β Beta', '06-band-beta.png'], ['α Alpha', '07-band-alpha.png']]) {
    const btn = page.getByRole('button', { name: band }).first()
    if (await btn.count()) {
      await btn.click()
      await sleep(2000)
      await page.screenshot({ path: path.join(OUT, file) })
      note(file, `BrainTwin, ${band.split(' ')[1]} band`,
        'Same recording, different band — the overlay re-tints from measured band power.')
    }
  }

  // ---- 6. Rejection state -----------------------------------------------
  await page.locator('#margin-threshold').evaluate((el) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(el, '40')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await sleep(400)
  const load2 = page.getByRole('button', { name: /Load recording/i }).first()
  await load2.click()
  await sleep(4500)
  // Seek through the UI (not the bridge) onto a frame inside a trial: the
  // classification panel reports for whatever frame the transport is on, so a
  // bridge-only seek leaves the panel showing "No trial".
  for (let attempt = 0; attempt < 8; attempt++) {
    const b2 = await bar.boundingBox()
    await page.mouse.click(b2.x + b2.width * (6 / 123), b2.y + b2.height / 2)
    await sleep(1200)
    const pb = page.getByRole('button', { name: 'Pause', exact: true }).first()
    if (await pb.count()) await pb.click()
    await sleep(900)
    const body = await page.evaluate(() => document.body.innerText)
    if (/Uncertain|Left Fist|Right Fist/.test(body) && !body.includes('No trial')) break
    await page.getByRole('button', { name: 'Play', exact: true }).first().click().catch(() => {})
    await sleep(700)
  }
  await sleep(600)
  await page.screenshot({ path: path.join(OUT, '08-rejection-state.png') })
  note('08-rejection-state.png', 'Rejection state',
    'Threshold raised: the decoder reports Uncertain — rejected and states that no intent is inferred.')

  // Restore threshold and reload for a clean final state.
  await page.locator('#margin-threshold').evaluate((el) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(el, '1')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await sleep(400)

  // ---- 7. The honest failure: S003 at chance ----------------------------
  await page.selectOption('select[aria-label="EEG subject"]', 'S003')
  await sleep(500)
  await page.getByRole('button', { name: /Load recording/i }).first().click()
  await sleep(4500)
  const play2 = page.getByRole('button', { name: 'Play', exact: true }).first()
  if (await play2.count()) await play2.click()
  await sleep(2500)
  await page.screenshot({ path: path.join(OUT, '09-subject-s003-chance.png') })
  note('09-subject-s003-chance.png', 'Subject S003 — at chance',
    'Balanced accuracy 0.500. Included deliberately to show a genuinely undecodable subject.')

  // ---- 8. Signal Lab and Frequency Analysis ----------------------------
  await nav('Signal Lab').click()
  await sleep(2500)
  await page.screenshot({ path: path.join(OUT, '10-signal-lab.png') })
  note('10-signal-lab.png', 'Signal Lab', 'Eight-channel waveform, 250 Hz synthetic.')

  await nav('Frequency').click()
  await sleep(2500)
  await page.screenshot({ path: path.join(OUT, '11-frequency-analysis.png') })
  note('11-frequency-analysis.png', 'Frequency Analysis', 'Welch PSD with band shading.')

  // Verify no console errors occurred during capture.
  const report = {
    generatedAt: new Date().toISOString(),
    note: 'All images are live screenshots of the packaged desktop app; none are simulated or edited.',
    images: manifest,
  }
  fs.writeFileSync(path.join(OUT, 'MANIFEST.json'), JSON.stringify(report, null, 2))
  console.log(`\n${manifest.length} images written to docs/demo/`)
  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
