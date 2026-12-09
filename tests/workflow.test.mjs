import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { chromium, firefox, webkit } from 'playwright';
import { expect } from 'playwright/test';

// Run after npm run build. TEST_BROWSER accepts chromium, firefox or webkit.
// BROWSER_EXECUTABLE_PATH selects a locally installed browser executable.
let browser, server, address;
const browserName = process.env.TEST_BROWSER || 'chromium';
const engines = { chromium, firefox, webkit };

before(async () => {
  assert.ok(engines[browserName], 'Unknown TEST_BROWSER');
  browser = await engines[browserName].launch({
    executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined,
    headless: true,
  });
  server = spawn(process.execPath, ['scripts/serve.mjs', '0'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: server.stdout });
  try {
    for await (const line of lines) {
      const match = line.match(/https?:\/\/[^\s]+/);
      if (match) { address = match[0]; break; }
    }
    assert.ok(address, 'The local preview server must print its address.');
  } finally {
    lines.close();
  }
});

after(async () => {
  if (server && server.exitCode === null) {
    const closed = once(server, 'close');
    server.kill();
    await closed;
  }
  await browser?.close();
});

async function workspace(t, options) {
  const context = await browser.newContext(options);
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [], externalRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && url.origin !== new URL(address).origin) {
      externalRequests.push(url.origin);
    }
  });
  t.after(() => {
    assert.deepEqual(errors, [], 'No uncaught application errors');
    assert.deepEqual(externalRequests, [], 'The app must work entirely on its own origin.');
  });
  await page.goto(address);
  await expect(page.getByRole('img', { name: 'PDF page 1', exact: true })).toBeVisible({ timeout: 20000 });
  await expect(page.locator('#pages-total')).toHaveText('2');
  return { context, page };
}

const field = (page, name) => page.locator('.pe-field[data-field="' + name + '"]');
const toolButton = (page, tool) => page.locator('button[data-tool="' + tool + '"]');
const choose = (page, tool) => toolButton(page, tool).click();

async function pageNumber(page, number) {
  const current = Number(await page.locator('#page-number').inputValue());
  if (current !== number) {
    await page.getByRole('button', { name: number > current ? 'Next page' : 'Previous page' }).click();
  }
  await expect(page.getByRole('img', { name: 'PDF page ' + number, exact: true })).toBeVisible();
}

// Position the target inside the document scroller, then use a real pointer.
// The fractions refer to the rendered page and are independent of zoom and DPI.
async function pointOnPage(page, x, y, touch = false) {
  const point = await page.locator('.pe-page').evaluate((paper, target) => {
    const view = paper.closest('.pe-viewer');
    const viewport = view.getBoundingClientRect();
    let rect = paper.getBoundingClientRect();
    view.scrollTop += rect.top + target.y * rect.height - viewport.top - viewport.height / 2;
    view.scrollLeft += rect.left + target.x * rect.width - viewport.left - viewport.width / 2;
    rect = paper.getBoundingClientRect();
    return { x: rect.left + target.x * rect.width, y: rect.top + target.y * rect.height };
  }, { x, y });
  if (touch) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
}

// Count the dark pixels on the PDF canvas alone. This verifies that each mark
// became visible PDF content, independent of the editor's DOM overlays.
async function countInk(page, areas) {
  return page.locator('.pe-page-pixels').evaluate((canvas, rectangles) => {
    const ctx = canvas.getContext('2d');
    return rectangles.map(([left, top, right, bottom]) => {
      const x = Math.floor(left * canvas.width), y = Math.floor(top * canvas.height);
      const w = Math.ceil((right-left) * canvas.width), h = Math.ceil((bottom-top) * canvas.height);
      const data = ctx.getImageData(x, y, w, h).data;
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.max(data[i], data[i+1], data[i+2]) < 145) dark++;
      }
      return dark;
    });
  }, areas);
}

async function exportFile(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export PDF' }).click(),
  ]);
  assert.equal(await download.failure(), null);
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks);
}

test('fill, annotate, sign, export, validate and reopen a document', { timeout: 90000 }, async t => {
  const { page } = await workspace(t, { viewport: { width: 1350, height: 940 } });
  t.diagnostic(browserName + ' ' + browser.version());
  const firstAreas = [[.10,.709,.54,.753], [.68,.71,.76,.75], [.11,.775,.50,.84]];
  const secondAreas = [[.54,.836,.91,.915]];
  const beforeFirst = await countInk(page, firstAreas);

  await field(page, 'reviewer_name').fill('Morgan Lane');
  await field(page, 'review_date').fill('9 December 2026');
  await field(page, 'design_approved').check();
  await choose(page, 'text');
  await pointOnPage(page, .12, .73);
  const textEditor = page.getByRole('dialog', { name: 'Add text' });
  await textEditor.getByLabel('Text', { exact: true }).fill('Revision reviewed');
  await textEditor.getByRole('button', { name: 'Place text' }).click();
  await expect(page.locator('.pe-mark-text')).toContainText('Revision reviewed');

  await choose(page, 'check');
  await pointOnPage(page, .72, .73);
  await expect(page.locator('.pe-mark-check')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.pe-mark-check')).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.locator('.pe-mark-check')).toHaveCount(1);

  await choose(page, 'signature');
  const signature = page.getByRole('dialog', { name: 'Create signature' });
  await signature.getByText('Type', { exact: true }).click();
  await signature.getByLabel('Your name').fill('Morgan Lane');
  await signature.getByRole('button', { name: 'Use signature' }).click();
  await expect(toolButton(page, 'signature')).toHaveAttribute('aria-pressed', 'true');
  await pointOnPage(page, .30, .815);
  await expect(page.locator('.pe-mark-signature')).toHaveCount(1);
  await pageNumber(page, 2);
  const beforeSecond = await countInk(page, secondAreas);
  const notes = 'Review complete.\nRetain the timber screens.';
  await field(page, 'review_notes').fill(notes);
  await choose(page, 'signature');
  await expect(signature.getByRole('button', { name: 'Use signature' })).toBeDisabled();
  const pad = await signature.locator('canvas').boundingBox();
  assert.ok(pad);
  const path = [[.22,.70],[.29,.25],[.32,.68],[.40,.36],[.44,.68],[.56,.52],[.72,.60]];
  await page.mouse.move(pad.x + pad.width * path[0][0], pad.y + pad.height * path[0][1]);
  await page.mouse.down();
  for (const [x,y] of path.slice(1)) await page.mouse.move(pad.x + pad.width*x, pad.y + pad.height*y, { steps: 4 });
  await page.mouse.up();
  await signature.getByRole('button', { name: 'Use signature' }).click();
  await expect(toolButton(page, 'signature')).toHaveAttribute('aria-pressed', 'true');
  await pointOnPage(page, .72, .865);
  await expect(page.locator('.pe-mark-signature')).toHaveCount(1);

  await pageNumber(page, 1);
  await expect(field(page, 'reviewer_name')).toHaveValue('Morgan Lane');
  const bytes = await exportFile(page);
  const output = await PDFDocument.load(bytes);
  assert.equal(output.getPageCount(), 2);
  const form = output.getForm();
  assert.equal(form.getTextField('reviewer_name').getText(), 'Morgan Lane');
  assert.equal(form.getTextField('review_date').getText(), '9 December 2026');
  assert.equal(form.getCheckBox('design_approved').isChecked(), true);
  assert.equal(form.getTextField('review_notes').getText().replace(/\r\n?/g, '\n'), notes);
  await page.locator('#file-picker').setInputFiles({
    name: 'reviewed.pdf', mimeType: 'application/pdf', buffer: bytes,
  });
  await expect(page.locator('#filename')).toHaveText('reviewed.pdf');
  await expect(field(page, 'reviewer_name')).toHaveValue('Morgan Lane');
  await expect(field(page, 'design_approved')).toBeChecked();
  await expect(page.locator('.pe-mark')).toHaveCount(0);
  const afterFirst = await countInk(page, firstAreas);
  for (const [i, mark] of ['text', 'checkmark', 'typed signature'].entries()) {
    assert.ok(afterFirst[i] > beforeFirst[i] + 8, mark + ' must appear in the saved page at its placed position.');
  }
  await pageNumber(page, 2);
  const afterSecond = await countInk(page, secondAreas);
  assert.ok(afterSecond[0] > beforeSecond[0] + 8, 'The drawn signature must appear on page two.');
  await expect(field(page, 'review_notes')).toHaveValue(notes);
});

test('phone touch layout works in portrait and landscape with keyboard-accessible dialogs', { timeout: 60000 }, async t => {
  const { page } = await workspace(t, {
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: browserName !== 'firefox', hasTouch: true,
  });
  const overflowsWindow = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  assert.equal(await overflowsWindow(), false, 'Portrait controls fit horizontally.');
  await expect(page.getByRole('button', { name: 'Open PDF' })).toBeVisible();
  await page.getByRole('button', { name: 'Help and keyboard shortcuts' }).tap();
  await expect(page.locator('#help-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#help-dialog')).toBeHidden();
  await page.locator('[data-tool="check"]').tap();
  await pointOnPage(page, .72, .73, true);
  await expect(page.locator('.pe-mark-check')).toHaveCount(1);
  await page.locator('[data-tool="signature"]').tap();
  const signature = page.getByRole('dialog', { name: 'Create signature' });
  await signature.getByText('Type', { exact: true }).tap();
  await signature.getByLabel('Your name').fill('Morgan Lane');
  await signature.getByRole('button', { name: 'Use signature' }).tap();
  await expect(toolButton(page, 'signature')).toHaveAttribute('aria-pressed', 'true');
  await pointOnPage(page, .30, .815, true);
  await expect(page.locator('.pe-mark-signature')).toHaveCount(1);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.getByRole('button', { name: 'Fit page width' }).tap();
  await expect(page.getByRole('img', { name:'PDF page 1', exact:true })).toBeVisible();
  assert.equal(await overflowsWindow(), false, 'Landscape controls fit horizontally.');
  await pageNumber(page, 2);
  await field(page, 'review_notes').fill('Reviewed on a phone.');
  await expect(field(page, 'review_notes')).toHaveValue('Reviewed on a phone.');
});
