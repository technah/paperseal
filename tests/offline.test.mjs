import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// GitHub Pages serves a project under /repository-name/. A test at / would
// miss scope errors in worker registration, cached navigations and PDF assets.
const base = '/project-preview/'
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const mime = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
}

test('offline reload, PDF resources and form export under a repository subpath', async () => {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      if (!url.pathname.startsWith(base)) { res.writeHead(404).end(); return }
      const file = url.pathname.slice(base.length) || 'index.html'
      const data = await readFile(path.join(dist, file))
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(data)
    } catch { res.writeHead(404).end() }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined })
    const context = await browser.newContext()
    const page = await context.newPage()
    await page.goto('http://127.0.0.1:' + server.address().port + base)
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
    await context.setOffline(true)
    await page.reload()
    assert.match(await page.title(), /Paperseal/)

    const files = [
      'pdfjs/cmaps/Adobe-Japan1-6.bcmap', 'pdfjs/standard_fonts/LiberationSans-Regular.ttf',
      'pdfjs/wasm/openjpeg.wasm', 'pdfjs/iccs/CGATS001Compat-v2-micro.icc',
    ]
    for (const file of files) {
      const digest = await page.evaluate(async relative => {
        const response = await fetch(relative)
        if (!response.ok) throw new Error('Offline fetch failed: ' + relative)
        const hash = await crypto.subtle.digest('SHA-256', await response.arrayBuffer())
        return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('')
      }, file)
      assert.equal(digest, createHash('sha256').update(await readFile(path.join(dist, file))).digest('hex'), file)
    }

    const value = await page.evaluate(async () => {
      const { openPdf } = await import('./src/pdf-engine.js')
      const original = await openPdf(await (await fetch('./sample.pdf')).arrayBuffer())
      try {
        const edited = await original.exportPdf({ fields: { reviewer_name: 'Offline reviewer' } })
        const reopened = await openPdf(edited)
        try {
          return (await reopened.getPageInfo(1)).fields.find(field => field.name === 'reviewer_name')?.value
        } finally { await reopened.destroy() }
      } finally { await original.destroy() }
    })
    assert.equal(value, 'Offline reviewer')
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
  }
})
