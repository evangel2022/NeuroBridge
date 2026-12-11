/**
 * Capture individual NB-002-D panels by element, so each is legible regardless
 * of rail height.
 *
 * Usage: node scripts/capture-panel-shots.cjs [port]
 */
const path = require('node:path')

const PORT = Number(process.argv[2] || 9338)
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const { chromium } = require('playwright-core')
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const page = browser.contexts()[0].pages()[0]

  // Ensure replay is running.
  const play = page.getByRole('button', { name: 'Play', exact: true }).first()
  if (await play.count()) {
    await play.click()
    await sleep(8000)
  }

  const sections = await page.$$('main section')
  const wanted = [
    ['EEG data source', '23-panel-eeg-source.png'],
    ['BCI classification', '24-panel-classification.png'],
    ['Measured band power', '25-panel-band-power.png'],
  ]

  for (const [title, file] of wanted) {
    for (const section of sections) {
      const heading = await section.$('header h2').catch(() => null)
      if (!heading) continue
      const text = (await heading.innerText()).trim()
      if (text !== title) continue
      await section.scrollIntoViewIfNeeded()
      await sleep(600)
      await section.screenshot({ path: path.join(OUT, file) })
      console.log('captured', title, '->', file)
      break
    }
  }

  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
