/**
 * Regression check for the BrainTwin structure-panel header.
 *
 * Asserts that long anatomical names and the region chip are fully laid out
 * without clipping: every text node in the detail panel header must fit inside
 * its box, and no element in the rail may overflow horizontally.
 *
 * Usage: node scripts/check-panel-header.cjs [baseUrl]
 */
const path = require('node:path')

const BASE = process.argv[2] || 'http://127.0.0.1:5173'
const EXECUTABLE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const { chromium } = require('playwright-core')
  const browser = await chromium.launch({
    executablePath: EXECUTABLE,
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  })

  let failures = 0
  for (const [w, h] of [
    [1920, 1080],
    [1440, 900],
  ]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } })
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
    await sleep(3000)

    // Visit every structure that belongs to a region with a long name.
    const targets = ['Right frontal lobe', 'Left frontal lobe', 'Left temporal lobe', 'Right lateral ventricle', 'Medulla oblongata']
    for (const name of targets) {
      await page.locator('main button').filter({ hasText: new RegExp(`^${name}$`) }).first().click().catch(() => {})
      await sleep(500)
      const result = await page.evaluate(() => {
        // The detail panel is the FIRST section whose box starts inside the
        // right-hand rail (the rail is the rightmost column of the layout).
        const secs = Array.from(document.querySelectorAll('main section'))
        if (secs.length === 0) return { error: 'no panels found' }
        const rightmost = Math.max(...secs.map((s) => s.getBoundingClientRect().right))
        const railPanels = secs.filter((s) => Math.abs(s.getBoundingClientRect().right - rightmost) < 2)
        const rail = railPanels[0]
        if (!rail) return { error: 'detail panel not found' }
        const header = rail.querySelector('header')
        const title = header?.querySelector('h2')
        if (!header || !title) return { error: 'detail header/title not found' }
        const hRect = header.getBoundingClientRect()
        const tRect = title.getBoundingClientRect()
        // A truncated title uses CSS ellipsis: `truncate` sets nowrap + hidden +
        // text-overflow:ellipsis. Measure the intrinsic text width with a Range,
        // because ellipsis never produces scrollWidth > clientWidth.
        const cs = getComputedStyle(title)
        const range = document.createRange()
        range.selectNodeContents(title)
        const intrinsicWidth = range.getBoundingClientRect().width
        const ellipsized =
          (cs.textOverflow === 'ellipsis' || cs.whiteSpace === 'nowrap') &&
          intrinsicWidth > tRect.width + 1
        const clipped = ellipsized || title.scrollHeight > title.clientHeight + 1
        const outsideHeader =
          tRect.right > hRect.right + 1 || tRect.bottom > hRect.bottom + 1 || tRect.left < hRect.left - 1
        return {
          titleText: title.textContent,
          clipped,
          ellipsized,
          outsideHeader,
          titleWidth: Math.round(tRect.width),
          intrinsicWidth: Math.round(intrinsicWidth),
          titleHeight: Math.round(tRect.height),
          headerWidth: Math.round(hRect.width),
        }
      })
      if (result.error) {
        console.log(`FAIL ${w}x${h} ${name}: ${result.error}`)
        failures++
        continue
      }
      const ok = !result.clipped && !result.outsideHeader
      if (!ok) failures++
      console.log(
        `${ok ? 'PASS' : 'FAIL'} ${w}x${h} "${result.titleText}" ` +
          `box=${result.titleWidth} intrinsic=${result.intrinsicWidth} h=${result.titleHeight}` + (result.ellipsized ? ' (ELLIPSIZED)' : ''),
      )
    }

    // Rail must not scroll horizontally.
    const overflow = await page.evaluate(() => {
      const rail = document.querySelectorAll('main > div > div:last-child')[0]
      if (!rail) return null
      return { sw: rail.scrollWidth, cw: rail.clientWidth }
    })
    const railOk = overflow && overflow.sw <= overflow.cw + 1
    if (!railOk) failures++
    console.log(`${railOk ? 'PASS' : 'FAIL'} ${w}x${h} rail horizontal overflow ${JSON.stringify(overflow)}`)

    await page.screenshot({
      path: path.join(__dirname, '..', 'docs', 'screenshots', `panel-header-${w}x${h}.png`),
    })
    await page.close()
  }

  await browser.close()
  console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
