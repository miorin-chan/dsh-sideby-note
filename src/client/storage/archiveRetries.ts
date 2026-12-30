import { ARCHIVE_RETRIES_KEY } from '../constants'
import { readBrowserItem, resetBrowserItem } from './codec'

/** Keep changes made while tab storage is unavailable until its other receipts can be read. */
const pending = new Map<string, boolean>()
let retries: Set<string> | undefined

function readRetries(): Set<string> | undefined {
  if (retries) return retries
  let raw
  try {
    raw = readBrowserItem(window.sessionStorage, ARCHIVE_RETRIES_KEY)
  } catch {
    return undefined
  }
  const saved = new Set<string>()
  try {
    const value: unknown = JSON.parse(raw ?? '[]')
    if (Array.isArray(value)) {
      for (const key of value) if (typeof key === 'string') saved.add(key)
    }
  } catch { /* An invalid receipt list has no usable entries. */ }
  retries = saved
  return saved
}

function flushRetries() {
  const saved = readRetries()
  if (!saved || !pending.size) return
  for (const [key, retry] of pending) {
    if (retry) saved.add(key)
    else saved.delete(key)
  }
  try {
    if (saved.size) window.sessionStorage.setItem(ARCHIVE_RETRIES_KEY, JSON.stringify([...saved]))
    else resetBrowserItem(window.sessionStorage, ARCHIVE_RETRIES_KEY, '[]')
    pending.clear()
  } catch { /* Keep the receipt changes in memory until storage recovers. */ }
}

export function hasArchiveRetry(key: string) {
  flushRetries()
  return pending.get(key) ?? retries?.has(key) ?? false
}

export function setArchiveRetry(key: string, retry: boolean) {
  pending.set(key, retry)
  flushRetries()
}
