/**
 * Captures the final documentation screenshot set from the production build.
 *
 * Each route is captured at both supported desktop resolutions with the
 * simulated stream running and a settled analysis window, so the screenshots
 * reflect what the owner actually sees on launch.
 *
 * Usage: node scripts/capture-screenshots.cjs [baseUrl]
 */
const fs = require('node:fs')
const path = require('node:path')

const BASE = process.argv[2] || 'http://127.0.0.1:4173'
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')
const EXECUTABLE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

const ROUTES = [
  ['Dashboard', '01-dashboard', 9000],
  ['BrainTwin Studio', '02-braintwin-studio', 8000],
  ['Signal Lab', '03-signal-lab', 3500],
  ['Frequency', '04-frequency-analysis', 8000],
  ['Electrodes', '05-electrode-explorer', 6000],
  ['Experiments', '06-experiment-center', 1500],
  ['Settings', '07-settings', 2000],
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const { chromium } = require('playwright-core')
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch({
    executablePath: EXECUTABLE,
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  })

  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
  ]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 })
    const page = await context.newPage()
    const errors = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(BASE, { waitUntil: 'networkidle' })

    for (const [label, name, settle] of ROUTES) {
      await page.locator('nav[aria-label="Primary"] button').filter({ hasText: new RegExp(`^${label}$`) }).first().click()
      await sleep(settle)
      await page.screenshot({ path: path.join(OUT, `${name}-${width}x${height}.png`) })
    }

    // Selection states on the anatomy stage.
    await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
    await sleep(5000)
    await page.getByRole('button', { name: 'Cerebellum', exact: true }).first().click()
    await sleep(2200)
    await page.screenshot({ path: path.join(OUT, `09-braintwin-cerebellum-${width}x${height}.png`) })

    await page.locator('[role="radiogroup"][aria-label="Frequency band"] button[title^="Gamma"]').first().click()
    await page.keyboard.press('Escape')
    await sleep(2020)
    await page.screenshot({ path: path.join(OUT, `08-braintwin-gamma-${width}x${height}.png`) })

    console.log(`${width}x${height}: ${ROUTES.length + 2} screenshots, console errors: ${errors.length}`)
    await context.close()
  }

  await browser.close()
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
