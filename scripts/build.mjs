import { cp, mkdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeOfflineWorker } from './build-offline.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = path.join(root, 'dist')
const require = createRequire(import.meta.url)
const pdfjs = path.dirname(require.resolve('pdfjs-dist/package.json'))
const pdfLib = path.dirname(require.resolve('pdf-lib/package.json'))
const pdfLibRequire = createRequire(path.join(pdfLib, 'package.json'))

await rm(output, { recursive: true, force: true })
await mkdir(path.join(output, 'vendor', 'licenses'), { recursive: true })
await cp(path.join(root, 'public'), output, { recursive: true })
await cp(path.join(root, 'src'), path.join(output, 'src'), { recursive: true })
await cp(path.join(root, 'index.html'), path.join(output, 'index.html'))
await cp(path.join(root, 'LICENSE'), path.join(output, 'LICENSE'))

const vendor = path.join(output, 'vendor')
await cp(path.join(pdfjs, 'legacy/build/pdf.min.mjs'), path.join(vendor, 'pdf.mjs'))
await cp(path.join(pdfjs, 'legacy/build/pdf.worker.min.mjs'), path.join(vendor, 'pdf.worker.min.mjs'))
await cp(path.join(pdfLib, 'dist/pdf-lib.esm.min.js'), path.join(vendor, 'pdf-lib.esm.min.js'))
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp(path.join(pdfjs, folder), path.join(output, 'pdfjs', folder), { recursive: true })
}

// The browser bundles contain code from these published packages.
const dependencyLicences = [
  [pdfjs, 'LICENSE', 'pdfjs-dist.txt'],
  [pdfLib, 'LICENSE.md', 'pdf-lib.txt'],
  [path.dirname(pdfLibRequire.resolve('tslib')), 'LICENSE.txt', 'tslib.txt'],
  [path.dirname(pdfLibRequire.resolve('pako/package.json')), 'LICENSE', 'pako.txt'],
  [path.dirname(pdfLibRequire.resolve('@pdf-lib/standard-fonts/package.json')), 'LICENSE.md', 'pdf-lib-standard-fonts.txt'],
  [path.dirname(pdfLibRequire.resolve('@pdf-lib/upng/package.json')), 'LICENSE', 'pdf-lib-upng.txt'],
]
for (const [folder, filename, outputName] of dependencyLicences) {
  await cp(path.join(folder, filename), path.join(vendor, 'licenses', outputName))
}

await writeOfflineWorker(output)
console.log('Built Paperseal in dist/')
