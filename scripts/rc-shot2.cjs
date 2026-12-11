const path = require('node:path')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const { chromium } = require('playwright-core')
;(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9472')
  const page = b.contexts()[0].pages()[0]
  await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
  await sleep(3000)
  const rail = await page.evaluate(() => {
    const s = Array.from(document.querySelectorAll('main section')).find(x => (x.querySelector('header h2')||{}).textContent === 'EEG data source')
    if (!s) return null
    s.scrollIntoView()
    return s.getBoundingClientRect().height
  })
  await sleep(800)
  await page.screenshot({ path: 'docs/demo/13b-rc-fresh-install.png' })
  const sec = await page.$$('main section')
  for (const s of sec) {
    const h = await s.$('header h2').catch(()=>null)
    if (!h) continue
    if ((await h.innerText()).trim() !== 'EEG data source') continue
    await s.screenshot({ path: 'docs/demo/13c-rc-eeg-panel-empty.png' })
    break
  }
  console.log('rail height:', rail)
  await b.close()
})().catch(e => console.error('ERR:', e.message))
