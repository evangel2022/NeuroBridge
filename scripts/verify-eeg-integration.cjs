/**
 * End-to-end verification of the NB-002-D integration inside the running Tauri app.
 *
 * Connects to the app's WebView2 over CDP and exercises the real data path:
 * sidecar status -> catalog -> open a recorded session -> replay -> classification
 * -> 3D overlay change. Captures screenshots and measures latency/FPS.
 *
 * Usage: node scripts/verify-eeg-integration.cjs [port] [screenshotDir]
 */
const fs = require('node:fs')
const path = require('node:path')

const PORT = Number(process.argv[2] || 9337)
const OUT = process.argv[3] || path.join(__dirname, '..', 'docs', 'screenshots')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const { chromium } = require('playwright-core')
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const context = browser.contexts()[0]
  const page = context.pages()[0] ?? (await context.waitForEvent('page'))

  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))

  const results = {}

  // ---- 1. sidecar health -------------------------------------------------
  results.sidecar = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__
    return invoke('eeg_status')
  })

  // ---- 2. catalog --------------------------------------------------------
  results.catalog = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__
    const r = await invoke('eeg_list_recordings')
    return {
      recordings: r.recordings.length,
      models: Object.keys(r.models).length,
      dataset: r.dataset.name,
      license: r.dataset.license,
      sample: r.recordings.slice(0, 3),
    }
  })

  // ---- 3. open a real recording -----------------------------------------
  const openStart = Date.now()
  results.open = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__
    const r = await invoke('eeg_open', { subject: 'S004', run: 'R03' })
    return r.metadata
  })
  results.openLatencyMs = Date.now() - openStart

  // ---- 4. frames + classification ---------------------------------------
  results.frames = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__
    const out = []
    for (let i = 100; i < 300; i += 40) {
      const r = await invoke('eeg_frame', { index: i })
      out.push({
        index: r.frame.index,
        time: r.frame.timeSeconds,
        bandMean: r.frame.bandMean,
        peak: r.frame.peakFreq,
        classification: r.frame.classification
          ? {
              label: r.frame.classification.label,
              margin: r.frame.classification.margin,
              rejected: r.frame.classification.rejected,
            }
          : null,
        latencyMs: r.latencyMs,
      })
    }
    return out
  })

  // ---- 5. nav to BrainTwin and load through the UI ----------------------
  await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
  await sleep(3500)

  const loadButton = page.getByRole('button', { name: /Load recording/i }).first()
  if (await loadButton.count()) {
    await loadButton.click()
    await sleep(4000)
  }

  const playButton = page.getByRole('button', { name: 'Play', exact: true }).first()
  if (await playButton.count()) {
    await playButton.click()
    await sleep(3000)
  }

  results.uiState = await page.evaluate(() => {
    const body = document.body.innerText
    return {
      hasReplayPanel: body.includes('EEG data source'),
      hasClassification: body.includes('BCI classification'),
      hasBandValues: body.includes('Measured band power'),
      hasUncertain: body.includes('Uncertain'),
      hasProvenance: body.includes('PhysioNet') || body.includes('eegmmidb'),
      recordingShown: (body.match(/S00\w+R\d\d/g) || [])[0] ?? null,
    }
  })

  // ---- 6. overlay pixel change while playing ----------------------------
  const stage = page.locator('main canvas').first()
  if (await stage.count()) {
    const a = await stage.screenshot()
    await sleep(1500)
    const b = await stage.screenshot()
    results.overlayChanged = !a.equals(b)
  }

  fs.mkdirSync(OUT, { recursive: true })
  await page.screenshot({ path: path.join(OUT, '20-braintwin-real-eeg.png') })

  // ---- 7. FPS during replay ---------------------------------------------
  results.fps = await page.evaluate(
    () =>
      new Promise((resolve) => {
        let frames = 0
        const start = performance.now()
        function tick() {
          frames++
          if (performance.now() - start < 2000) requestAnimationFrame(tick)
          else resolve({ frames, seconds: (performance.now() - start) / 1000, fps: frames / ((performance.now() - start) / 1000) })
        }
        requestAnimationFrame(tick)
      }),
  )

  results.consoleErrors = errors.slice(0, 5)
  console.log(JSON.stringify(results, null, 2))

  fs.writeFileSync(path.join(OUT, '..', 'nb002d-verification.json'), JSON.stringify(results, null, 2))
  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
