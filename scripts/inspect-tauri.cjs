/**
 * Inspects and screenshots the *real* Tauri desktop WebView2 session over the
 * Chrome DevTools Protocol, proving the packaged application renders the UI and
 * the 3D brain (not just the browser preview).
 *
 * Requires the app to be started with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=
 * "--remote-debugging-port=9333".
 *
 * Usage: node scripts/inspect-tauri.cjs [port] [screenshotPath]
 */
const fs = require('node:fs')
const path = require('node:path')

const PORT = Number(process.argv[2] || 9333)
const SHOT = process.argv[3] || path.join(__dirname, '..', 'docs', 'screenshots', '10-desktop-window.png')

async function main() {
  const { chromium } = require('playwright-core')
  const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json())
  const target = list.find((t) => t.type === 'page')
  if (!target) throw new Error('No page target exposed by the WebView2 debugger')

  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const context = browser.contexts()[0]
  const page = context.pages()[0] ?? (await context.waitForEvent('page'))

  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))

  // Give the model and first frames time to settle.
  await new Promise((r) => setTimeout(r, 4000))

  const env = await page.evaluate(() => ({
    title: document.title,
    isTauri: '__TAURI_INTERNALS__' in window,
    tauriVersion: window.__TAURI_INTERNALS__?.metadata?.coreVersion ?? null,
    webgl2: (() => {
      const c = document.createElement('canvas')
      return Boolean(c.getContext('webgl2'))
    })(),
    renderer: (() => {
      const c = document.createElement('canvas')
      const gl = c.getContext('webgl2')
      if (!gl) return null
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    })(),
    viewport: { width: window.innerWidth, height: window.innerHeight },
    route: document.querySelector('nav[aria-label="Primary"] button[aria-current="page"]')?.textContent?.trim() ?? null,
    streaming: /Streaming/.test(document.querySelector('header')?.innerText ?? ''),
    canvases: document.querySelectorAll('canvas').length,
  }))

  // Exercise the 3D route inside the packaged app.
  await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
  await new Promise((r) => setTimeout(r, 6000))
  const brainTwin = await page.evaluate(() => {
    const canvas = document.querySelector('main canvas')
    if (!canvas) return { canvas: false }
    const gl = canvas.getContext('webgl2')
    if (!gl) return { canvas: true, gl: false }
    const w = canvas.width
    const h = canvas.height
    const px = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px)
    let lit = 0
    for (let i = 0; i < px.length; i += 4) {
      if (px[i] + px[i + 1] + px[i + 2] > 60) lit++
    }
    return { canvas: true, gl: true, width: w, height: h, litPixelRatio: +(lit / (w * h)).toFixed(4) }
  })

  fs.mkdirSync(path.dirname(SHOT), { recursive: true })
  await page.screenshot({ path: SHOT })

  // Dashboard shot from the packaged app as well.
  await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^Dashboard$/ }).first().click()
  await new Promise((r) => setTimeout(r, 2500))
  await page.screenshot({ path: path.join(path.dirname(SHOT), '11-desktop-dashboard.png') })

  console.log(JSON.stringify({ env, brainTwin, consoleErrors: errors.slice(0, 5) }, null, 2))
  await browser.close()
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
