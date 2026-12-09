import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Run after npm run build. All resources are read from the same static build.
const root = fileURLToPath(new URL('../', import.meta.url))
const dist = path.join(root, 'dist')
const read = (name, encoding) => readFile(path.join(dist, name), encoding)
const dataURL = async (file, type) => 'data:' + type + ';base64,' + (await read(file)).toString('base64')
const scriptSafe = value => JSON.stringify(value).replaceAll('<', '\\u003c')

function replaceRequired(source, search, replacement) {
  if (!source.includes(search)) throw new Error('Portable build expected: ' + search)
  return source.replace(search, () => replacement)
}

const resources = {}
const licences = [await readFile(path.join(root, 'LICENSE'), 'utf8')]
for (const group of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  for (const name of (await readdir(path.join(dist, 'pdfjs', group))).sort()) {
    const file = 'pdfjs/' + group + '/' + name
    if (name.startsWith('LICENSE')) licences.push(file + '\n' + await read(file, 'utf8'))
    else resources[group + '/' + name] = (await read(file)).toString('base64')
  }
}
for (const name of (await readdir(path.join(dist, 'vendor/licenses'))).sort()) {
  licences.push(name + '\n' + await read('vendor/licenses/' + name, 'utf8'))
}

const modules = {}
for (const name of (await readdir(path.join(dist, 'src'))).filter(name => name.endsWith('.js'))) {
  const file = 'src/' + name
  let source = await read(file, 'utf8')
  if (name === 'main.js') {
    source = replaceRequired(source, "fetch('./sample.pdf')", 'fetch(globalThis.papersealLocal.sample)')
    source = replaceRequired(source, "'serviceWorker' in navigator", 'false')
  }
  if (name === 'pdf-engine.js') {
    source = replaceRequired(source, "new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href", 'globalThis.papersealLocal.worker')
    source = replaceRequired(source, "new URL('../pdfjs/', import.meta.url).href", "'paperseal-resource:/'")
    source = replaceRequired(source, "wasmUrl: assets + 'wasm/'", 'useWorkerFetch: true, wasmUrl: globalThis.papersealLocal.wasmBase')
  }
  // Stable specifiers let blob modules use the same dependency graph as the web app.
  modules[file] = source.replace(/^(import\s+[^;]+?\s+from\s+)(['"])(\.[^'"]+)\2/gm,
    (_, declaration, quote, relative) => declaration + quote + 'paperseal/' +
      path.posix.normalize(path.posix.join('src', relative)) + quote)
}
for (const name of ['vendor/pdf.mjs', 'vendor/pdf-lib.esm.min.js']) modules[name] = await read(name, 'utf8')

let html = await read('index.html', 'utf8')
for (const link of [...html.matchAll(/<link rel="stylesheet" href="\.\/([^"]+)">/g)]) {
  const css = await read(link[1], 'utf8')
  html = html.replace(link[0], () => '<style>\n' + css + '\n</style>')
}

const icon = await dataURL('icons/app-192.png', 'image/png')
html = html.replace(/^[ \t]*<link rel="(?:manifest|apple-touch-icon)"[^>]+>\r?\n/gm, '')
html = replaceRequired(html, './icons/app-192.png', icon)
// Installation belongs to the hosted PWA. The portable file opens directly.
html = html.replace(/\s*<h3>Install on your device<\/h3><p>[^<]*<\/p>/, '')
const payload = {
  modules, resources,
  worker: await read('vendor/pdf.worker.min.mjs', 'utf8'),
  sample: (await read('sample.pdf')).toString('base64'),
}
const runtime = await readFile(new URL('./portable-runtime.js', import.meta.url), 'utf8')
html = replaceRequired(html, '<script type="module" src="./src/main.js"></script>', [
  '<script type="application/json" id="paperseal-licences">' + scriptSafe(licences) + '</script>',
  '<script type="application/json" id="paperseal-files">' + scriptSafe(payload) + '</script>',
  '<script>\n' + runtime + '\n</script>',
].join('\n'))

const target = path.join(root, 'outputs', 'Paperseal.html')
await mkdir(path.dirname(target), { recursive: true })
await writeFile(target, html)
console.log('Created outputs/Paperseal.html (' + (Buffer.byteLength(html) / 1e6).toFixed(2) + ' MB)')
