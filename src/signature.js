const CANVAS_WIDTH = 1080
const CANVAS_HEIGHT = 360
const INK = '#202b28'
const SCRIPT_FONTS = '"Segoe Script", "Snell Roundhand", "Apple Chancery", "Brush Script MT", "URW Chancery L", Georgia, serif'

let activeDialog = null

function signatureMarkup() {
  return `
    <div class="sig-box">
      <header class="sig-head">
        <h2 id="sig-title">Create signature</h2>
        <button class="sig-close" type="button" data-action="cancel" aria-label="Close signature dialog">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
        </button>
      </header>
      <fieldset class="sig-modes">
        <legend class="sig-sr-only">Signature method</legend>
        <label><input name="signature-method" type="radio" value="draw" checked><span>Draw</span></label>
        <label><input name="signature-method" type="radio" value="type"><span>Type</span></label>
      </fieldset>
      <div class="sig-name" hidden>
        <label for="sig-name-input">Your name</label>
        <input id="sig-name-input" type="text" autocomplete="name" autocapitalize="words" dir="auto" maxlength="160" spellcheck="false">
      </div>
      <div class="sig-pad">
        <canvas width="${CANVAS_WIDTH}" height="${CANVAS_HEIGHT}" aria-label="Signature preview"></canvas>
        <span class="sig-hint" aria-hidden="true">Draw your signature</span>
      </div>
      <div class="sig-controls">
        <p class="sig-info" id="sig-instructions">Use your finger, pen or mouse to draw.</p>
        <button type="button" class="sig-link" data-action="clear" disabled>Clear</button>
      </div>
      <p class="sig-error" role="alert" hidden></p>
      <footer class="sig-foot">
        <button type="button" class="sig-secondary" data-action="cancel">Cancel</button>
        <button type="button" class="sig-primary" data-action="insert" disabled>Use signature</button>
      </footer>
    </div>`
}

// The exported image has no guide line, paper colour or unused canvas margins.
function cropInk(source, context) {
  const { width, height } = source
  const pixels = context.getImageData(0, 0, width, height).data
  let left = width, top = height, right = -1, bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] === 0) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  if (right < left) return null

  const padding = 4
  const inkWidth = right - left + 1
  const inkHeight = bottom - top + 1
  const image = document.createElement('canvas')
  image.width = inkWidth + padding * 2
  image.height = inkHeight + padding * 2
  image.getContext('2d').drawImage(source, left, top, inkWidth, inkHeight,
    padding, padding, inkWidth, inkHeight)
  return { dataUrl: image.toDataURL('image/png'), aspectRatio: image.width / image.height }
}

function paintName(context, value, direction) {
  let size = 142
  context.direction = direction
  context.textAlign = 'center'
  context.textBaseline = 'alphabetic'
  context.fillStyle = INK
  context.font = 'italic ' + size + 'px ' + SCRIPT_FONTS
  const initial = context.measureText(value)
  const width = Math.max(initial.width, initial.actualBoundingBoxLeft + initial.actualBoundingBoxRight, 1)
  size *= Math.min(1, (CANVAS_WIDTH - 88) / width)
  context.font = 'italic ' + size + 'px ' + SCRIPT_FONTS
  const bounds = context.measureText(value)
  const baseline = (context.canvas.height + bounds.actualBoundingBoxAscent - bounds.actualBoundingBoxDescent) / 2
  context.fillText(value, CANVAS_WIDTH / 2, baseline)
}

function paintDot(context, point) {
  context.beginPath()
  context.arc(point.x, point.y, context.lineWidth / 2, 0, Math.PI * 2)
  context.fill()
}

function paintSegment(context, start, end) {
  context.beginPath()
  context.moveTo(start.x, start.y)
  context.lineTo(end.x, end.y)
  context.stroke()
}

function attachSignatureDialog(resolve) {
  const opener = document.activeElement
  const dialog = document.createElement('dialog')
  dialog.className = 'sig-dialog'
  dialog.setAttribute('aria-labelledby', 'sig-title')
  dialog.innerHTML = signatureMarkup()
  document.body.append(dialog)
  const canvas = dialog.querySelector('canvas')
  if (window.matchMedia('(max-width: 420px)').matches) canvas.height = 480
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const pad = dialog.querySelector('.sig-pad')
  const nameField = dialog.querySelector('.sig-name')
  const nameInput = dialog.querySelector('#sig-name-input')
  const hint = dialog.querySelector('.sig-hint')
  const instructions = dialog.querySelector('.sig-info')
  const error = dialog.querySelector('.sig-error')
  const clearButton = dialog.querySelector('[data-action="clear"]')
  const insertButton = dialog.querySelector('[data-action="insert"]')
  const strokes = []
  let method = 'draw'
  let pointerId = null
  let result = null

  function updateControls() {
    const hasValue = method === 'draw' ? strokes.length > 0 : Boolean(nameInput.value.trim())
    hint.hidden = hasValue
    clearButton.disabled = !hasValue
    insertButton.disabled = !hasValue
    error.hidden = true
  }

  function redraw() {
    context.clearRect(0, 0, CANVAS_WIDTH, canvas.height)
    if (method === 'type') {
      paintName(context, nameInput.value.trim(), getComputedStyle(nameInput).direction)
    } else {
      for (const stroke of strokes) {
        paintDot(context, stroke[0])
        for (let i = 1; i < stroke.length; i++) paintSegment(context, stroke[i - 1], stroke[i])
      }
    }
    updateControls()
  }

  function pointFromEvent(event, rect) {
    return {
      x: (event.clientX - rect.left) * CANVAS_WIDTH / rect.width,
      y: (event.clientY - rect.top) * canvas.height / rect.height,
    }
  }

  function endStroke() {
    if (pointerId !== null && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId)
    pointerId = null
  }

  context.strokeStyle = INK
  context.fillStyle = INK
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.lineWidth = 5
  canvas.addEventListener('pointerdown', event => {
    if (method !== 'draw' || pointerId !== null || !event.isPrimary || event.button !== 0) return
    event.preventDefault()
    pointerId = event.pointerId
    canvas.setPointerCapture(pointerId)
    const point = pointFromEvent(event, canvas.getBoundingClientRect())
    strokes.push([point])
    paintDot(context, point)
    updateControls()
  })
  function extendStroke(event) {
    if (event.pointerId !== pointerId) return
    const stroke = strokes[strokes.length - 1]
    const rect = canvas.getBoundingClientRect()
    const samples = event.getCoalescedEvents?.()
    for (const sample of samples?.length ? samples : [event]) {
      const next = pointFromEvent(sample, rect)
      paintSegment(context, stroke[stroke.length - 1], next)
      stroke.push(next)
    }
  }
  canvas.addEventListener('pointermove', extendStroke)
  canvas.addEventListener('pointerup', event => {
    if (event.pointerId !== pointerId) return
    extendStroke(event)
    endStroke()
  })
  for (const name of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, event => {
      if (event.pointerId === pointerId) endStroke()
    })
  }

  for (const radio of dialog.querySelectorAll('input[type="radio"]')) {
    radio.addEventListener('change', () => {
      endStroke()
      method = radio.value
      nameField.hidden = method !== 'type'
      pad.classList.toggle('sig-type-pad', method === 'type')
      hint.textContent = method === 'draw' ? 'Draw your signature' : 'Signature preview'
      instructions.textContent = method === 'draw' ? 'Use your finger, pen or mouse to draw.' : 'Preview of your typed signature.'
      redraw()
      if (method === 'type') nameInput.focus()
    })
  }
  nameInput.addEventListener('input', redraw)
  clearButton.addEventListener('click', () => {
    endStroke()
    if (method === 'type') {
      nameInput.value = ''
      nameInput.focus()
    } else {
      strokes.length = 0
    }
    redraw()
  })
  for (const cancel of dialog.querySelectorAll('[data-action="cancel"]')) {
    cancel.addEventListener('click', () => dialog.close())
  }
  insertButton.addEventListener('click', () => {
    result = cropInk(canvas, context)
    if (result) {
      dialog.close()
    } else {
      error.textContent = 'Add a visible signature before continuing.'
      error.hidden = false
    }
  })
  dialog.addEventListener('close', () => {
    dialog.remove()
    activeDialog = null
    if (opener?.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true })
    resolve(result)
  }, { once: true })
  dialog.showModal()
  dialog.querySelector('input:checked').focus({ preventScroll: true })
}

/** Opens signature entry. Resolves to a transparent PNG and its width/height ratio, or null on cancel. */
export function captureSignature() {
  activeDialog ??= new Promise(attachSignatureDialog)
  return activeDialog
}
