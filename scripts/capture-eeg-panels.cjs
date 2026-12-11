/**
 * Capture the NB-002-D panels (classification + measured band power) by
 * scrolling the BrainTwin right rail, plus the Signal Lab with real data.
 *
 * Usage: node scripts/capture-eeg-panels.cjs [port]
 */
const fs = require('node:fs')
const path = require('node:path')

const PORT = Number(process.argv[2] || 9338)
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const { chromium } = require('playwright-core')
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const page = browser.contexts()[0].pages()[0]

  // Make sure a recording is loaded and playing.
  const state = await page.evaluate(() => {
    const body = document.body.innerText
    return { loaded: body.includes('S004R03'), playing: body.includes('Playing') }
  })
  if (!state.loaded) {
    await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
    await sleep(3000)
    const load = page.getByRole('button', { name: /Load recording/i }).first()
    if (await load.count()) {
      await load.click()
      await sleep(4000)
    }
  }
  const play = page.getByRole('button', { name: 'Play', exact: true }).first()
  if (await play.count()) {
    await play.click()
    await sleep(6000)
  }

  // Scroll the right rail to the bottom so the classification panel is visible.
  await page.evaluate(() => {
    const rails = Array.from(document.querySelectorAll('main div.overflow-y-auto'))
    for (const rail of rails) rail.scrollTop = rail.scrollHeight
  })
  await sleep(1200)
  await page.screenshot({ path: path.join(OUT, '21-braintwin-classification.png') })

  // Measured band power section.
  await page.evaluate(() => {
    const rails = Array.from(document.querySelectorAll('main div.overflow-y-auto'))
    for (const rail of rails) rail.scrollTop = rail.scrollHeight * 0.72
  })
  await sleep(1000)
  await page.screenshot({ path: path.join(OUT, '22-braintwin-band-power.png') })

  await browser.close()
  console.log('captured panels')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
