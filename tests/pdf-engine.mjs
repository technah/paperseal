import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = process.env.PAPERSEAL_BUILD_DIR || path.join(root, 'dist');
const server = createServer(async (req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname;
  if (name === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><title>PDF engine test</title>');
    return;
  }
  const file = path.resolve(dist, '.' + name);
  if (!file.startsWith(dist + path.sep)) { res.writeHead(400).end(); return; }
  try {
    const data = await readFile(file);
    const type = name.endsWith('.mjs') || name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type }).end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH || undefined });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + server.address().port);
  const results = await page.evaluate(async () => {
    const { openPdf } = await import('/src/pdf-engine.js');
    const { PDFDocument, PDFName, degrees } = await import('/vendor/pdf-lib.esm.min.js');
    const pdf = await PDFDocument.create();
    const pages = [];
    for (const rotation of [0, 90, 180, 270]) {
      const page = pdf.addPage([420, 370]);
      page.setCropBox(26, 32, 331, 295);
      page.setRotation(degrees(rotation));
      page.node.set(PDFName.of('UserUnit'), pdf.context.obj(2));
      pages.push(page);
    }
    const form = pdf.getForm();
    const txt = form.createTextField('name');
    txt.setText('Original');
    txt.addToPage(pages[0], { x: 90, y: 210, width: 100, height: 18 });
    txt.addToPage(pages[2], { x: 90, y: 210, width: 100, height: 18 });
    const cb = form.createCheckBox('accepted');
    cb.addToPage(pages[0], { x: 55, y: 165 });
    const radio = form.createRadioGroup('method');
    radio.addOptionToPage('Pickup', pages[0], { x: 80, y: 120 });
    radio.addOptionToPage('Post', pages[1], { x: 110, y: 120 });
    radio.select('Pickup');
    const list = form.createOptionList('colours');
    list.setOptions(['Red', 'Green', 'Blue']);
    list.enableMultiselect();
    list.addToPage(pages[0], { x: 75, y: 50, width: 90, height: 50 });
    const choice = form.createDropdown('day');
    choice.setOptions(['Friday', 'Saturday']);
    choice.select('Friday');
    choice.addToPage(pages[0], { x: 210, y: 70, width: 80, height: 15 });
    const source = await pdf.save();
    const session = await openPdf(source);
    const original = await session.exportPdf();
    const secondOption = (await session.getPageInfo(2)).fields.find(f => f.name === 'method').optionValue;
    const fields = { name: 'Updated', accepted: true, method: secondOption, colours: ['Green', 'Blue'], day: 'Saturday' };
    const canvas = document.createElement('canvas');
    canvas.width = 60; canvas.height = 40;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'red'; ctx.fillRect(0, 0, 30, 40);
    ctx.fillStyle = 'blue'; ctx.fillRect(30, 0, 30, 40);
    const dataUrl = canvas.toDataURL('image/png');
    const marks = pages.map((_, i) => ({ type: 'signature', page: i + 1, x: 35, y: 40, width: 60, height: 40, dataUrl }));
    marks.push({ type: 'text', page: 4, x: 150, y: 130, width: 90, height: 25, text: 'Signed copy', fontSize: 12 });
    marks.push({ type: 'check', page: 3, x: 150, y: 130, width: 18, height: 18 });
    const output = await session.exportPdf({ fields, marks });
    const reopened = await openPdf(output);
    const colours = [];
    for (let page = 1; page <= 4; page++) {
      const dest = document.createElement('canvas');
      await reopened.renderPage(page, dest);
      const out = dest.getContext('2d');
      colours.push([Array.from(out.getImageData(47, 50, 1, 1).data), Array.from(out.getImageData(83, 50, 1, 1).data)]);
    }
    const result = await PDFDocument.load(output);
    const values = result.getForm();
    const layer = document.createElement('div');
    document.body.append(layer);
    await reopened.renderTextLayer(4, layer);
    const reexport = await session.exportPdf({ fields: { name: 'Καβάλα' } });
    const independent = (await PDFDocument.load(reexport)).getForm();
    const signed = await PDFDocument.create();
    signed.addPage();
    const sig = signed.context.obj({ Type: 'Sig', ByteRange: [0, 10, 34, 10], Contents: PDFName.of('placeholder') });
    signed.catalog.set(PDFName.of('FixtureSignature'), signed.context.register(sig));
    const protectedSession = await openPdf(await signed.save());
    let prevented = false;
    try { await protectedSession.exportPdf({ marks: [marks[0]] }); } catch (e) { prevented = /digital signature/i.test(e.message); }
    const restored = await reopened.getPageInfo(3);
    await Promise.all([session.destroy(), reopened.destroy(), protectedSession.destroy()]);
    return {
      unchanged: original.every((b, i) => b === source[i]) && original.length === source.length,
      text: values.getTextField('name').getText(), checkbox: values.getCheckBox('accepted').isChecked(),
      radio: values.getRadioGroup('method').getSelected(), multi: values.getOptionList('colours').getSelected(),
      dropdown: values.getDropdown('day').getSelected(), independent: independent.getTextField('name').getText(),
      independentCheckbox: independent.getCheckBox('accepted').isChecked(),
      duplicate: restored.fields.find(f => f.name === 'name').value, selectable: layer.textContent, colours, prevented,
    };
  });
  assert.equal(results.unchanged, true);
  assert.equal(results.text, 'Updated');
  assert.equal(results.duplicate, 'Updated');
  assert.equal(results.checkbox, true);
  assert.equal(results.radio, 'Post');
  assert.deepEqual(results.dropdown, ['Saturday']);
  assert.deepEqual(results.multi, ['Green', 'Blue']);
  assert.equal(results.independent, 'Καβάλα');
  assert.match(results.selectable, /Signed copy/);
  assert.equal(results.independentCheckbox, false);
  assert.equal(results.prevented, true);
  for (const [left, right] of results.colours) {
    assert.deepEqual(left, [255, 0, 0, 255]);
    assert.deepEqual(right, [0, 0, 255, 255]);
  }
  console.log('Passed native PDF field round trips, repeat exports, signed-file protection and signature alignment at every quarter-turn with CropBox and UserUnit.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
