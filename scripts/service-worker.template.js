/* Built by scripts/build-offline.mjs. URLs are relative to this installation. */
const build = /* BUILD_CONFIG */ null
const scope = self.registration.scope
const prefix = 'paperseal:' + scope + ':'
const name = prefix + build.version
const shell = new Set(build.shell)
let supportBytes

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name)
    // Reload prevents an old unversioned script from entering a new cache.
    const requests = build.shell.map(file => new Request(new URL(file, scope), { cache: 'reload' }))
    await cache.addAll(requests)
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const obsolete = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== name)
    await Promise.all(obsolete.map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})

const contentTypes = {
  wasm: 'application/wasm',
  js: 'text/javascript',
  mjs: 'text/javascript',
  ttf: 'font/ttf',
}

async function readSupportFile(relative, request) {
  if (!supportBytes) {
    supportBytes = (async () => {
      const cache = await caches.open(name)
      const packed = await cache.match(new URL(build.pack, scope))
      if (!packed) throw new Error('Missing PDF resources')
      return new Uint8Array(await packed.arrayBuffer())
    })().catch(error => {
      supportBytes = undefined
      throw error
    })
  }
  try {
    const bytes = await supportBytes
    const [offset, length] = build.support[relative]
    const extension = relative.split('.').pop()
    return new Response(bytes.subarray(offset, offset + length), {
      headers: { 'Content-Type': contentTypes[extension] || 'application/octet-stream' },
    })
  } catch {
    return fetch(request)
  }
}

self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return
  const url = new URL(request.url)
  let relative = url.pathname.slice(new URL(scope).pathname.length)
  if (!relative && request.mode === 'navigate') relative = 'index.html'

  if (Object.hasOwn(build.support, relative)) {
    event.respondWith(readSupportFile(relative, request))
  } else if (shell.has(relative)) {
    event.respondWith((async () => {
      const cache = await caches.open(name)
      return (await cache.match(new URL(relative, scope))) || fetch(request)
    })())
  }
})
