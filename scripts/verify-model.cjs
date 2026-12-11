/**
 * Verifies that the bundled anatomy model is byte-identical to the pinned
 * BodyParts3D-derived runtime asset recorded in docs/reuse/brain-model-manifest.json.
 *
 * Run: npm run verify:model
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const root = path.join(__dirname, '..')
const manifestPath = path.join(root, 'docs', 'reuse', 'brain-model-manifest.json')
const modelPath = path.join(root, 'public', 'models', 'brain.glb')

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
const bytes = fs.readFileSync(modelPath)
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')

const expected = manifest.runtime.sha256
const expectedBytes = manifest.runtime.bytes
const ok = sha256 === expected && bytes.length === expectedBytes

console.log(`model      : ${path.relative(root, modelPath)}`)
console.log(`bytes      : ${bytes.length} (expected ${expectedBytes})`)
console.log(`sha256     : ${sha256}`)
console.log(`expected   : ${expected}`)
console.log(`license    : ${manifest.license} — ${manifest.credit}`)
console.log(ok ? 'OK: model matches pin' : 'FAIL: model does not match pin')
process.exit(ok ? 0 : 1)
