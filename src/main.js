import { createEditor } from './editor.js';
import { renderIcons } from './icons.js';

renderIcons();
const byId = id => document.getElementById(id);
const picker = byId('file-picker');
const pageInput = byId('page-number');
const toolButtons = [...document.querySelectorAll('[data-tool]')];
const thumbList = byId('thumbnails');
const editor = createEditor(byId('viewer'), { onChange: update, onError: showError });
let fileName = '', fileSize = 0, operation = '', thumbGeneration = 0, displayedPages = 0;
let guarded = false, toastTimer;

function announce(message, persistent = false) {
  clearTimeout(toastTimer);
  const element = byId('toast');
  element.textContent = message;
  element.hidden = !message;
  if (message && !persistent) toastTimer = setTimeout(() => { element.hidden = true; }, 6000);
}
function showError(error) {
  announce(error?.name === 'InvalidPDFException' ? 'This file could not be read as a PDF.' : (error?.message || 'The PDF could not be processed.'));
}
function beforeClose(event) { event.preventDefault(); event.returnValue = ''; }
function sizeLabel(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 ** 2).toFixed(1) + ' MB';
}
function update(state) {
  const hasDoc = state.pageCount > 0;
  const locked = state.busy || !!operation;
  byId('open').disabled = !!operation;
  byId('export').disabled = !hasDoc || locked;
  byId('export').lastElementChild.textContent = operation === 'export' ? 'Exporting…' : 'Export PDF';
  byId('undo').disabled = !state.canUndo || locked;
  byId('redo').disabled = !state.canRedo || locked;
  for (const button of toolButtons) {
    const active = state.tool === button.dataset.tool;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
    button.disabled = !hasDoc || locked || (!!state.readOnlyReason && button.dataset.tool !== 'select');
  }
  byId('previous').disabled = locked || state.page <= 1;
  byId('next').disabled = locked || state.page >= state.pageCount;
  pageInput.disabled = !hasDoc || locked;
  if (document.activeElement !== pageInput) pageInput.value = String(state.page || 1);
  byId('page-limit').textContent = 'of ' + (state.pageCount || 0);
  byId('pages-total').textContent = state.pageCount;
  byId('zoom-label').textContent = Math.round(state.scale * 100) + '%';
  byId('zoom-in').disabled = !hasDoc || locked || state.scale >= 4;
  byId('zoom-out').disabled = !hasDoc || locked || state.scale <= 0.1;
  byId('fit').disabled = !hasDoc || locked;
  byId('filename').textContent = fileName || (operation === 'open' ? 'Opening document…' : 'No document open');
  const details = hasDoc && fileName ? [state.pageCount + (state.pageCount === 1 ? ' page' : ' pages'), sizeLabel(fileSize)] : [];
  if (state.dirty) details.push('Unexported changes');
  byId('file-info').textContent = details.join('  ·  ');
  const hint = {
    text: 'Click or tap the page where you want to add text.',
    check: 'Click or tap the page to place a checkmark.',
    signature: 'Click or tap the page to place your signature.'
  }[state.tool];
  byId('notice').textContent = state.readOnlyReason || hint || '';
  byId('notice').hidden = !byId('notice').textContent;
  byId('empty').hidden = hasDoc || operation === 'open';
  for (const b of thumbList.querySelectorAll('button')) {
    if (Number(b.dataset.page) === state.page) b.setAttribute('aria-current','page');
    else b.removeAttribute('aria-current');
    b.disabled = !!operation;
  }
  if (state.dirty !== guarded) {
    guarded = state.dirty;
    if (guarded) window.addEventListener('beforeunload', beforeClose);
    else window.removeEventListener('beforeunload', beforeClose);
  }
}

async function addThumbnails() {
  const generation = thumbGeneration;
  const {pageCount, page} = editor.getState();
  const start = displayedPages + 1;
  const end = Math.min(displayedPages + 8, pageCount);
  displayedPages = end;
  byId('more-pages').hidden = end >= pageCount;
  for (let number = start; number <= end && thumbGeneration === generation; number++) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'thumb'; b.dataset.page = number;
    b.setAttribute('aria-label','Go to page ' + number);
    if (number === page) b.setAttribute('aria-current','page');
    const frame = document.createElement('span'); frame.className = 'thumb-plate';
    const canvas = document.createElement('canvas'); canvas.setAttribute('aria-hidden','true');
    const label = document.createElement('span'); label.className = 'thumb-label'; label.textContent = number;
    frame.append(canvas); b.append(frame,label); thumbList.append(b);
    b.onclick = () => editor.goTo(number);
    try {
      await editor.renderThumbnail(number, canvas, {width:128});
      canvas.style.removeProperty('width'); canvas.style.removeProperty('height');
    } catch { /* Keep the numbered page button available when a thumbnail cannot render. */ }
  }
}
function password() {
  return new Promise(resolve => {
    const dialog = byId('password-dialog'), input = byId('pdf-password');
    let answer = null;
    byId('password-form').onsubmit = event => { event.preventDefault(); answer = input.value; dialog.close(); };
    byId('cancel-password').onclick = () => dialog.close();
    dialog.onclose = () => { input.value = ''; resolve(answer); };
    dialog.showModal(); input.focus();
  });
}
async function openFile(file) {
  if (!file || operation) return;
  if (editor.getState().dirty && !confirm('Open another PDF and discard the unexported changes to this one?')) return;
  operation = 'open'; announce(''); update(editor.getState());
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    let pass;
    for (;;) {
      try { await editor.open(data, {password: pass}); break; }
      catch (error) {
        if (error.name !== 'PasswordException') throw error;
        if (pass !== undefined) announce('That password did not unlock the PDF.');
        pass = await password();
        if (pass === null) return;
      }
    }
    fileName = file.name; fileSize = data.byteLength;
    document.title = fileName + ' · Paperseal';
    thumbGeneration++; displayedPages = 0; thumbList.replaceChildren();
    void addThumbnails();
  } catch (error) { showError(error); }
  finally { operation = ''; update(editor.getState()); }
}
async function exportFile() {
  if (operation || !editor.getState().pageCount || editor.getState().busy) return;
  operation = 'export'; update(editor.getState());
  byId('viewer').inert = true;
  try {
    const bytes = await editor.exportPdf();
    const url = URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
    const download = document.createElement('a');
    download.href = url;
    download.download = fileName.replace(/\.pdf$/i,'') + '-filled.pdf';
    document.body.append(download); download.click(); download.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    editor.markSaved(bytes); announce('PDF exported as ' + download.download);
  } catch (error) { showError(error); }
  finally { operation = ''; byId('viewer').inert = false; update(editor.getState()); }
}
byId('open').onclick = byId('empty-open').onclick = () => picker.click();
picker.onchange = () => { const file = picker.files[0]; picker.value = ''; void openFile(file); };
byId('export').onclick = exportFile;
byId('undo').onclick = editor.undo;
byId('redo').onclick = editor.redo;
for (const button of toolButtons) button.onclick = () => Promise.resolve(editor.setTool(button.dataset.tool)).catch(showError);
byId('previous').onclick = () => editor.goTo(editor.getState().page-1);
byId('next').onclick = () => editor.goTo(editor.getState().page+1);
function jump() {
  const state = editor.getState();
  const num = Number(pageInput.value);
  pageInput.value = String(state.page);
  if (Number.isInteger(num) && num > 0 && num <= state.pageCount) void editor.goTo(num);
}
pageInput.addEventListener('change',jump);
pageInput.addEventListener('keydown',e => { if(e.key === 'Enter') pageInput.blur(); });
byId('zoom-in').onclick = () => editor.zoomBy(1.25);
byId('zoom-out').onclick = () => editor.zoomBy(0.8);
byId('fit').onclick = () => editor.setZoom('fit');
byId('more-pages').onclick = addThumbnails;
byId('help').onclick = () => byId('help-dialog').showModal();
document.addEventListener('keydown', event => {
  if (operation || event.defaultPrevented || document.querySelector('dialog[open]')) return;
  const typing = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
  const key = event.key.toLowerCase();
  const command = event.ctrlKey || event.metaKey;
  if (command && !event.altKey && (key === 's' || key === 'o')) {
    event.preventDefault();
    if (key === 's') void exportFile(); else picker.click();
  } else if (!typing && command && (key === 'z' || key === 'y')) {
    event.preventDefault();
    if (key === 'y' || event.shiftKey) editor.redo(); else editor.undo();
  } else if (!typing && !command && !event.altKey && !event.repeat) {
    const tool = {v:'select',t:'text',c:'check',s:'signature'}[key];
    if (tool) document.querySelector('button[data-tool="'+tool+'"]').click();
    else if (event.key === 'PageDown' || event.key === 'PageUp') {
      event.preventDefault(); editor.goTo(editor.getState().page + (event.key === 'PageDown' ? 1 : -1));
    }
  }
});
let dragDepth = 0;
const hasFiles = event => Array.from(event.dataTransfer?.types || []).includes('Files');
window.addEventListener('dragenter', e => { if (hasFiles(e)) {e.preventDefault(); dragDepth++; byId('drop-zone').hidden = false;} });
window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('dragleave', e => { if (hasFiles(e) && --dragDepth <= 0) {dragDepth = 0; byId('drop-zone').hidden = true;} });
window.addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0; byId('drop-zone').hidden = true;
  if (!document.querySelector('dialog[open]')) void openFile(e.dataTransfer.files[0]);
});

async function start() {
  try {
    const response = await fetch('./sample.pdf');
    if (!response.ok) throw new Error();
    const sample = await response.blob();
    if (operation || fileName) return;
    await openFile(new File([sample],'Project approval.pdf',{type:'application/pdf'}));
  } catch { update(editor.getState()); }
}
void start();
if ('serviceWorker' in navigator) window.addEventListener('load', () => {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
});
