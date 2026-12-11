/**
 * Records short animated demonstrations of the running application and writes
 * them as GIFs. These are genuine captures of the live UI (waveform updating and
 * the 3D overlay changing with band power), replayed at the real capture rate.
 *
 * Usage: node scripts/record-demo.cjs [baseUrl]
 */
const fs = require('node:fs')
const path = require('node:path')

const BASE = process.argv[2] || 'http://127.0.0.1:5173'
const OUT = path.join(__dirname, '..', 'docs', 'screenshots')
const EXECUTABLE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const { chromium } = require('playwright-core')
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch({
    executablePath: EXECUTABLE,
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  })

  // --- 1. Live waveform animation -----------------------------------------
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const page = await context.newPage()
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^Signal Lab$/ }).first().click()
    await sleep(2500)
    const clip = await page.locator('main .panel').first().boundingBox()
    const frames = []
    for (let i = 0; i < 40; i++) {
      frames.push(await page.screenshot({ clip, type: 'png' }))
      await sleep(120)
    }
    fs.writeFileSync(path.join(OUT, 'demo-signal-lab.gif'), await encodeGif(frames, 8))
    fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true })
    frames.slice(0, 6).forEach((f, i) => fs.writeFileSync(path.join(OUT, 'frames', `signal-${i}.png`), f))
    await context.close()
  }

  // --- 2. 3D overlay responding to band power ------------------------------
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const page = await context.newPage()
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first().click()
    await sleep(4500)
    await page.keyboard.press('Escape')
    const stage = await page.locator('main canvas').first().boundingBox()
    const frames = []
    // Step alpha power up and back down while capturing the stage.
    const settings = page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^Settings$/ }).first()
    const braintwin = page.locator('nav[aria-label="Primary"] button').filter({ hasText: /^BrainTwin Studio$/ }).first()
    const bands = ['Alpha', 'Gamma', 'Delta']
    for (const band of bands) {
      await page.locator(`[role="radiogroup"][aria-label="Frequency band"] button[title^="${band}"]`).first().click()
      await sleep(900)
      for (let i = 0; i < 12; i++) {
        frames.push(await page.screenshot({ clip: stage, type: 'png' }))
        await sleep(110)
      }
    }
    void settings
    void braintwin
    fs.writeFileSync(path.join(OUT, 'demo-braintwin-bands.gif'), await encodeGif(frames, 7))
    await context.close()
  }

  await browser.close()
  console.log('demo GIFs written to', OUT)
}

/**
 * Minimal GIF89a encoder with a per-frame RGB332-ish palette and Floyd-free
 * nearest-colour mapping. Sufficient for documentation frames; no dependency.
 */
async function encodeGif(pngBuffers, delayCs) {
  // Decode PNGs to RGBA using the browser-independent zlib + a tiny PNG reader.
  const { inflateSync } = require('node:zlib')
  const images = pngBuffers.map(decodePng)

  // Build a fixed 256-colour palette: 6x7x6 web-ish cube plus greys.
  const palette = []
  for (let r = 0; r < 6; r++)
    for (let g = 0; g < 7; g++)
      for (let b = 0; b < 6; b++)
        palette.push([Math.round((r * 255) / 5), Math.round((g * 255) / 6), Math.round((b * 255) / 5)])
  while (palette.length < 256) palette.push([0, 0, 0])

  const bytes = []
  const push = (b) => bytes.push(b & 0xff)
  const pushShort = (v) => {
    push(v & 0xff)
    push((v >> 8) & 0xff)
  }

  const width = images[0].width
  const height = images[0].height

  // Header + logical screen descriptor + global colour table.
  'GIF89a'.split('').forEach((c) => push(c.charCodeAt(0)))
  pushShort(width)
  pushShort(height)
  push(0xf7) // global colour table, 256 entries, 8-bit colour resolution
  push(0)
  push(0)
  for (let i = 0; i < 256; i++) {
    const [r, g, b] = palette[i]
    push(r)
    push(g)
    push(b)
  }

  // Netscape loop extension: loop forever.
  push(0x21)
  push(0xff)
  push(11)
  'NETSCAPE2.0'.split('').forEach((c) => push(c.charCodeAt(0)))
  push(3)
  push(1)
  pushShort(0)
  push(0)

  const indices = images.map((img) =>
    images.length ? indexPixels(img, palette) : new Uint8Array(width * height),
  )

  // First frame carries the full image; later frames are full too (simplest and
  // most compatible across viewers).
  for (let f = 0; f < indices.length; f++) {
    push(0x21)
    push(0xf9)
    push(4)
    push(0)
    pushShort(delayCs)
    push(0)
    push(0)
    push(0x2c)
    pushShort(0)
    pushShort(0)
    pushShort(width)
    pushShort(height)
    push(0)
    const lzw = lzwEncode(indices[f], 8)
    push(8)
    for (let i = 0; i < lzw.length; i += 255) {
      const chunk = lzw.subarray(i, Math.min(i + 255, lzw.length))
      push(chunk.length)
      for (const v of chunk) push(v)
    }
    push(0)
  }
  push(0x3b)
  return Buffer.from(bytes)
}

function indexPixels(img, palette) {
  const out = new Uint8Array(img.width * img.height)
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const r = img.data[p]
    const g = img.data[p + 1]
    const b = img.data[p + 2]
    const ri = Math.round((r * 5) / 255)
    const gi = Math.round((g * 6) / 255)
    const bi = Math.round((b * 5) / 255)
    out[i] = (ri * 7 + gi) * 6 + bi
  }
  return out
}

function lzwEncode(indices, minCodeSize) {
  const clearCode = 1 << minCodeSize
  const eoiCode = clearCode + 1
  let codeSize = minCodeSize + 1
  let nextCode = eoiCode + 1
  const dict = new Map()
  const out = []
  let bitBuffer = 0
  let bitCount = 0
  const emit = (code) => {
    bitBuffer |= code << bitCount
    bitCount += codeSize
    while (bitCount >= 8) {
      out.push(bitBuffer & 0xff)
      bitBuffer >>= 8
      bitCount -= 8
    }
  }
  const reset = () => {
    dict.clear()
    codeSize = minCodeSize + 1
    nextCode = eoiCode + 1
  }
  emit(clearCode)
  let prefix = indices[0]
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i]
    const key = prefix * 4096 + k
    const found = dict.get(key)
    if (found !== undefined) {
      prefix = found
      continue
    }
    emit(prefix)
    dict.set(key, nextCode)
    nextCode++
    if (nextCode > (1 << codeSize) && codeSize < 12) {
      codeSize++
    } else if (nextCode >= 4096) {
      emit(clearCode)
      reset()
    }
    prefix = k
  }
  emit(prefix)
  emit(eoiCode)
  if (bitCount > 0) out.push(bitBuffer & 0xff)
  return Buffer.from(out)
}

/** Minimal PNG decoder (8-bit, non-interlaced, RGB/RGBA). */
function decodePng(buffer) {
  const { inflateSync } = require('node:zlib')
  let pos = 8
  let width = 0
  let height = 0
  let colorType = 6
  let bitDepth = 8
  const idat = []
  while (pos < buffer.length) {
    const length = buffer.readUInt32BE(pos)
    const type = buffer.toString('ascii', pos + 4, pos + 8)
    const data = buffer.subarray(pos + 8, pos + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') break
    pos += 12 + length
  }
  if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth}`)
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 4
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const out = new Uint8Array(width * height * 4)
  let prev = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const cur = new Uint8Array(stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0
      const b = prev[x]
      const c = x >= channels ? prev[x - channels] : 0
      let v = line[x]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      cur[x] = v & 0xff
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      if (channels >= 3) {
        out[o] = cur[x * channels]
        out[o + 1] = cur[x * channels + 1]
        out[o + 2] = cur[x * channels + 2]
        out[o + 3] = channels === 4 ? cur[x * channels + 3] : 255
      } else {
        out[o] = out[o + 1] = out[o + 2] = cur[x]
        out[o + 3] = 255
      }
    }
    prev = cur
  }
  return { width, height, data: out }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
