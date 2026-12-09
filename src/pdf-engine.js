import { GlobalWorkerOptions, TextLayer, getDocument } from '../vendor/pdf.mjs';
import { PDFDict, PDFDocument, PDFName, StandardFonts, degrees, rgb } from '../vendor/pdf-lib.esm.min.js';

GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
const assets = new URL('../pdfjs/', import.meta.url).href;
const ink = rgb(0.09, 0.12, 0.16);
// PDF annotation flags: Invisible (1), Hidden (2) and NoView (32).
const hiddenWidgetFlags = 1 | 2 | 32;
const signatureRestriction = 'This PDF contains a digital signature. Editing it could invalidate the signature. Open an unsigned copy to make changes.';

function loadTask(bytes, password) {
  return getDocument({
    data: bytes.slice(), // PDF.js transfers its input buffer to the worker.
    password,
    cMapUrl: assets + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: assets + 'standard_fonts/',
    wasmUrl: assets + 'wasm/',
    iccUrl: assets + 'iccs/',
    isEvalSupported: false,
    enableXfa: false,
  });
}

function hasDigitalSignature(doc) {
  const byteRange = PDFName.of('ByteRange');
  const contents = PDFName.of('Contents');
  const value = PDFName.of('V');
  const isSignature = object => object instanceof PDFDict && object.has(byteRange) && object.has(contents);
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (isSignature(object)) return true;
    // Some producers put the signature dictionary directly in a widget's /V.
    if (object instanceof PDFDict && isSignature(object.get(value))) return true;
  }
  return false;
}

function fieldDescriptor(a, viewport) {
  if (a.subtype !== 'Widget' || !a.fieldName || !a.rect || a.hidden ||
      (a.annotationFlags & hiddenWidgetFlags)) return null;
  let type;
  let value = a.fieldValue ?? '';
  if (a.fieldType === 'Tx' && !a.password && !a.fileSelect) {
    type = 'text';
    value = String(value);
  } else if (a.checkBox) {
    type = 'checkbox';
    value = Boolean(value && value !== 'Off');
  } else if (a.radioButton && a.buttonValue != null) {
    type = 'radio';
  } else if (a.fieldType === 'Ch') {
    type = a.combo ? 'dropdown' : 'list';
    const values = Array.isArray(value) ? value : [value];
    value = a.multiSelect ? values : (values[0] ?? '');
  } else return null;
  const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(a.rect);
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);
  if (!width || !height) return null;
  return {
    id: a.id, name: a.fieldName, label: a.alternativeText || a.fieldName,
    type, x: Math.min(x1, x2), y: Math.min(y1, y2), width, height,
    value, readOnly: !!a.readOnly, required: !!a.required,
    multiline: !!a.multiLine, maxLength: a.maxLen ?? null, multiple: !!a.multiSelect,
    optionValue: a.buttonValue ?? a.exportValue,
    options: (a.options ?? []).map(o => ({ value: o.exportValue, label: o.displayValue })),
  };
}

async function readPageInfo(page) {
  const viewport = page.getViewport({ scale: 1 });
  const annotations = await page.getAnnotations({ intent: 'display' });
  return {
    width: viewport.width,
    height: viewport.height,
    fields: annotations.map(a => fieldDescriptor(a, viewport)).filter(Boolean),
  };
}

function validateField(field, value) {
  if (field.readOnly) throw new Error('The field "' + field.name + '" is read-only.');
  if (field.type === 'checkbox') {
    if (typeof value !== 'boolean') throw new Error('A checkbox requires a checked or unchecked value.');
  } else if (field.multiple) {
    if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) throw new Error('Invalid choice selection.');
  } else if (typeof value !== 'string') {
    throw new Error('A text or choice field requires a text value.');
  }
  if (field.type === 'text' && field.maxLength > 0 && value.length > field.maxLength) {
    throw new Error('The value is too long for "' + field.name + '".');
  }
}

// PDF.js updates /V, widget appearances and the parent of a radio group.
// A dedicated document makes independent exports and undo/re-export deterministic.
async function saveFields(source, password, fields, pageCount, getPageInfo) {
  const task = loadTask(source, password);
  try {
    const writer = await task.promise;
    const remaining = new Set(Object.keys(fields));
    const selectedRadio = new Set();
    const radioNames = new Set();
    for (let n = 1; n <= pageCount; n++) {
      const descriptors = (await getPageInfo(n)).fields;
      for (const f of descriptors) {
        if (!Object.hasOwn(fields, f.name)) continue;
        const value = fields[f.name];
        validateField(f, value);
        remaining.delete(f.name);
        let widgetValue = value;
        if (f.type === 'radio') {
          radioNames.add(f.name);
          widgetValue = value === f.optionValue;
          if (widgetValue) selectedRadio.add(f.name);
        }
        writer.annotationStorage.setValue(f.id, { value: widgetValue });
      }
    }
    if (remaining.size) throw new Error('A changed form field is missing or unsupported. The PDF was not exported.');
    for (const name of radioNames) {
      if (!selectedRadio.has(name)) throw new Error('Choose an available option for "' + name + '".');
    }
    return await writer.saveDocument();
  } finally {
    await task.destroy();
  }
}

// A viewport is defined by CropBox, UserUnit and Rotate. Inverting its axes
// also gives the orientation/scale for drawn text and images in PDF space.
function coordinates(viewport) {
  function point(x, y) {
    const [px, py] = viewport.convertToPdfPoint(x, y);
    return { x: px, y: py };
  }
  const a = point(0, 0);
  const b = point(1, 0);
  const dx = b.x - a.x, dy = b.y - a.y;
  return { point, unit: Math.hypot(dx, dy), rotation: degrees(Math.atan2(dy, dx) * 180 / Math.PI) };
}

function drawImage(page, image, rect, coord) {
  page.drawImage(image, {
    ...coord.point(rect.x, rect.y + rect.height),
    width: rect.width * coord.unit, height: rect.height * coord.unit,
    rotate: coord.rotation,
  });
}

async function drawTextMark(doc, page, m, coord, font) {
  const size = m.fontSize ?? 12;
  if (!Number.isFinite(size) || size <= 0) throw new Error('The text size is invalid.');
  if (typeof m.text !== 'string') throw new Error('The text annotation is invalid.');
  const lines = m.text.replace(/\r\n?/g, '\n').split('\n');
  const leading = size * 1.2;
  let encoded = true;
  try { for (const line of lines) font.encodeText(line); } catch { encoded = false; }
  if (encoded) {
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]) continue;
      page.drawText(lines[i], {
        ...coord.point(m.x, m.y + size * 0.9 + i * leading),
        font, size: size * coord.unit, rotate: coord.rotation, color: ink,
      });
    }
    return;
  }
  const canvas = document.createElement('canvas');
  const ratio = Math.min(3, 4096 / m.width, 4096 / m.height);
  canvas.width = Math.max(1, Math.ceil(m.width * ratio));
  canvas.height = Math.max(1, Math.ceil(m.height * ratio));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser could not render these characters.');
  ctx.scale(ratio, ratio);
  ctx.fillStyle = '#171f29';
  ctx.font = size + 'px Arial, sans-serif';
  lines.forEach((line, i) => ctx.fillText(line, 0, size * 0.9 + i * leading));
  drawImage(page, await doc.embedPng(canvas.toDataURL('image/png')), m, coord);
}

async function addMarks(doc, marks, sourceDocument) {
  const pages = doc.getPages();
  const signatures = new Map();
  const transforms = new Map();
  let font;
  for (const m of marks) {
    if (!Number.isInteger(m.page) || m.page < 1 || m.page > pages.length ||
        ![m.x, m.y, m.width, m.height].every(Number.isFinite) || m.width <= 0 || m.height <= 0) {
      throw new Error('An annotation has an invalid page or position.');
    }
    const page = pages[m.page - 1];
    if (!transforms.has(m.page)) {
      const sourcePage = await sourceDocument.getPage(m.page);
      transforms.set(m.page, coordinates(sourcePage.getViewport({ scale: 1 })));
    }
    const coord = transforms.get(m.page);
    if (m.type === 'signature') {
      if (!/^data:image\/png;base64,/i.test(m.dataUrl)) throw new Error('A signature must be a PNG image.');
      if (!signatures.has(m.dataUrl)) signatures.set(m.dataUrl, await doc.embedPng(m.dataUrl));
      drawImage(page, signatures.get(m.dataUrl), m, coord);
    } else if (m.type === 'text') {
      font ??= await doc.embedFont(StandardFonts.Helvetica);
      await drawTextMark(doc, page, m, coord, font);
    } else if (m.type === 'check') {
      const pts = [[0.10, 0.52], [0.39, 0.81], [0.90, 0.16]]
        .map(([x, y]) => coord.point(m.x + m.width * x, m.y + m.height * y));
      const style = { thickness: Math.min(m.width, m.height) * 0.12 * coord.unit, color: ink };
      page.drawLine({ start: pts[0], end: pts[1], ...style });
      page.drawLine({ start: pts[1], end: pts[2], ...style });
    } else throw new Error('Unsupported annotation type.');
  }
}

/** Page numbers start at one. Every edit position uses the scale-one display viewport. */
export async function openPdf(input, { password } = {}) {
  const data = input instanceof Blob ? await input.arrayBuffer() : input;
  const source = data instanceof Uint8Array ? Uint8Array.from(data) : new Uint8Array(data);
  if (!source.byteLength) throw new Error('This file is empty.');
  const task = loadTask(source, password);
  let reader;
  let readOnlyReason = '';
  const parse = bytes => PDFDocument.load(bytes, { updateMetadata: false });
  try {
    reader = await task.promise;
    const { info } = await reader.getMetadata();
    if (info.EncryptFilterName) readOnlyReason = 'This PDF is encrypted. Open an unprotected copy to edit it.';
    else if (info.IsXFAPresent) readOnlyReason = 'This PDF uses XFA forms. Open a standard PDF copy to fill and sign it.';
    else if (info.IsSignaturesPresent && hasDigitalSignature(await parse(source))) readOnlyReason = signatureRestriction;
  } catch (error) {
    await task.destroy();
    throw error;
  }
  const pageCount = reader.numPages;
  const details = new Map();
  const renders = new WeakMap();
  function getPageInfo(number) {
    if (!details.has(number)) details.set(number, reader.getPage(number).then(readPageInfo));
    return details.get(number);
  }
  // Use a fresh container per render so page/zoom changes can discard stale layers.
  async function renderTextLayer(number, container, scale = 1) {
    const page = await reader.getPage(number);
    const viewport = page.getViewport({ scale });
    container.style.setProperty('--total-scale-factor', String(scale * viewport.userUnit));
    container.style.setProperty('--scale-round-x', '1px');
    container.style.setProperty('--scale-round-y', '1px');
    const layer = new TextLayer({ container, viewport, textContentSource: page.streamTextContent() });
    await layer.render();
  }
  async function renderPage(number, canvas, { scale = 1, pixelRatio = 1 } = {}) {
    if (![scale, pixelRatio].every(v => Number.isFinite(v) && v > 0)) throw new Error('Invalid page scale.');
    // Queue operations on the same canvas; PDF.js forbids simultaneous renders to it.
    const previous = renders.get(canvas) ?? Promise.resolve();
    const job = previous.catch(() => {}).then(async () => {
      const page = await reader.getPage(number);
      const view = page.getViewport({ scale });
      const ratio = Math.min(pixelRatio, 8192 / view.width, 8192 / view.height,
        Math.sqrt(16_000_000 / (view.width * view.height)));
      canvas.width = Math.max(1, Math.floor(view.width * ratio));
      canvas.height = Math.max(1, Math.floor(view.height * ratio));
      canvas.style.width = view.width + 'px';
      canvas.style.height = view.height + 'px';
      const canvasContext = canvas.getContext('2d', { alpha: false });
      if (!canvasContext) throw new Error('Your browser could not allocate space to draw this page.');
      const transform = [canvas.width / view.width, 0, 0, canvas.height / view.height, 0, 0];
      await page.render({ canvasContext, viewport: view, transform, background: 'white' }).promise;
    });
    renders.set(canvas, job);
    return job;
  }
  async function exportPdf({ fields = {}, marks = [] } = {}) {
    const hasChanges = Object.keys(fields).length > 0;
    if (!hasChanges && !marks.length) return source.slice();
    if (readOnlyReason) throw new Error(readOnlyReason);
    const original = await parse(source);
    if (hasDigitalSignature(original)) throw new Error(signatureRestriction);
    const filled = hasChanges ? await saveFields(source, password, fields, pageCount, getPageInfo) : source;
    if (!marks.length) return filled;
    const output = hasChanges ? await parse(filled) : original;
    await addMarks(output, marks, reader);
    return output.save({ updateFieldAppearances: false });
  }
  return { pageCount, readOnlyReason, getPageInfo, renderPage, renderTextLayer, exportPdf, destroy: () => task.destroy() };
}
