/** Clipboard helpers: plain text, single browser image, and local host multi-file copy. */
import { readAttachment, type NoteAttachment } from './attachments.ts'

export const HOST_ATTACHMENT_CLIPBOARD_PATH = '/dsh-sideby-note/attachments/clipboard'

/** Save the selection at fallback time, after any edits made while permission was pending. */
function preserveSelection() {
  const active = document.activeElement
  const field = active instanceof window.HTMLTextAreaElement || active instanceof window.HTMLInputElement
    ? active : undefined
  const start = field?.selectionStart
  const end = field?.selectionEnd
  const direction = field?.selectionDirection
  const selection = document.getSelection()
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection ?? {}
  return () => {
    if (active instanceof window.HTMLElement && active.isConnected && document.activeElement !== active) {
      active.focus({ preventScroll: true })
    }
    if (field?.isConnected && start != null && end != null) {
      field.setSelectionRange(start, end, direction ?? 'none')
    } else if (anchorNode?.isConnected && focusNode?.isConnected) {
      selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
    }
  }
}

/** Copy plain text, with a synchronous fallback for restricted clipboards. */
export async function copyText(text: string, isCurrent: () => boolean = () => true): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* fall through to execCommand */ }
  if (!isCurrent()) return false
  try {
    const restore = preserveSelection()
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    try {
      area.select()
      return document.execCommand('copy')
    } finally {
      area.remove()
      try { restore() } catch { /* A changed selection must not mask the clipboard result. */ }
    }
  } catch {
    return false
  }
}

export const canCopyBrowserImage = () =>
  typeof navigator !== 'undefined' && typeof navigator.clipboard?.write === 'function' && typeof ClipboardItem === 'function'

async function toPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Image conversion unavailable')
    ctx.drawImage(img, 0, 0)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(v => v ? resolve(v) : reject(new Error('Image conversion failed')), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Copy one saved image attachment onto the browser clipboard as PNG. */
export async function copyImageAttachment(attachment: NoteAttachment): Promise<boolean> {
  if (!canCopyBrowserImage()) return false
  try {
    const png = readAttachment(attachment, AbortSignal.timeout(30_000)).then(toPngBlob)
    png.catch(() => {})
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    return true
  } catch {
    return false
  }
}

const isLocalOrigin = () =>
  (globalThis as { dshDesktop?: { protocolVersion?: unknown } }).dshDesktop?.protocolVersion === 1
  || (typeof location !== 'undefined' && (location.protocol === 'dsh-app:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)))

let hostState: 'unknown' | 'supported' | 'unsupported' = 'unknown'
let hostProbe: Promise<boolean> | null = null
let probeEpoch = 0
const listeners = new Set<() => void>()
const setHostState = (next: typeof hostState) => {
  if (hostState === next) return
  hostState = next
  for (const listener of listeners) listener()
}

export const subscribeHostFileClipboard = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const hostFileClipboardSupported = () => hostState === 'supported'
export const resetHostFileClipboard = () => { probeEpoch += 1; hostProbe = null; setHostState('unknown') }

export async function probeHostFileClipboard(force = false): Promise<boolean> {
  if (!isLocalOrigin()) { probeEpoch += 1; hostProbe = null; setHostState('unsupported'); return false }
  if (!force && hostState !== 'unknown') return hostState === 'supported'
  if (!force && hostProbe) return hostProbe
  const epoch = ++probeEpoch
  const run = fetch(HOST_ATTACHMENT_CLIPBOARD_PATH, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(4000),
  }).then(async res => {
    const body = res.ok ? await res.json().catch(() => undefined) : undefined
    const ok = body?.ok === true && body?.supported === true
    if (epoch === probeEpoch) setHostState(ok ? 'supported' : 'unsupported')
    return ok
  }).catch(() => {
    if (epoch === probeEpoch) setHostState('unsupported')
    return false
  }).finally(() => {
    if (hostProbe === run) hostProbe = null
  })
  hostProbe = run
  return run
}

export async function copyAttachmentsToHostClipboard(attachments: readonly NoteAttachment[]): Promise<boolean> {
  if (!attachments.length || !isLocalOrigin()) return false
  try {
    const res = await fetch(HOST_ATTACHMENT_CLIPBOARD_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ attachments }),
      signal: AbortSignal.timeout(10_000),
    })
    const body = await res.json().catch(() => undefined)
    if (res.ok && body?.ok === true) return true
    if ((res.status === 404 && !body?.code) || body?.code === 'CLIPBOARD_REMOTE' || body?.code === 'CLIPBOARD_UNAVAILABLE') {
      probeEpoch += 1
      hostProbe = null
      setHostState('unsupported')
    }
    return false
  } catch {
    return false
  }
}
