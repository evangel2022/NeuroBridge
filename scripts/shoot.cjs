/**
 * Headless verification + screenshot capture for NeuroBridge Studio.
 *
 * Drives the real production build in Chromium through playwright-core using the
 * locally installed Edge/Chrome (no browser download). Checks every route for
 * console errors and horizontal overflow at the two supported desktop sizes,
 * exercises the primary interactions, and writes screenshots to docs/screenshots.
 *
 * Usage: node scripts/shoot.cjs [baseUrl]
 */
const fs = require('node:fs')
const path = require('node:path')

const BASE = process.argv[2] || 'http://127.0.0.1:4173'
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')

const CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
]

const ROUTES = [
  ['dashboard', '01-dashboard'],
  ['braintwin', '02-braintwin-studio'],
  ['signal-lab', '03-signal-lab'],
  ['frequency', '04-frequency-analysis'],
  ['electrodes', '05-electrode-explorer'],
  ['experiments', '06-experiment-center'],
  ['settings', '07-settings'],
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function findBrowser() {
  for (const candidate of CANDIDATES) if (fs.existsSync(candidate)) return candidate
  throw new Error('No Chromium-based browser found')
}

async function main() {
  const { chromium } = require('playwright-core')
  fs.mkdirSync(OUT, { recursive: true })
  const executablePath = findBrowser()
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: [
      '--enable-gpu',
      '--use-angle=default',
      '--ignore-gpu-blocklist',
      '--enable-unsafe-swiftshader',
      '--disable-dev-shm-usage',
    ],
  })

  const report = { base: BASE, browser: executablePath, sizes: {}, consoleErrors: [], routes: [] }
  const problems = []

  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
  ]) {
    const label = `${width}x${height}`
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
      colorScheme: 'dark',
    })
    const page = await context.newPage()
    const errors = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))

    await page.goto(BASE, { waitUntil: 'networkidle' })
    await sleep(1200)

    // Start the stream so charts/canvases have data.
    const startButton = page.getByRole('button', { name: /Start simulated EEG/i })
    if (await startButton.count()) await startButton.first().click()

    const overflow = []
    for (const [route, name] of ROUTES) {
      await page.evaluate((r) => {
        window.__nb_navigate ? window.__nb_navigate(r) : null
      }, route)
      // Navigate through the real UI so routing is exercised.
      const tabLabels = {
        dashboard: 'Dashboard',
        braintwin: 'BrainTwin Studio',
        'signal-lab': 'Signal Lab',
        frequency: 'Frequency',
        electrodes: 'Electrodes',
        experiments: 'Experiments',
        settings: 'Settings',
      }
      await page.getByRole('button', { name: tabLabels[route], exact: true }).first().click()
      await sleep(route === 'frequency' ? 6500 : 1800)

      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        bodyScrollWidth: document.body.scrollWidth,
        bodyHeight: document.body.scrollHeight,
        clientHeight: document.documentElement.clientHeight,
      }))
      if (metrics.scrollWidth > metrics.clientWidth + 1) {
        overflow.push({ route, ...metrics })
      }

      if (label === '1920x1080' || route === 'braintwin' || route === 'dashboard') {
        await page.screenshot({ path: path.join(OUT, `${name}-${label}.png`), fullPage: false })
      }
      report.routes.push({ label, route, ...metrics })
    }

    // WebGL / canvas sanity check on the BrainTwin stage.
    const brainTab = page.getByRole('button', { name: 'BrainTwin Studio', exact: true }).first()
    await brainTab.click()
    await sleep(2500)
    const canvasInfo = await page.evaluate(() => {
      const canvases = Array.from(document.querySelectorAll('canvas'))
      return canvases.map((c) => ({
        width: c.width,
        height: c.height,
        clientWidth: c.clientWidth,
        clientHeight: c.clientHeight,
      }))
    })
    report.sizes[label] = { overflow, canvases: canvasInfo, consoleErrors: errors.slice(0, 40) }
    if (overflow.length) problems.push(`${label}: horizontal overflow on ${overflow.map((o) => o.route).join(', ')}`)
    if (errors.length) problems.push(`${label}: ${errors.length} console errors: ${errors.slice(0, 5).join(' | ')}`)

    await context.close()
  }

  await browser.close()
  fs.writeFileSync(path.join(OUT, '..', 'verification.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ problems, sizes: report.sizes }, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
