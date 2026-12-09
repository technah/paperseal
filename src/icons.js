const paths = {
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v1"/><path d="M3 8v10a1.6 1.6 0 0 0 1.6 1.6h14.1L22 10H7l-2 6"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  cursor: '<path d="m5 3 14 10-7 1.2-3.4 6.5z"/>',
  type: '<path d="M4 7V4.5h16V7M12 5v14m-4 0h8"/>',
  'check-square': '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="m7.6 12 3 3 5.8-6.2"/>',
  signature: '<path d="M2 18c6-4 16-15.7 12.7-15.2C9.7 3.6 5 20.6 10.8 16.2l2.9-2.2c.9-.8.4 3.2 2.2 2.5l2.9-1.7c1.2-.7 2.1-.8 3.2-.5M3.5 21h17"/>',
  shield: '<path d="m12 2.5 7.5 3.2v5.1c0 5.3-3 8.8-7.5 10.8-4.5-2-7.5-5.5-7.5-10.8V5.7z"/><path d="m8.8 11.9 2.2 2.3 4.4-4.8"/>',
  file: '<path d="M6 2.5h8l5 5v14H6z"/><path d="M14 2.5V8h5M9 12h6m-6 4h6"/>',
  undo: '<path d="m8.5 4.5-5 5 5 5M4 9.5h9.5a6 6 0 0 1 0 12" transform="translate(0 -1)"/>',
  redo: '<path d="m15.5 4.5 5 5-5 5M20 9.5h-9.5a6 6 0 0 0 0 12" transform="translate(0 -1)"/>',
  help: '<circle cx="12" cy="12" r="8.8"/><path d="M9.5 9.1c.2-3.1 5.2-3.1 5.2 0 0 2.1-2.7 2.1-2.7 4.3m0 3h.01"/>',
  left: '<path d="m14.5 6-6 6 6 6"/>', right: '<path d="m9.5 6 6 6-6 6"/>',
  minus: '<path d="M5 12h14"/>', plus:'<path d="M5 12h14m-7-7v14"/>',
  fit: '<path d="M3.5 5v14m17-14v14M7 12h10M10 9l-3 3 3 3m4-6 3 3-3 3"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>'
};
export function renderIcons(root = document) {
  for (const slot of root.querySelectorAll('[data-icon]')) {
    const shape = paths[slot.dataset.icon];
    if (shape) slot.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + shape + '</svg>';
  }
}
