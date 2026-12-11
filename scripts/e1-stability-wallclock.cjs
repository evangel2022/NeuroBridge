/**
 * E1 — Real 30-minute wall-clock stability test with the desktop app participating.
 *
 * This is NOT an equivalent-frame-count substitute. It runs for a literal 30
 * minutes of wall-clock time with:
 *   - the packaged Tauri desktop app actually playing a recorded EEG session,
 *   - the Python sidecar serving frames,
 *   - the Rust bridge relaying them,
 *   - the BrainTwin 3D scene rendering the overlay.
 *
 * Every minute it records: FPS, EEG update rate, frame latency, process memory
 * (app + sidecar), buffered frames, dropped frames, error counts and whether the
 * recording has wrapped back to the start.
 *
 * Output: docs/nb002e-stability-wallclock.json
 *
 * Usage: node scripts/e1-stability-wallclock.cjs [port] [minutes]
 */
const fs = require('node:fs')
const path = require('node:path')
const { execSync } = require('node:child_process')

const PORT = Number(process.argv[2] || 9350)
const MINUTES = Number(process.argv[3] || 30)
const OUT = path.join(__dirname, '..', 'docs', 'nb002e-stability-wallclock.json')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Memory of the app process plus its Python EEG sidecar, in MB.
 *
 * Only Python processes whose command line mentions `nb_eeg` are counted — an
 * earlier version summed every `python.exe` on the machine and reported 1.2 GB,
 * which was another application's process entirely.
 */
function processMemoryMb() {
  try {
    const script = [
      '$sum = 0',
      'Get-Process neurobridge-studio -ErrorAction SilentlyContinue | ForEach-Object { $sum += $_.WorkingSet64 }',
      'Get-CimInstance Win32_Process -Filter "Name=\'python.exe\'" | Where-Object { $_.CommandLine -match "nb_eeg" } | ForEach-Object {',
      '  $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue',
      '  if ($p) { $sum += $p.WorkingSet64 }',
      '}',
      '[math]::Round($sum / 1MB, 1)',
    ].join('; ')
    const raw = execSync(`powershell -NoProfile -Command "${script.replace(/"/g, '\\"')}"`, {
      encoding: 'utf8',
      timeout: 20000,
    }).trim()
    const mb = Number(raw)
    return Number.isFinite(mb) ? mb : null
  } catch {
    return null
  }
}

async function main() {
  const { chromium } = require('playwright-core')
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const page = browser.contexts()[0].pages()[0]

  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))

  const startedAt = new Date()
  console.log(`E1 start: ${startedAt.toISOString()}  target ${MINUTES} minutes`)

  // ---- bring the app into the replaying state ---------------------------
  await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
  await sleep(3000)

  const loaded = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__
    try {
      const r = await invoke('eeg_open', { subject: 'S004', run: 'R03', model: null })
      return { ok: true, recording: r.metadata.recordingId, frames: r.metadata.frameCount }
    } catch (e) {
      return { ok: false, error: String(e) }
    }
  })
  console.log('open:', JSON.stringify(loaded))
  if (!loaded.ok) throw new Error('could not open recording for E1')

  const load = page.getByRole('button', { name: /Load recording/i }).first()
  if (await load.count()) {
    await load.click()
    await sleep(4000)
  }
  const play = page.getByRole('button', { name: 'Play', exact: true }).first()
  if (await play.count()) {
    await play.click()
    await sleep(2000)
  }

  // Re-check we are actually playing.
  const playing = await page.evaluate(() => document.body.innerText.includes('Playing'))
  console.log('playing:', playing)

  const samples = []
  let stalledMinutes = 0
  const deadline = startedAt.getTime() + MINUTES * 60 * 1000
  let minute = 0

  while (Date.now() < deadline) {
    const at = new Date()
    minute += 1

    // Measure for ~4 seconds each minute so the sample is stable but adds load
    // comparable to a real user touching the UI.
    // Guard: if the window is gone, fail loudly with what we captured so far
    // instead of a bare Playwright error.
    if (page.isClosed()) {
      throw new Error(`E1 aborted at minute ${minute}: the application window closed`)
    }

    const metrics = await page.evaluate(
      () =>
        new Promise((resolve) => {
          let frames = 0
          const t0 = performance.now()
          function tick() {
            frames++
            const elapsed = performance.now() - t0
            if (elapsed < 4000) {
              requestAnimationFrame(tick)
              return
            }
            const body = document.body.innerText
            resolve({
              fps: frames / (elapsed / 1000),
              sampleMs: elapsed,
              playing: body.includes('Playing'),
              // The transport readout shows the current position from the
              // controller, which reflects real replay progress.
              positionMatch: (body.match(/(\d+\.\d) \/ (\d+\.\d) s/) || []).slice(1, 3).map(Number),
              latencyMatch: (body.match(/(\d+\.\d) ms\nlatency/) || [])[1],
              bufferedMatch: (body.match(/(\d+) buffered/) || [])[1],
            })
          }
          requestAnimationFrame(tick)
        }),
    )

    // Sidecar-side measurement (EEG update rate + frame latency percentiles).
    const sidecar = await page.evaluate(async () => {
      const { invoke } = window.__TAURI_INTERNALS__
      try {
        const b = await invoke('eeg_benchmark', { subject: 'S004', run: 'R03', frames: 40 })
        return { p50: b.p50Ms, p95: b.p95Ms, p99: b.p99Ms, mean: b.meanMs, fps: b.achievableFps }
      } catch (e) {
        return { error: String(e) }
      }
    })

    // Keep playback alive: if it ended, restart from the beginning. This is the
    // "连续回放" requirement — 30 minutes exceeds a 123 s file, so wrapping is
    // expected behaviour and must itself be stable.
    if (!metrics.playing) {
      const p = page.getByRole('button', { name: 'Play', exact: true }).first()
      if (await p.count()) {
        await p.click()
        await sleep(800)
      }
    }

    // A frozen transport is a FAILURE even if the render loop stays at 60 fps.
    // The first E1 run passed its own criteria while the replay sat at 0 s for
    // 23 minutes; this explicit progression check prevents that false pass.
    //
    // The correct test is "did the position CHANGE from the previous sample",
    // not "did it increase". A 123 s recording cannot fill 30 minutes, so the
    // transport legitimately restarts and the numeric position drops; the earlier
    // "position > previous" test falsely flagged every restart as a stall.
    // A genuinely frozen transport reports the SAME position minute after minute.
    const previous = samples.length > 0 ? samples[samples.length - 1].positionSeconds : null
    const position = metrics.positionMatch ? metrics.positionMatch[0] : null
    const advanced =
      position !== null && (previous === null || Math.abs(position - previous) > 0.05)

    const sample = {
      advanced,
      minute,
      at: at.toISOString(),
      fps: Math.round(metrics.fps * 10) / 10,
      playing: metrics.playing,
      positionSeconds: metrics.positionMatch?.[0] ?? null,
      durationSeconds: metrics.positionMatch?.[1] ?? null,
      uiLatencyMs: metrics.latencyMatch ? Number(metrics.latencyMatch) : null,
      buffered: metrics.bufferedMatch ? Number(metrics.bufferedMatch) : null,
      sidecar,
      memoryMb: processMemoryMb(),
      errorsSoFar: errors.length,
    }
    samples.push(sample)
    if (!advanced) stalledMinutes += 1
    console.log(
      `[${String(minute).padStart(2)}/${MINUTES}] fps=${sample.fps} ` +
        `pos=${sample.positionSeconds}/${sample.durationSeconds}s` +
        `${advanced ? '' : ' STALLED'} ` +
        `p95=${sidecar.p95}ms mem=${sample.memoryMb}MB err=${errors.length}`,
    )

    // Sleep the remainder of the minute.
    const nextTick = startedAt.getTime() + minute * 60 * 1000
    const remaining = nextTick - Date.now()
    if (remaining > 0) await sleep(remaining)
  }

  const endedAt = new Date()

  // Final health probe.
  const health = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__
    const status = await invoke('eeg_status')
    const title = document.title
    return { status, title }
  })

  const fpsValues = samples.map((s) => s.fps).filter((v) => Number.isFinite(v))
  const p95Values = samples.map((s) => s.sidecar?.p95).filter((v) => Number.isFinite(v))
  const memValues = samples.map((s) => s.memoryMb).filter((v) => Number.isFinite(v))

  const summary = {
    startedAt: startedAt.toISOString(),
    endedAt: endedAt.toISOString(),
    wallClockMinutes: Math.round(((endedAt - startedAt) / 60000) * 100) / 100,
    samples: samples.length,
    fps: {
      mean: Math.round((fpsValues.reduce((a, b) => a + b, 0) / fpsValues.length) * 10) / 10,
      min: Math.min(...fpsValues),
      max: Math.max(...fpsValues),
    },
    sidecarP95Ms: {
      mean: Math.round((p95Values.reduce((a, b) => a + b, 0) / p95Values.length) * 100) / 100,
      max: Math.max(...p95Values),
    },
    memoryMb: {
      start: memValues[0],
      end: memValues[memValues.length - 1],
      max: Math.max(...memValues),
      growth: Math.round((memValues[memValues.length - 1] - memValues[0]) * 10) / 10,
    },
    stalledMinutes,
    consoleErrors: errors.length,
    errorSamples: errors.slice(0, 5),
    stillPlaying: samples[samples.length - 1]?.playing ?? false,
    sidecarStatus: health.status,
    appStillResponsive: health.title === 'NeuroBridge Studio',
    passed:
      stalledMinutes === 0 &&
      errors.length === 0 &&
      fpsValues.every((f) => f > 20) &&
      p95Values.every((p) => p < 150) &&
      health.title === 'NeuroBridge Studio',
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  fs.writeFileSync(OUT, JSON.stringify({ summary, samples }, null, 2))

  console.log('\n=== E1 SUMMARY ===')
  console.log(JSON.stringify(summary, null, 2))
  await browser.close()
  process.exit(summary.passed ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
