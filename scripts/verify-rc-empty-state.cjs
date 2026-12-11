// Verify the fresh-install empty state in the staged release candidate.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const path = require('node:path')
const { chromium } = require('playwright-core')

const PORT = Number(process.argv[2] || 9472)

;(async () => {
  const b = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const page = b.contexts()[0].pages()[0]
  await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
  await sleep(3500)
  const body = await page.evaluate(() => document.body.innerText)
  console.log('empty-state message shown:', /No EEG recordings found/.test(body))
  console.log('command shown            :', (body.match(/python scripts\/fetch_eegmmidb\.py[^\n]*/) || ['(none)'])[0])
  console.log('reload button present    :', /Reload/.test(body))
  await page.screenshot({ path: path.join(__dirname, 'docs', 'demo', '13-rc-fresh-install.png') })
  console.log('screenshot written')
  await b.close()
})().catch((e) => {
  console.error('ERR:', e.message)
  process.exit(1)
})
