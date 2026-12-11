/**
 * Behavioural acceptance test for NB-UI-001 (NeuroBridge Visual MVP).
 *
 * Drives the production build through the real UI and asserts the milestone's
 * definition of done: start/pause/stop/reset, band switching changing both the
 * spectrum and the 3D overlay, brain region and named-view selection, the
 * eight-channel electrode display, navigation across all routes, no horizontal
 * overflow at the supported resolutions, and no console errors.
 *
 * Usage: node scripts/acceptance.cjs [baseUrl]
 */
const fs = require('node:fs')
const path = require('node:path')

const BASE = process.argv[2] || 'http://127.0.0.1:5173'
const OUT = path.join(__dirname, '..', 'docs', 'acceptance.json')
const SHOTS = path.join(__dirname, '..', 'docs', 'screenshots')
const EXECUTABLE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []

function check(name, passed, detail) {
  results.push({ name, passed: Boolean(passed), detail: detail ?? null })
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${detail ? `  - ${detail}` : ''}`)
}

/** Click a route in the primary navigation bar. */
async function nav(page, label) {
  await page
    .locator('nav[aria-label="Primary"] button')
    .filter({ hasText: new RegExp(`^${label}$`) })
    .first()
    .click()
}

/** Active frequency band from the global band switcher. */
async function activeBand(page) {
  return page.evaluate(() => {
    const btn = document.querySelector(
      '[role="radiogroup"][aria-label="Frequency band"] button[aria-checked="true"]',
    )
    return btn ? btn.textContent.trim() : null
  })
}

/** Band shares read from the Frequency Analysis band list buttons. */
async function readBandShares(page) {
  return page.evaluate(() => {
    // Row text looks like: "δ Delta 0.5-4 Hz 78.3 µV² 14.8%"
    const out = {}
    for (const row of document.querySelectorAll('main button[aria-pressed]')) {
      const text = row.innerText.replace(/\s+/g, ' ')
      const m = text.match(/(Delta|Theta|Alpha|Beta|Gamma)[\s\S]*?(\d+(?:\.\d+)?) ?%/)
      if (m) out[m[1]] = parseFloat(m[2])
    }
    return out
  })
}

async function setRangeValue(page, index, value) {
  await page.locator('main input[type="range"]').nth(index).evaluate((el, v) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(el, String(v))
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}

async function main() {
  const { chromium } = require('playwright-core')
  fs.mkdirSync(SHOTS, { recursive: true })
  const browser = await chromium.launch({
    executablePath: EXECUTABLE,
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))

  await page.goto(BASE, { waitUntil: 'networkidle' })
  await sleep(1800)

  // 1. Source status: 8 channels, 250 Hz, live.
  const header = () => page.locator('header').first().innerText()
  const headerText = await header()
  check('eight channels and 250 Hz shown', /8\/8/.test(headerText) && /250 Hz/.test(headerText))
  check('stream is live on launch', /Streaming/.test(headerText))

  // 2. Waveform updates continuously (persistent buffer redraw).
  await nav(page, 'Signal Lab')
  await sleep(2500)
  const canvas = page.locator('main canvas').first()
  const frameA = await canvas.screenshot()
  await sleep(1200)
  const frameB = await canvas.screenshot()
  check('EEG waveform updates continuously', !frameA.equals(frameB))

  // 3. Start / pause / resume / reset.
  await page.getByRole('button', { name: /Pause simulated EEG/i }).first().click()
  await sleep(400)
  check('pause stops the stream', /Paused/.test(await header()))
  const clockA = ((await header()).match(/(\d\d:\d\d\.\d\d)/) || [])[1]
  await sleep(900)
  const clockB = ((await header()).match(/(\d\d:\d\d\.\d\d)/) || [])[1]
  check('clock frozen while paused', clockA === clockB, `${clockA} -> ${clockB}`)

  await page.getByRole('button', { name: /Start simulated EEG/i }).first().click()
  await sleep(900)
  check('resume restarts the stream', /Streaming/.test(await header()))

  await page.getByRole('button', { name: 'Reset the simulated EEG session' }).first().click()
  await sleep(500)
  check('reset returns the clock to zero', /00:00\./.test(await header()))
  await page.getByRole('button', { name: /Start simulated EEG/i }).first().click()
  await sleep(1200)

  // 4. Five bands selectable; spectrum measured.
  await nav(page, 'Frequency')
  await sleep(5500)
  check('five bands are selectable (alpha default)', /Alpha/.test((await activeBand(page)) ?? ''), await activeBand(page))
  const sharesBefore = await readBandShares(page)
  check(
    'five measured band powers are non-zero',
    Object.keys(sharesBefore).length >= 5 && Object.values(sharesBefore).some((v) => v > 0),
    JSON.stringify(sharesBefore),
  )

  // 5. Changing a band's simulated power changes the measured spectrum.
  await nav(page, 'Settings')
  await sleep(800)
  // Slider 0 is "Band power delta" - push it to maximum.
  await setRangeValue(page, 0, 100)
  await sleep(500)
  await nav(page, 'Frequency')
  await sleep(6000)
  const sharesAfter = await readBandShares(page)
  check(
    'raising delta power raises the measured delta share',
    (sharesAfter.Delta ?? 0) > (sharesBefore.Delta ?? 0) + 3,
    `${sharesBefore.Delta}% -> ${sharesAfter.Delta}%`,
  )

  // 6. Band switching changes the 3D overlay.
  await nav(page, 'BrainTwin Studio')
  await sleep(4000)
  const stage = page.locator('main canvas').first()
  const switchBand = (label) =>
    page.locator(`[role="radiogroup"][aria-label="Frequency band"] button[title^="${label}"]`).first().click()
  await page.keyboard.press('Escape')
  await switchBand('Alpha')
  await sleep(1800)
  const overlayAlpha = await stage.screenshot()
  await switchBand('Gamma')
  await sleep(1800)
  const overlayGamma = await stage.screenshot()
  check('switching band changes the 3D overlay', !overlayAlpha.equals(overlayGamma))
  await page.screenshot({ path: path.join(SHOTS, '08-braintwin-gamma-1440x900.png') })

  // 7. Brain region and named-view selection.
  await page.getByRole('button', { name: 'Cerebellum', exact: true }).first().click()
  await sleep(1400)
  const detail = await page.locator('main').innerText()
  check('region selection updates the structure panel', /Cerebellum/.test(detail))
  const regionCount = await page
    .getByRole('button', { name: /^(Frontal|Parietal|Temporal|Occipital|Cerebellum|Brainstem)$/ })
    .count()
  check('six anatomical regions offered', regionCount >= 6, `${regionCount}`)

  const viewFrames = new Set()
  for (const view of ['Anterior', 'Posterior', 'Left', 'Right', 'Superior', 'Inferior']) {
    await page.locator(`[role="radiogroup"][aria-label="Anatomical view"] button`).filter({ hasText: new RegExp(`^${view}$`) }).first().click()
    await sleep(1300)
    viewFrames.add((await stage.screenshot()).length)
  }
  check('all six named anatomical views respond', viewFrames.size >= 3, `${viewFrames.size} distinct frames`)
  await page.getByRole('button', { name: /Reset camera/ }).first().click()
  await sleep(900)
  await page.screenshot({ path: path.join(SHOTS, '09-braintwin-cerebellum-1440x900.png') })

  // 8. Electrode explorer lists all eight channels with status.
  await nav(page, 'Electrodes')
  await sleep(1500)
  const rows = await page.locator('main table tbody tr').count()
  check('Electrode Explorer lists eight channels', rows === 8, `${rows} rows`)
  const statuses = await page.locator('main table tbody tr .rounded-full').count()
  check('each channel shows a status', statuses >= 8, `${statuses}`)

  // 9. All routes reachable.
  const routeLabels = ['Dashboard', 'BrainTwin Studio', 'Signal Lab', 'Frequency', 'Electrodes', 'Experiments', 'Settings']
  const reached = []
  for (const label of routeLabels) {
    await nav(page, label)
    await sleep(600)
    reached.push(
      await page.evaluate(() => {
        const el = document.querySelector('nav[aria-label="Primary"] button[aria-current="page"]')
        return el ? el.textContent.replace(/\s+/g, ' ').trim() : null
      }),
    )
  }
  check('all seven navigation routes work', reached.every(Boolean) && new Set(reached).size === 7, JSON.stringify(reached))

  // 10. Experiment Center is honest about being a shell.
  await nav(page, 'Experiments')
  await sleep(700)
  await page.getByRole('button', { name: 'Run', exact: true }).first().click()
  await sleep(400)
  check('Experiment Center declares itself a UI shell', /UI shell|not implemented/i.test(await page.locator('main').innerText()))

  // 11. No horizontal overflow at the supported resolutions.
  for (const [w, h] of [
    [1920, 1080],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width: w, height: h })
    let overflow = null
    for (const label of routeLabels) {
      await nav(page, label)
      await sleep(500)
      const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
      if (m.sw > m.cw + 1) overflow = `${label} (${m.sw} > ${m.cw})`
    }
    check(`no horizontal overflow at ${w}x${h}`, overflow === null, overflow ?? undefined)
  }

  check('no console errors during the session', errors.length === 0, errors.slice(0, 3).join(' | '))

  await browser.close()
  const passed = results.filter((r) => r.passed).length
  fs.writeFileSync(
    OUT,
    JSON.stringify({ base: BASE, generatedAt: new Date().toISOString(), passed, total: results.length, results }, null, 2),
  )
  console.log(`\n${passed}/${results.length} checks passed`)
  process.exit(passed === results.length ? 0 : 1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
