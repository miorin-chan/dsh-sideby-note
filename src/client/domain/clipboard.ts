/** Clipboard helpers: plain text, single browser image, and local host multi-file copy. */
import { readAttachment, type NoteAttachment } from './attachments.ts'

export const HOST_ATTACHMENT_CLIPBOARD_PATH = '/dsh-sideby-note/attachments/clipboard'
const HOST_CLIPBOARD_TIMEOUT_MS = 10_000
const IMAGE_READ_TIMEOUT_MS = 30_000

/** Copy plain text, with a synchronous fallback for restricted clipboards. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* fall through to execCommand */
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

export function canCopyBrowserImage(): boolean {
  return typeof navigator !== 'undefined'
    && Boolean(navigator.clipboard)
    && typeof navigator.clipboard.write === 'function'
    && typeof ClipboardItem === 'function'
}

async function toPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob
  const objectUrl = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = objectUrl
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image conversion unavailable')
    context.drawImage(image, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(value => {
        if (value) resolve(value)
        else reject(new Error('Image conversion failed'))
      }, 'image/png')
    })
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/** Copy one saved image attachment onto the browser clipboard as PNG. */
export async function copyImageAttachment(attachment: NoteAttachment, signal?: AbortSignal): Promise<boolean> {
  if (!canCopyBrowserImage()) return false
  try {
    const readSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(IMAGE_READ_TIMEOUT_MS)])
      : AbortSignal.timeout(IMAGE_READ_TIMEOUT_MS)
    const pngPromise = readAttachment(attachment, readSignal).then(toPngBlob)
    pngPromise.catch(() => {})
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngPromise })])
    return true
  } catch {
    return false
  }
}

function isLocalBrowserOrigin(): boolean {
  const desktop = (globalThis as { dshDesktop?: { protocolVersion?: unknown } }).dshDesktop
  if (desktop?.protocolVersion === 1) return true
  if (typeof location === 'undefined') return false
  return location.protocol === 'dsh-app:'
    || location.hostname === 'localhost'
    || location.hostname === '127.0.0.1'
    || location.hostname === '[::1]'
}

let hostClipboardState: 'unknown' | 'supported' | 'unsupported' = 'unknown'
let hostClipboardProbe: Promise<boolean> | null = null
const hostClipboardListeners = new Set<() => void>()

function publishHostClipboard(next: 'unknown' | 'supported' | 'unsupported') {
  if (hostClipboardState === next) return
  hostClipboardState = next
  for (const listener of hostClipboardListeners) listener()
}

export function subscribeHostFileClipboard(listener: () => void) {
  hostClipboardListeners.add(listener)
  return () => { hostClipboardListeners.delete(listener) }
}

export function hostFileClipboardSupported(): boolean {
  return hostClipboardState === 'supported'
}

export function resetHostFileClipboard(): void {
  hostClipboardProbe = null
  publishHostClipboard('unknown')
}

export function markHostFileClipboardUnsupported(): void {
  hostClipboardProbe = null
  publishHostClipboard('unsupported')
}

/** Probe once whether this local host supports OS multi-file clipboard writes. */
export async function probeHostFileClipboard(force = false): Promise<boolean> {
  if (!isLocalBrowserOrigin()) {
    publishHostClipboard('unsupported')
    return false
  }
  if (!force && hostClipboardState !== 'unknown') return hostClipboardState === 'supported'
  if (hostClipboardProbe) return hostClipboardProbe
  hostClipboardProbe = (async () => {
    try {
      const response = await fetch(HOST_ATTACHMENT_CLIPBOARD_PATH, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(4000),
      })
      if (!response.ok) {
        publishHostClipboard('unsupported')
        return false
      }
      const body = await response.json().catch(() => undefined)
      const ok = Boolean(body && typeof body === 'object' && body.ok === true && body.supported === true)
      publishHostClipboard(ok ? 'supported' : 'unsupported')
      return ok
    } catch {
      publishHostClipboard('unsupported')
      return false
    } finally {
      hostClipboardProbe = null
    }
  })()
  return hostClipboardProbe
}

/** Write 1..N saved attachments onto the local OS file clipboard through the host route. */
export async function copyAttachmentsToHostClipboard(
  attachments: readonly NoteAttachment[],
): Promise<'ok' | 'unavailable' | 'failed'> {
  if (!attachments.length || !isLocalBrowserOrigin()) return 'unavailable'
  try {
    const response = await fetch(HOST_ATTACHMENT_CLIPBOARD_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ attachments }),
      signal: AbortSignal.timeout(HOST_CLIPBOARD_TIMEOUT_MS),
    })
    const body = await response.json().catch(() => undefined)
    if (response.ok && body && typeof body === 'object' && body.ok === true) return 'ok'
    const code = body && typeof body === 'object' && typeof body.code === 'string' ? body.code : ''
    if (response.status === 404 && !code || code === 'CLIPBOARD_REMOTE' || code === 'CLIPBOARD_UNAVAILABLE') {
      markHostFileClipboardUnsupported()
      return 'unavailable'
    }
    return 'failed'
  } catch {
    return 'failed'
  }
}
