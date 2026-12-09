import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PDFDocument } from 'pdf-lib'
import { chromium } from 'playwright'

test('standalone HTML opens and exports directly from disk while offline', async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined })
  try {
    const context = await browser.newContext({ offline: true })
    const page = await context.newPage()
    const external = [], errors = []
    context.on('request', request => {
      if (/^https?:/.test(request.url())) external.push(request.url())
    })
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(new URL('../outputs/Paperseal.html', import.meta.url).href)
    const field = page.locator('.pe-field[data-field="reviewer_name"]')
    await field.fill('Offline signature review')

    // A file: origin can block modules or cross-origin blob URLs inside workers.
    const worker = page.workers().at(-1)
    assert.ok(worker, 'The PDF renderer must run in a dedicated worker')
    const font = await worker.evaluate(async () => {
      const response = await fetch('paperseal-resource:/standard_fonts/LiberationSans-Regular.ttf')
      return new Uint8Array(await response.arrayBuffer()).slice(0, 4).join(',')
    })
    assert.equal(font, '0,1,0,0')
    const saved = page.waitForEvent('download')
    await page.locator('#export').click()
    const download = await saved
    const bytes = await readFile(await download.path())
    const result = await PDFDocument.load(bytes)
    assert.equal(result.getPageCount(), 2)
    assert.equal(result.getForm().getTextField('reviewer_name').getText(), 'Offline signature review')
    await page.locator('#file-picker').setInputFiles({
      name: 'Reopened export.pdf', mimeType: 'application/pdf', buffer: bytes,
    })
    await page.waitForFunction(() => document.getElementById('filename').textContent === 'Reopened export.pdf')
    assert.equal(await field.inputValue(), 'Offline signature review')
    assert.deepEqual(errors, [])
    assert.deepEqual(external, [])
  } finally { await browser.close() }
})
