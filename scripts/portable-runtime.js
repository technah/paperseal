// This bootstrap is inlined by build-portable.mjs and runs in the browser.
// The PDF worker can request fonts, CMaps and decoders by their original names.
function installWorkerResourceURLs(urls, wasmBase) {
  const prefix = 'paperseal-resource:/'
  function resolve(input) {
    if (typeof input !== 'string') return input
    if (input.startsWith(prefix)) return urls[input.slice(prefix.length)] || input
    if (input.startsWith(wasmBase)) return urls['wasm/' + input.slice(wasmBase.length)] || input
    return input
  }
  const fetchResource = globalThis.fetch.bind(globalThis)
  globalThis.fetch = (input, options) => fetchResource(resolve(input), options)
  // PDF.js reads its colour profiles and colour-conversion WASM synchronously.
  const open = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (method, url, ...options) {
    return open.call(this, method, resolve(url), ...options)
  }
}

// The address of a module worker must stay short enough for file: browsers.
// Send the font and decoder data in the first message rather than the URL.
function receiveResources(install) {
  if (typeof document !== 'undefined') {
    install(globalThis.papersealLocal.urls, globalThis.papersealLocal.wasmBase)
    return
  }
  self.addEventListener('message', function initialise(event) {
    if (event.data?.type !== 'paperseal-resources') return
    event.stopImmediatePropagation()
    self.removeEventListener('message', initialise)
    install(event.data.urls, event.data.wasmBase)
  })
}

async function startPortable() {
  const element = document.getElementById('paperseal-files')
  const files = JSON.parse(element.textContent)
  element.remove()
  const scriptURL = source => URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  function binaryURL(base64, type) {
    const raw = atob(base64)
    const bytes = new Uint8Array(raw.length)
    for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index)
    return URL.createObjectURL(new Blob([bytes], { type }))
  }
  const urls = {}
  const types = { wasm: 'application/wasm', js: 'text/javascript', ttf: 'font/ttf' }
  for (const [file, data] of Object.entries(files.resources)) {
    const ext = file.split('.').pop()
    // A file: document and a data: worker have separate opaque origins.
    // Self-contained data URLs can be read from either context.
    urls[file] = 'data:' + (types[ext] || 'application/octet-stream') + ';base64,' + data
  }
  // PDF.js appends a filename to its wasmUrl. Binary reads are remapped above.
  // Its dynamic import of the JS fallback resolves to the data before the hash.
  const wasmBase = urls['wasm/openjpeg_nowasm_fallback.js'] + '#/'
  const prelude = '(' + receiveResources.toString() + ')(' + installWorkerResourceURLs.toString() + ');\n'
  globalThis.papersealLocal = {
    sample: binaryURL(files.sample, 'application/pdf'),
    worker: 'data:text/javascript;charset=utf-8,' + encodeURIComponent(prelude + files.worker),
    urls, wasmBase,
  }
  const embeddedWorker = globalThis.papersealLocal.worker
  const NativeWorker = globalThis.Worker
  globalThis.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options)
      if (url === embeddedWorker) this.postMessage({ type: 'paperseal-resources', urls, wasmBase })
    }
  }
  const imports = {}
  for (const [name, source] of Object.entries(files.modules)) imports['paperseal/' + name] = scriptURL(source)
  const map = document.createElement('script')
  map.type = 'importmap'
  map.textContent = JSON.stringify({ imports })
  document.head.append(map)
  // This worker is fully embedded. It can launch directly from a file: page
  // without an extra cross-origin CDN wrapper.
  const { PDFWorker } = await import(imports['paperseal/vendor/pdf.mjs'])
  const sameOrigin = PDFWorker._isSameOrigin
  PDFWorker._isSameOrigin = (base, candidate) => candidate === globalThis.papersealLocal.worker || sameOrigin(base, candidate)
  await import(imports['paperseal/src/main.js'])
}

startPortable().catch(error => {
  document.getElementById('filename').textContent = 'Unable to start Paperseal'
  document.getElementById('file-info').textContent = 'Open this file in a current desktop browser. ' + error.message
})
