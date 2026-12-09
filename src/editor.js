import { openPdf } from './pdf-engine.js';
import { captureSignature } from './signature.js';

const blank = () => ({ fields: Object.create(null), marks: [] });
const clamp = (number, min, max) => Math.max(min, Math.min(max, number));
const sameValue = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b)
  && a.length === b.length && a.every((value, index) => value === b[index]));

function sameContent(a, b) {
  if (a === b) return true;
  const names = Object.keys(a.fields);
  if (names.length !== Object.keys(b.fields).length || a.marks.length !== b.marks.length) return false;
  return names.every(name => Object.hasOwn(b.fields, name) && sameValue(a.fields[name], b.fields[name]))
    && a.marks.every((mark, index) => mark === b.marks[index]);
}

function el(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label) node.textContent = label;
  return node;
}

function centredRect(point, width, height, page) {
  return {
    width, height,
    x: clamp(point.x - width / 2, 0, Math.max(0, page.width - width)),
    y: clamp(point.y - height / 2, 0, Math.max(0, page.height - height)),
  };
}

const textMetrics = document.createElement('canvas').getContext('2d');
function layoutText(text, fontSize, page) {
  // Insert explicit line breaks so the exported PDF and the editable overlay wrap alike.
  textMetrics.font = fontSize + 'px Arial, Helvetica, sans-serif';
  const lines = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (const token of paragraph.match(/\S+\s*|\s+/gu) || []) {
      if (line && textMetrics.measureText(line + token).width + 2 > page.width) {
        lines.push(line.trimEnd());
        line = '';
      }
      if (textMetrics.measureText(token).width + 2 <= page.width) {
        line += token;
      } else {
        for (const glyph of token) {
          if (line && textMetrics.measureText(line + glyph).width + 2 > page.width) {
            lines.push(line);
            line = '';
          }
          line += glyph;
        }
      }
    }
    lines.push(line.trimEnd());
  }
  const widest = lines.reduce((max, line) => Math.max(max, textMetrics.measureText(line).width), 0);
  return { text: lines.join('\n'), width: Math.min(page.width, Math.max(5, widest + 2)), height: lines.length * fontSize * 1.2 };
}

function editText(initial, size, page) {
  const dialog = el('dialog', 'pe-text-dialog');
  const form = el('form');
  const title = el('h2', '', initial ? 'Edit text' : 'Add text');
  const label = el('label', '', 'Text');
  const input = el('textarea');
  input.rows = 3;
  input.required = true;
  input.value = initial;
  input.placeholder = 'Enter the text to place on the page';
  const sizeLabel = el('label', '', 'Font size');
  const sizeInput = el('select');
  for (const pts of [...new Set([8, 10, 12, 14, 16, 18, 24, 32, size])].sort((a, b) => a - b)) {
    sizeInput.add(new Option((Math.round(pts * 10) / 10) + ' pt', String(pts), false, pts === size));
  }
  const actions = el('div', 'pe-text-actions');
  const cancel = el('button', '', 'Cancel');
  cancel.type = 'button';
  const submit = el('button', 'pe-apply', initial ? 'Apply changes' : 'Place text');
  submit.type = 'submit';
  const error = el('p', 'pe-dialog-error');
  error.setAttribute('role', 'alert');
  label.append(input);
  sizeLabel.append(sizeInput);
  actions.append(cancel, submit);
  form.append(title, label, sizeLabel, error, actions);
  dialog.setAttribute('aria-label', title.textContent);
  dialog.append(form);
  document.body.append(dialog);
  return new Promise(resolve => {
    let result = null;
    cancel.onclick = () => dialog.close();
    form.onsubmit = event => {
      event.preventDefault();
      const fontSize = Number(sizeInput.value);
      if (!input.value.trim()) { input.focus(); return; }
      const layout = layoutText(input.value, fontSize, page);
      if (layout.height > page.height) {
        error.textContent = 'This text is taller than the page. Use a smaller font or split it into sections.';
        return;
      }
      result = { ...layout, fontSize };
      dialog.close();
    };
    input.onkeydown = event => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        form.requestSubmit();
      }
    };
    dialog.onclose = () => { dialog.remove(); resolve(result); };
    dialog.showModal();
    input.focus();
  });
}

export function createEditor(host, { onChange = () => {}, onError = console.error } = {}) {
  host.classList.add('pe-viewer');
  const stage = el('div', 'pe-stage');
  const pageNode = el('div', 'pe-page');
  pageNode.setAttribute('role', 'group');
  pageNode.hidden = true;
  const fieldsLayer = el('div', 'pe-fields');
  const marksLayer = el('div', 'pe-marks');
  pageNode.append(fieldsLayer, marksLayer);
  stage.append(pageNode);
  host.replaceChildren(stage);

  let pdf = null, page = 0, pageInfo = null, pixels = null, selectableText = null;
  let scale = 1, zoomMode = 'fit', zoomValue = 1, tool = 'select';
  let selected = null, signature = null, busy = false, serial = 0;
  let documentVersion = 0, renderVersion = 0, toolVersion = 0;
  let content = blank(), saved = content, past = [], future = [];
  let typing = null, activeDrag = null, fieldControls = [], pageViews = new Map();
  let renderedScale = 0, renderedPage = 0, renderedPdf = null, pendingFrame = 0;
  let requestedPage = 0, opening = false, initialFit = true, exported = null;
  const getState = () => ({
    page, pageCount: pdf?.pageCount || 0, scale, zoomMode, tool, busy,
    dirty: !sameContent(content, saved), canUndo: past.length > 0, canRedo: future.length > 0,
    selection: selected ? content.marks.find(mark => mark.id === selected) || null : null,
    fieldCount: pdf?.readOnlyReason ? 0 : pageInfo?.fields.filter(field => !field.readOnly).length || 0,
    readOnlyReason: pdf?.readOnlyReason || '',
  });
  const notify = () => onChange(getState());
  const fieldValue = field => Object.hasOwn(content.fields, field.name) ? content.fields[field.name] : field.value;

  function commit(next, group = null) {
    if (sameContent(content, next)) return;
    if (!group || group !== typing) {
      past.push(content);
      // Bound history without copying or decoding stored signature images.
      if (past.length > 150) past.shift();
    }
    content = next;
    typing = group;
    future = [];
    notify();
  }

  function placeBox(node, box) {
    node.style.left = (box.x * scale) + 'px';
    node.style.top = (box.y * scale) + 'px';
    node.style.width = (box.width * scale) + 'px';
    node.style.height = (box.height * scale) + 'px';
  }

  function writeControl(control, field) {
    const value = fieldValue(field);
    switch (field.type) {
      case 'checkbox': control.checked = value === true; break;
      case 'radio': control.checked = value === field.optionValue; break;
      case 'list':
        if (control.multiple) {
          const values = Array.isArray(value) ? value : [value];
          for (const option of control.options) option.selected = values.includes(option.value);
          break;
        }
        // Fall through to single-choice input handling.
      default: control.value = Array.isArray(value) ? value[0] || '' : value ?? '';
    }
  }

  function renderFields() {
    fieldsLayer.replaceChildren();
    fieldControls = [];
    if (pdf.readOnlyReason) return;
    for (const field of pageInfo.fields) {
      if (field.readOnly || !['text','checkbox','radio','dropdown','list'].includes(field.type)) continue;
      let control;
      if (field.type === 'dropdown' || field.type === 'list') {
        control = el('select');
        control.multiple = field.type === 'list' && !!field.multiple;
        if (field.type === 'list') control.size = Math.max(2, Math.min(8, field.options?.length || 2));
        for (const option of field.options || []) control.add(new Option(option.label, option.value));
      } else if (field.type === 'text' && field.multiline) {
        control = el('textarea');
      } else {
        control = el('input');
        control.type = field.type === 'text' ? 'text' : field.type;
        if (field.type === 'radio') control.name = 'pe-radio-' + field.name;
      }
      if (field.type === 'text') {
        control.autocomplete = 'off';
        if (field.maxLength > 0) control.maxLength = field.maxLength;
      }
      control.className = 'pe-field pe-' + field.type;
      const label = field.label || field.name;
      const accessibleName = field.type === 'radio' ? label + ' • ' + field.optionValue : label;
      control.setAttribute('aria-label', accessibleName);
      control.title = accessibleName;
      control.setAttribute('data-field', field.name);
      placeBox(control, field);
      const fontSize = field.fontSize || (field.multiline ? 11 : clamp(field.height * .56, 5, 12));
      control.style.fontSize = fontSize * scale + 'px';
      control.style.paddingInline = (field.type === 'text' ? 2 * scale : 0) + 'px';
      writeControl(control, field);
      const eventName = field.type === 'text' ? 'input' : 'change';
      control.addEventListener(eventName, () => {
        let value = control.value;
        if (field.type === 'checkbox') value = control.checked;
        if (field.type === 'radio') value = field.optionValue;
        if (control.multiple) value = [...control.selectedOptions].map(option => option.value);
        const fields = { ...content.fields };
        if (sameValue(value, field.value) || (value === '' && field.value == null)) delete fields[field.name];
        else Object.defineProperty(fields, field.name, { value, enumerable: true, configurable: true, writable: true });
        commit({ ...content, fields }, field.type === 'text' ? control : null);
        for (const other of fieldControls) {
          if (other.control !== control && other.field.name === field.name) writeControl(other.control, other.field);
        }
      });
      control.addEventListener('blur', () => { typing = null; });
      control.addEventListener('focus', () => {
        if (selected) { selected = null; drawMarks(); notify(); }
      });
      fieldControls.push({ control, field });
      fieldsLayer.append(control);
    }
    fieldsLayer.inert = tool !== 'select';
  }

  function updateMark(id, changes) {
    commit({ ...content, marks: content.marks.map(mark => mark.id === id ? { ...mark, ...changes } : mark) });
    drawMarks();
  }

  function deleteSelection() {
    if (!selected) return;
    const id = selected;
    selected = null;
    commit({ ...content, marks: content.marks.filter(mark => mark.id !== id) });
    drawMarks();
  }

  async function editMark(mark) {
    const editedDoc = pdf, editedPage = page;
    const result = await editText(mark.text, mark.fontSize, pageInfo);
    if (!result || pdf !== editedDoc || page !== editedPage || !content.marks.some(item => item.id === mark.id)) return;
    updateMark(mark.id, { ...result,
      x: clamp(mark.x, 0, pageInfo.width - result.width),
      y: clamp(mark.y, 0, pageInfo.height - result.height),
    });
  }

  function beginDrag(event, mark, node, resize) {
    if (tool !== 'select' || event.button !== 0 || activeDrag) return;
    event.stopPropagation();
    event.preventDefault();
    typing = null;
    if (selected !== mark.id) {
      selected = mark.id;
      setSelectedAppearance();
      notify();
    }
    node.focus({ preventScroll: true });
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const startX = event.clientX, startY = event.clientY, pointer = event.pointerId;
    let changes = null;
    function move(e) {
      if (e.pointerId !== pointer) return;
      const dx = (e.clientX - startX) / scale, dy = (e.clientY - startY) / scale;
      if (!changes && Math.hypot(dx, dy) * scale < 3) return;
      if (resize) {
        const maxRatio = Math.min((pageInfo.width - mark.x) / mark.width, (pageInfo.height - mark.y) / mark.height);
        const minRatio = Math.min(maxRatio, Math.max(5 / mark.width, 5 / mark.height));
        const ratio = clamp(1 + (dx * mark.width + dy * mark.height) / (mark.width ** 2 + mark.height ** 2), minRatio, maxRatio);
        changes = { width: mark.width * ratio, height: mark.height * ratio };
        if (mark.type === 'text') changes.fontSize = mark.fontSize * ratio;
      } else {
        changes = {
          x: clamp(mark.x + dx, 0, pageInfo.width - mark.width),
          y: clamp(mark.y + dy, 0, pageInfo.height - mark.height),
        };
      }
      const preview = { ...mark, ...changes };
      placeBox(node, preview);
      if (mark.type === 'text') node.style.fontSize = preview.fontSize * scale + 'px';
    }
    function finish(accept) {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', cancel);
      target.removeEventListener('lostpointercapture', cancel);
      if (target.hasPointerCapture(pointer)) target.releasePointerCapture(pointer);
      activeDrag = null;
      if (changes && accept) updateMark(mark.id, changes);
      else if (changes) drawMarks();
    }
    const up = e => { if (e.pointerId === pointer) finish(true); };
    const cancel = () => finish(false);
    activeDrag = cancel;
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', cancel);
    target.addEventListener('lostpointercapture', cancel);
  }

  function setSelectedAppearance() {
    for (const node of marksLayer.children) {
      const active = node.dataset.mark === selected;
      node.classList.toggle('is-selected', active);
      node.querySelector('.pe-mark-actions').hidden = !active;
      node.querySelector('.pe-resize').hidden = !active;
    }
  }

  function drawMarks() {
    const hadFocus = marksLayer.contains(document.activeElement);
    marksLayer.replaceChildren();
    for (const mark of content.marks.filter(item => item.page === page)) {
      const node = el('div', 'pe-mark pe-mark-' + mark.type);
      node.dataset.mark = mark.id;
      node.tabIndex = 0;
      node.setAttribute('role', 'group');
      const description = mark.type === 'text' ? 'Text: ' + mark.text : mark.type === 'check' ? 'Checkmark' : 'Signature';
      node.setAttribute('aria-label', description + '. Arrow keys to move. Delete to remove.');
      placeBox(node, mark);
      if (mark.type === 'text') {
        node.append(el('span', 'pe-mark-text-value', mark.text));
        node.style.fontSize = mark.fontSize * scale + 'px';
      } else if (mark.type === 'signature') {
        const image = el('img');
        image.src = mark.dataUrl;
        image.draggable = false;
        image.alt = '';
        node.append(image);
      } else {
        const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        icon.setAttribute('viewBox', '0 0 20 20');
        icon.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS(icon.namespaceURI, 'path');
        path.setAttribute('d', 'M2 10.5 7.3 16 18.5 3.5');
        path.setAttribute('stroke', 'currentColor');
        path.setAttribute('stroke-width', '2.5');
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('stroke-linejoin', 'round');
        path.setAttribute('fill', 'none');
        icon.append(path);
        node.append(icon);
      }
      const actions = el('div', 'pe-mark-actions');
      const remove = el('button', '', 'Delete');
      remove.type = 'button';
      remove.onclick = event => { event.stopPropagation(); deleteSelection(); };
      if (mark.type === 'text') {
        const edit = el('button', '', 'Edit');
        edit.type = 'button';
        edit.onclick = event => { event.stopPropagation(); editMark(mark).catch(onError); };
        actions.append(edit);
      }
      actions.append(remove);
      if (mark.y * scale < 36) actions.classList.add('pe-below');
      if ((pageInfo.width - mark.x) * scale < 100) actions.classList.add('pe-align-end');
      actions.addEventListener('pointerdown', e => e.stopPropagation());
      const handle = el('button', 'pe-resize');
      handle.type = 'button';
      handle.setAttribute('aria-label', 'Resize ' + mark.type + '. Use plus and minus keys to resize.');
      handle.title = 'Drag to resize';
      handle.addEventListener('pointerdown', event => beginDrag(event, mark, node, true));
      handle.onclick = event => event.stopPropagation();
      node.append(actions, handle);
      node.addEventListener('pointerdown', event => beginDrag(event, mark, node, false));
      node.addEventListener('click', e => e.stopPropagation());
      node.addEventListener('focus', () => {
        if (selected !== mark.id) { selected = mark.id; setSelectedAppearance(); notify(); }
      });
      node.addEventListener('keydown', event => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (['Delete', 'Backspace'].includes(event.key)) {
          event.preventDefault(); event.stopPropagation(); deleteSelection(); return;
        }
        if (event.target === handle && ['+', '=', '-'].includes(event.key)) {
          event.preventDefault();
          const maxRatio = Math.min((pageInfo.width - mark.x) / mark.width, (pageInfo.height - mark.y) / mark.height);
          const ratio = clamp(event.key === '-' ? .9 : 1.1, Math.min(maxRatio, Math.max(5 / mark.width, 5 / mark.height)), maxRatio);
          const changes = { width: mark.width * ratio, height: mark.height * ratio };
          if (mark.type === 'text') changes.fontSize = mark.fontSize * ratio;
          updateMark(mark.id, changes);
          marksLayer.querySelector('.is-selected .pe-resize')?.focus({ preventScroll: true });
          return;
        }
        if (event.target !== node) return;
        const arrows = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] };
        if (arrows[event.key]) {
          event.preventDefault(); event.stopPropagation();
          const step = event.shiftKey ? 10 : 1;
          const [dx,dy] = arrows[event.key];
          updateMark(mark.id, { x: clamp(mark.x + dx * step, 0, pageInfo.width - mark.width),
            y: clamp(mark.y + dy * step, 0, pageInfo.height - mark.height) });
        } else if (event.key === 'Enter' && mark.type === 'text') {
          event.preventDefault(); editMark(mark).catch(onError);
        }
      });
      marksLayer.append(node);
    }
    setSelectedAppearance();
    marksLayer.inert = tool !== 'select';
    if (hadFocus) marksLayer.querySelector('.is-selected')?.focus({ preventScroll: true });
  }

  function chooseTool(next) {
    activeDrag?.();
    tool = next;
    typing = null;
    if (next !== 'select') selected = null;
    pageNode.dataset.placement = next;
    fieldsLayer.inert = next !== 'select';
    marksLayer.inert = next !== 'select';
    setSelectedAppearance();
    notify();
  }

  async function setTool(next) {
    if (!['select','text','check','signature'].includes(next) || !pdf || opening || (pdf.readOnlyReason && next !== 'select')) return;
    const version = ++toolVersion;
    if (next === 'signature') {
      const captured = await captureSignature();
      if (!captured || version !== toolVersion) return;
      signature = captured;
    } else signature = null;
    chooseTool(next);
  }

  pageNode.addEventListener('click', async event => {
    if (busy || !pageInfo || pdf.readOnlyReason || event.target.closest('.pe-field, .pe-mark')) return;
    if (tool === 'select') {
      if (selected) { selected = null; setSelectedAppearance(); notify(); }
      return;
    }
    const rect = pageNode.getBoundingClientRect();
    const point = { x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale };
    const type = tool, version = toolVersion, targetPage = page, doc = pdf;
    let data;
    try {
      if (type === 'text') {
        const entered = await editText('', 12, pageInfo);
        if (!entered || version !== toolVersion || page !== targetPage || pdf !== doc) return;
        data = { ...entered,
          x: clamp(point.x, 0, pageInfo.width - entered.width),
          y: clamp(point.y - entered.fontSize * .6, 0, pageInfo.height - entered.height),
        };
      } else if (type === 'check') {
        const size = Math.min(16, pageInfo.width, pageInfo.height);
        data = centredRect(point, size, size, pageInfo);
      } else if (type === 'signature' && signature) {
        const aspect = signature.aspectRatio;
        const width = Math.min(162, pageInfo.width * .55, pageInfo.height * .22 * aspect);
        data = { ...centredRect(point, width, width / aspect, pageInfo), dataUrl: signature.dataUrl };
      } else return;
      const mark = { ...data, id: 'mark-' + (++serial), type, page };
      selected = mark.id;
      tool = 'select';
      signature = null;
      pageNode.dataset.placement = tool;
      fieldsLayer.inert = false;
      commit({ ...content, marks: [...content.marks, mark] });
      drawMarks();
      marksLayer.querySelector('.is-selected')?.focus({ preventScroll: true });
    } catch (error) { onError(error); }
  });

  host.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      selected = null;
      ++toolVersion;
      signature = null;
      chooseTool('select');
    }
  });

  function fitScale(info, automatic = initialFit) {
    const styles = getComputedStyle(stage);
    const paddings = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight);
    const available = host.clientWidth - paddings;
    return clamp((automatic ? Math.min(available, 690) : available) / info.width, .03, 4);
  }

  async function paint(number, { resetScroll = false, newDoc = null, newDocVersion = 0 } = {}) {
    const doc = newDoc || pdf;
    if (!doc || !Number.isInteger(number) || number < 1 || number > doc.pageCount) return;
    const ticket = ++renderVersion;
    const current = () => ticket === renderVersion && (newDoc ? documentVersion === newDocVersion : pdf === doc);
    busy = true;
    activeDrag?.();
    pageNode.inert = true;
    host.setAttribute('aria-busy', 'true');
    notify();
    try {
      const info = await doc.getPageInfo(number);
      if (!current()) return;
      const nextScale = newDoc || zoomMode === 'fit' ? fitScale(info, !!newDoc || initialFit) : zoomValue;
      const canvas = el('canvas', 'pe-page-pixels');
      canvas.setAttribute('aria-label', 'PDF page ' + number);
      canvas.setAttribute('role', 'img');
      await doc.renderPage(number, canvas, { scale: nextScale, pixelRatio: Math.min(2, window.devicePixelRatio || 1) });
      if (!current()) { canvas.width = canvas.height = 0; return; }
      if (newDoc) {
        const previous = pdf;
        pdf = doc;
        if (previous) Promise.resolve(previous.destroy()).catch(() => {});
        content = blank(); saved = content; exported = null; past = []; future = [];
        initialFit = true; zoomMode = 'fit'; tool = 'select'; ++toolVersion; signature = null;
        pageViews = new Map();
      }
      selected = null;
      typing = null;
      page = requestedPage = number;
      pageInfo = info;
      scale = nextScale;
      renderedPdf = doc; renderedPage = number; renderedScale = nextScale;
      pageNode.style.width = info.width * scale + 'px';
      pageNode.style.height = info.height * scale + 'px';
      pageNode.dataset.placement = tool;
      pageNode.setAttribute('aria-label', 'Page ' + number + ' of ' + doc.pageCount);
      if (pixels) { pixels.remove(); pixels.width = pixels.height = 0; }
      pixels = canvas;
      pageNode.prepend(canvas);
      selectableText?.remove();
      selectableText = el('div', 'pe-selectable-text');
      canvas.after(selectableText);
      const textLayer = selectableText;
      // Text extraction can finish after the page is already visible or has been replaced.
      doc.renderTextLayer(number, textLayer, nextScale).catch(() => textLayer.remove());
      pageNode.hidden = false;
      renderFields(); drawMarks();
      if (resetScroll) {
        const pos = pageViews.get(number);
        host.scrollTop = pos?.top || 0;
        host.scrollLeft = pos?.left || 0;
      }
    } finally {
      if (current()) {
        busy = false;
        pageNode.inert = false;
        host.removeAttribute('aria-busy');
        notify();
      }
    }
  }

  async function open(bytes, options = {}) {
    const version = ++documentVersion;
    ++renderVersion;
    cancelAnimationFrame(pendingFrame);
    busy = opening = true;
    pageNode.inert = true;
    host.setAttribute('aria-busy', 'true');
    notify();
    let candidate = null;
    try {
      candidate = await openPdf(bytes, options);
      if (version !== documentVersion) return false;
      await paint(1, { newDoc: candidate, newDocVersion: version, resetScroll: true });
      return pdf === candidate;
    } finally {
      if (candidate && candidate !== pdf) await Promise.resolve(candidate.destroy()).catch(() => {});
      if (version === documentVersion) {
        busy = opening = false; pageNode.inert = false; host.removeAttribute('aria-busy'); notify();
      }
    }
  }

  function goTo(target) {
    if (!pdf || opening) return Promise.resolve();
    const number = clamp(Math.trunc(Number(target)), 1, pdf.pageCount);
    if (!Number.isFinite(number) || (number === requestedPage && (busy || number === page))) return Promise.resolve();
    pageViews.set(page, { top: host.scrollTop, left: host.scrollLeft });
    requestedPage = number;
    return paint(number, { resetScroll: true }).catch(error => {
      if (requestedPage === number) { requestedPage = page; onError(error); }
    });
  }

  function setZoom(value) {
    if (!pdf || !pageInfo || opening) return Promise.resolve();
    if (value === 'fit') { initialFit = false; zoomMode = 'fit'; }
    else {
      if (!Number.isFinite(value) || value <= 0) return Promise.resolve();
      zoomMode = 'custom';
      zoomValue = clamp(value, .1, 4);
    }
    return paint(requestedPage || page).catch(onError);
  }

  const observer = new ResizeObserver(() => {
    if (!pageInfo || zoomMode !== 'fit' || busy || !host.clientWidth) return;
    if (renderedPdf === pdf && renderedPage === page && Math.abs(fitScale(pageInfo) - renderedScale) < .001) return;
    cancelAnimationFrame(pendingFrame);
    pendingFrame = requestAnimationFrame(() => { if (!busy) paint(requestedPage || page).catch(onError); });
  });
  observer.observe(host);

  function history(from, to) {
    if (!from.length) return;
    activeDrag?.();
    typing = null;
    to.push(content);
    content = from.pop();
    if (!content.marks.some(mark => mark.id === selected)) selected = null;
    for (const { control, field } of fieldControls) writeControl(control, field);
    drawMarks(); notify();
  }

  function clear() {
    ++renderVersion; ++documentVersion; ++toolVersion;
    cancelAnimationFrame(pendingFrame);
    activeDrag?.();
    if (pdf) Promise.resolve(pdf.destroy()).catch(() => {});
    pdf = null; pageInfo = null; page = requestedPage = 0;
    content = blank(); saved = content; exported = null; past = []; future = []; pageViews.clear();
    selected = signature = typing = null; tool = 'select'; busy = opening = false;
    pageNode.hidden = true; pageNode.inert = false; host.removeAttribute('aria-busy');
    if (pixels) { pixels.remove(); pixels.width = pixels.height = 0; pixels = null; }
    selectableText?.remove(); selectableText = null;
    renderedPdf = null; fieldControls = []; fieldsLayer.replaceChildren(); marksLayer.replaceChildren();
    notify();
  }

  return {
    open, clear, getState, setTool, goTo, setZoom, deleteSelection,
    zoomBy: factor => setZoom((zoomMode === 'custom' ? zoomValue : scale) * factor),
    undo: () => history(past, future), redo: () => history(future, past),
    async exportPdf() {
      if (!pdf) throw new Error('Open a PDF first.');
      typing = null;
      const doc = pdf, revision = content;
      const bytes = await doc.exportPdf({ fields: revision.fields, marks: revision.marks });
      if (doc === pdf) exported = { revision, bytes };
      return bytes;
    },
    markSaved(bytes) {
      if (exported && (!bytes || bytes === exported.bytes)) {
        saved = exported.revision; exported = null; notify();
      }
    },
    async renderThumbnail(number, canvas, { width = 120 } = {}) {
      const doc = pdf;
      if (!doc || number < 1 || number > doc.pageCount) return false;
      const info = await doc.getPageInfo(number);
      if (pdf !== doc) return false;
      await doc.renderPage(number, canvas, { scale: width / info.width, pixelRatio: Math.min(2, window.devicePixelRatio || 1) });
      return pdf === doc;
    },
    destroy() { observer.disconnect(); clear(); host.replaceChildren(); },
  };
}
