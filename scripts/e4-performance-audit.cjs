/**
 * E4 — Performance and resource audit.
 *
 * Distinguishes clearly between:
 *   - SIDECAR compute latency: how long Python takes to produce one frame
 *     (`benchmark` command, includes JSON serialisation).
 *   - IN-APP round trip: the time from a Tauri `eeg_frame` invoke to the frame
 *     arriving back in the WebView, i.e. what the UI actually waits for.
 *   - END-TO-END VISUAL LATENCY: the separation between consecutive rendered
 *     frames of the 3D scene, which tells us whether the UI keeps up.
 *
 * Also measures CPU/memory of every process in the chain and checks whether the
 * high-rate data channel blocks the UI thread (frame-time jitter while replaying
 * versus while idle).
 *
 * Usage: node scripts/e4-performance-audit.cjs [port]
 */
const fs = require('node:fs')
const path = require('node:path')
const { execSync } = require('node:child_process')

const PORT = Number(process.argv[2] || 9362)
const OUT = path.join(__dirname, '..', 'docs', 'nb002e-performance-audit.json')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function psDump(script) {
  try {
    return execSync(`powershell -NoProfile -Command "${script.replace(/"/g, '\\"')}"`, {
      encoding: 'utf8',
      timeout: 20000,
    }).trim()
  } catch {
    return ''
  }
}

/** Wall-clock stats helper. */
function stats(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))))]
  return {
    n: values.length,
    mean: +(values.reduce((a, b) => a + b, 0) / values.length).toFixed(3),
    p50: +at(50).toFixed(3),
    p95: +at(95).toFixed(3),
    p99: +at(99).toFixed(3),
    max: +sorted[sorted.length - 1].toFixed(3),
  }
}

async function main() {
  const { chromium } = require('playwright-core')
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const page = browser.contexts()[0].pages()[0]

  const report = { generatedAt: new Date().toISOString() }

  // ---- bring replay up ---------------------------------------------------
  await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
  await sleep(2500)
  await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__
    await invoke('eeg_open', { subject: 'S004', run: 'R03', model: null })
  })
  await sleep(500)

  // ---- 1. sidecar compute latency ---------------------------------------
  report.sidecarBenchmark = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__
    return invoke('eeg_benchmark', { subject: 'S004', run: 'R03', frames: 400 })
  })

  // ---- 2. in-app round trip (what the UI waits for) ----------------------
  report.inAppRoundTripMs = stats(
    await page.evaluate(async () => {
      const { invoke } = window.__TAURI_INTERNALS__
      const out = []
      for (let i = 100; i < 200; i++) {
        const t0 = performance.now()
        await invoke('eeg_frame', { index: i })
        out.push(performance.now() - t0)
      }
      return out
    }),
  )

  // ---- 3. batch fetch (the prefetch path) --------------------------------
  report.batchFetch = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__
    const t0 = performance.now()
    const r = await invoke('eeg_frames', { start: 300, count: 60 })
    const elapsed = performance.now() - t0
    return { frames: r.frames.length, totalMs: +elapsed.toFixed(2), perFrameMs: +(elapsed / r.frames.length).toFixed(3) }
  })

  // ---- 4. render frame times: idle vs replaying -------------------------
  async function frameTimes(durationMs) {
    return page.evaluate(
      (d) =>
        new Promise((resolve) => {
          const deltas = []
          let last = performance.now()
          const start = last
          function tick() {
            const now = performance.now()
            deltas.push(now - last)
            last = now
            if (now - start < d) requestAnimationFrame(tick)
            else resolve(deltas)
          }
          requestAnimationFrame(tick)
        }),
      durationMs,
    )
  }

  // Idle: stop replay first.
  const pauseBtn = page.getByRole('button', { name: 'Pause', exact: true }).first()
  if (await pauseBtn.count()) await pauseBtn.click()
  await sleep(500)
  const idleDeltas = await frameTimes(3000)
  report.renderIdle = {
    ...stats(idleDeltas),
    fps: +(1000 / (idleDeltas.reduce((a, b) => a + b, 0) / idleDeltas.length)).toFixed(1),
  }

  // Playing: load through the UI so the controller owns the transport.
  const loadBtn = page.getByRole('button', { name: /Load recording/i }).first()
  if (await loadBtn.count()) {
    await loadBtn.click()
    await sleep(3500)
  }
  const playBtn = page.getByRole('button', { name: 'Play', exact: true }).first()
  if (await playBtn.count()) await playBtn.click()
  await sleep(1500)
  const playingDeltas = await frameTimes(5000)
  report.renderPlaying = {
    ...stats(playingDeltas),
    fps: +(1000 / (playingDeltas.reduce((a, b) => a + b, 0) / playingDeltas.length)).toFixed(1),
  }

  // ---- 5. EEG visualisation update rate ---------------------------------
  // Count how often the published replay frame index changes in 5 seconds.
  report.updateRateHz = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const position = () => {
          const m = document.body.innerText.match(/(\d+\.\d) \/ (\d+\.\d) s/)
          return m ? Number(m[1]) : null
        }
        const seen = new Set()
        const start = performance.now()
        const poll = setInterval(() => {
          const p = position()
          if (p !== null) seen.add(p.toFixed(1))
          if (performance.now() - start > 5000) {
            clearInterval(poll)
            resolve(+((seen.size - 1) / 5).toFixed(2))
          }
        }, 50)
      }),
  )

  // ---- 6. process resources ---------------------------------------------
  await sleep(1000)
  report.processes = {}
  const dump = psDump(
    'Get-Process neurobridge-studio,msedgewebview2,python -ErrorAction SilentlyContinue | ' +
      'Group-Object ProcessName | ForEach-Object { "$($_.Name):$($_.Count):" + ' +
      '[math]::Round((($_.Group | Measure-Object WorkingSet64 -Sum).Sum)/1MB,1) + ":" + ' +
      '[math]::Round((($_.Group | Measure-Object CPU -Sum).Sum),1) }',
  )
  for (const line of dump.split(/\r?\n/)) {
    const [name, count, mb, cpu] = line.split(':')
    if (name && count) report.processes[name] = { processes: Number(count), mb: Number(mb), cpuSeconds: Number(cpu) }
  }
  // The sidecar specifically.
  report.sidecarMemoryMb = Number(
    psDump(
      'Get-CimInstance Win32_Process -Filter "Name=\'python.exe\'" | Where-Object { $_.CommandLine -match "nb_eeg" } | ' +
        'ForEach-Object { (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).WorkingSet64 } | ' +
        'Measure-Object -Sum | ForEach-Object { [math]::Round($_.Sum/1MB,1) }',
    ) || 0,
  )

  // ---- 7. synchronous blocking check ------------------------------------
  // A long synchronous task on the UI thread would stall requestAnimationFrame.
  // Compare the worst frame gap while replaying against the idle worst gap.
  report.blockingAssessment = {
    idleMaxFrameGapMs: report.renderIdle.max,
    playingMaxFrameGapMs: report.renderPlaying.max,
    verdict:
      report.renderPlaying.max < Math.max(100, report.renderIdle.max * 3)
        ? 'no significant UI-thread blocking detected'
        : 'possible UI-thread blocking',
  }

  // ---- 8. context bridge throughput -------------------------------------
  report.eegUpdateBudget = {
    targetHz: '15-30',
    measuredHz: report.updateRateHz,
    withinTarget: report.updateRateHz >= 15 && report.updateRateHz <= 30,
  }

  fs.writeFileSync(OUT, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
