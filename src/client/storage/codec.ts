import { SESSION_STORAGE_KEY } from '../constants'

/** The browser store, or null when storage is blocked. */
export function storage() {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

// Read compatibility for 0.1.13 and 0.1.14. Remove the old namespace in 0.1.15.
function previousKey(key: string) {
  return 'dsh.aside-note' + key.slice(SESSION_STORAGE_KEY.length)
}

/** Never treat a failed read as absence. Only the copy may fail without hiding a readable value. */
export function readBrowserItem(area: Storage, key: string): string | null {
  const current = area.getItem(key)
  if (current !== null) return current
  const previous = area.getItem(previousKey(key))
  if (previous !== null) {
    try { area.setItem(key, previous) } catch { /* Retry on the next read, including after a quota failure. */ }
  }
  return previous
}

/** Removing a newer value must not expose the preserved older value on the next launch. */
export function resetBrowserItem(area: Storage, key: string, empty: string) {
  try {
    if (area.getItem(previousKey(key)) === null) return area.removeItem(key)
  } catch { /* If the older value is unreadable, keep an explicit reset instead. */ }
  area.setItem(key, empty)
}

/** Suffix appended to a store key when its payload could not be read. */
export const CORRUPT_SUFFIX = '.corrupt'

/**
 * Keep an unreadable payload beside its key before anything overwrites it.
 *
 * Notes only exist in this browser, so a bad parse must not be allowed to turn
 * into silent data loss: the raw string is parked under `<key>.corrupt` and the
 * store continues from empty. Best effort — when storage itself is blocked or
 * full there is nowhere to keep the copy.
 *
 * Repeated reads of the same damage do not rewrite the backup.
 */
export function setAsideUnreadable(key: string, raw: string): boolean {
  const ls = storage()
  if (!ls) return false
  try {
    const backupKey = `${key}${CORRUPT_SUFFIX}`
    const previous = readBrowserItem(ls, backupKey)
    if (previous) {
      try {
        const parsed = JSON.parse(previous)
        if (parsed && parsed.raw === raw) return true
      } catch {
        /* an unreadable backup is replaced by the newer payload */
      }
    }
    ls.setItem(backupKey, JSON.stringify({ at: Date.now(), raw }))
    return true
  } catch {
    return false
  }
}
