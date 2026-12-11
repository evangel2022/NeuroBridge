/**
 * Generates the NeuroBridge Studio app icon set with no runtime dependencies.
 *
 * A PNG payload inside an ICO container (ICO format 3.00 entry with a full
 * 32-bit BMP-style header replaced by PNG) is accepted by Windows Vista+ and by
 * Tauri's `tauri-winres` step, so we avoid pulling in an image toolchain.
 *
 * Usage: node scripts/make-icons.cjs [outDir]
 */
const fs = require('node:fs')
const path = require('node:path')
const { deflateSync, crc32 } = require('node:zlib')

/** Pack one PNG chunk: length, type, data, CRC32 over type+data. */
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typed) >>> 0)
  return Buffer.concat([len, typed, crc])
}

/** Encode an RGBA pixel callback into an 8-bit truecolour+alpha PNG. */
function png(size, pixel) {
  const stride = size * 4 + 1
  const raw = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0 // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y, size)
      const o = y * stride + 1 + x * 4
      raw[o] = r
      raw[o + 1] = g
      raw[o + 2] = b
      raw[o + 3] = a
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // colour type: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Wrap PNG buffers in an ICO container. */
function ico(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(entries.length, 4)
  let offset = 6 + entries.length * 16
  const dir = entries.map(({ size, data }) => {
    const e = Buffer.alloc(16)
    e[0] = size >= 256 ? 0 : size
    e[1] = size >= 256 ? 0 : size
    e.writeUInt16LE(1, 4) // colour planes
    e.writeUInt16LE(32, 6) // bits per pixel
    e.writeUInt32LE(data.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += data.length
    return e
  })
  return Buffer.concat([header, ...dir, ...entries.map((e) => e.data)])
}

const mix = (a, b, t) => Math.round(a + (b - a) * Math.min(1, Math.max(0, t)))

/**
 * NeuroBridge mark: a deep-navy rounded tile, a restrained cyan sensor ring,
 * and a violet→teal "bridge" arc joining the two hemispheres.
 */
function pixel(x, y, size) {
  const c = (size - 1) / 2
  const R = size / 2
  const dx = (x - c) / R
  const dy = (y - c) / R
  const d = Math.hypot(dx, dy)
  if (d > 1) return [0, 0, 0, 0]

  let r = 8
  let g = 13
  let b = 26

  // Sensor ring.
  if (Math.abs(d - 0.7) < 0.055) [r, g, b] = [34, 211, 238]

  // Bridge arc.
  const arc = Math.hypot(dx, dy + 0.24)
  if (Math.abs(arc - 0.46) < 0.045 && dy < -0.01) {
    const t = x / size
    r = mix(139, 20, t)
    g = mix(92, 184, t)
    b = mix(246, 166, t)
  }

  // Centre node.
  if (d < 0.1) [r, g, b] = [165, 243, 252]

  const edge = Math.min(1, ((1 - d) * size) / 2)
  return [r, g, b, Math.round(255 * edge)]
}

const outDir = process.argv[2] || path.join(__dirname, '..', 'src-tauri', 'icons')
fs.mkdirSync(outDir, { recursive: true })
const write = (name, buf) => fs.writeFileSync(path.join(outDir, name), buf)

for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
  write(`${size}x${size}.png`, png(size, pixel))
}
write('icon.png', png(512, pixel))
write('128x128@2x.png', png(256, pixel))
write('icon.ico', ico([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, data: png(size, pixel) }))))

// macOS bundle icon (unused on Windows but required when bundling on macOS).
write('icon.icns', png(512, pixel))
console.log(`icons written to ${outDir}`)
