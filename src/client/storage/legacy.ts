/**
 * The pre-switch browser store: migration payload and mode markers.
 *
 * Once the switch succeeds this data is never read as authority again; it is
 * kept untouched as the recovery source. The parser mirrors the old modules so
 * a hand-edited or older shape migrates as far as it can instead of failing.
 */
import {
  ARCHIVE_RETRIES_KEY,
  DRAFT_STORAGE_KEY,
  HIDE_HEADER_ENTRY_KEY,
  PANEL_HEIGHT_KEY,
  PANEL_WIDTH_KEY,
  POPOVER_PLACEMENT_KEY,
  SECTION_ORDER_KEY,
  SECTION_STATE_KEY,
  SCOPE_MODE_KEY,
  SESSION_STORAGE_KEY,
  STORAGE_MODE_KEY,
  STORAGE_NOTICE_KEY,
  STORAGE_NOTICE_MS,
  WORKSPACE_STORAGE_KEY,
} from '../constants'
import { CORRUPT_SUFFIX, readBrowserItem, storage } from './codec'

// Preserve these fields during import even though Sideby Note does not use them in its UI.
const FORWARDED_STORAGE_KEY = 'dsh.sideby-note.forwarded'
const SEND_SHORTCUT_KEY = 'dsh.sideby-note.send-shortcut'
const FORWARD_PREFIX_STORAGE_KEY = 'dsh.sideby-note.forward-prefix'

export interface LegacySnapshot {
  sessions: Record<string, any>
  workspaces: Record<string, any>
  forwarded: Record<string, any>
  prefs: { scopeMode?: 'workspace' | 'global'; sendShortcut?: 'enter' | 'ctrl-enter'; forwardPrefix?: string }
}

function upgradeKeys(keys: string[]) {
  const ls = storage()
  if (!ls) return
  for (const key of keys) {
    try { readBrowserItem(ls, key) } catch { /* Retry each key independently when read. */ }
  }
}

/** Keep the local fallback ready even if the host stays offline throughout the upgrade. */
export function upgradeLocalNotes() {
  upgradeKeys([
    SESSION_STORAGE_KEY, WORKSPACE_STORAGE_KEY, FORWARDED_STORAGE_KEY, SEND_SHORTCUT_KEY, FORWARD_PREFIX_STORAGE_KEY,
  ])
}

/** Copy device state even if the panel is never opened during the compatibility window. */
export function upgradeDeviceStorage() {
  upgradeKeys([
    DRAFT_STORAGE_KEY, HIDE_HEADER_ENTRY_KEY, PANEL_HEIGHT_KEY, PANEL_WIDTH_KEY, POPOVER_PLACEMENT_KEY,
    SECTION_ORDER_KEY, SECTION_STATE_KEY, STORAGE_NOTICE_KEY, SCOPE_MODE_KEY,
    DRAFT_STORAGE_KEY + CORRUPT_SUFFIX, SESSION_STORAGE_KEY + CORRUPT_SUFFIX, WORKSPACE_STORAGE_KEY + CORRUPT_SUFFIX,
  ])
  try { readBrowserItem(window.sessionStorage, ARCHIVE_RETRIES_KEY) } catch { /* Tab storage can be blocked separately. */ }
}

const bucket = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {})

function parse(raw: string | null): any {
  if (!raw) return undefined
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

/** A failed read cannot establish that there is nothing to migrate. */
function readItem(key: string): string | null {
  return readBrowserItem(window.localStorage, key)
}

function writeItem(key: string, value: string) {
  const ls = storage()
  if (!ls) return false
  try {
    ls.setItem(key, value)
    return true
  } catch {
    return false
  }
}

/** Read everything a one-time migration needs, in the old on-disk shapes. */
export function readLegacySnapshot(): LegacySnapshot {
  const sessionStore = parse(readItem(SESSION_STORAGE_KEY))
  const workspaceStore = parse(readItem(WORKSPACE_STORAGE_KEY))
  const forwardedStore = parse(readItem(FORWARDED_STORAGE_KEY))
  const prefs: LegacySnapshot['prefs'] = {}

  const scope = readItem(SCOPE_MODE_KEY)
  if (scope === 'workspace' || scope === 'global') prefs.scopeMode = scope
  const shortcut = readItem(SEND_SHORTCUT_KEY)
  if (shortcut === 'enter' || shortcut === 'ctrl-enter') prefs.sendShortcut = shortcut
  const prefix = readItem(FORWARD_PREFIX_STORAGE_KEY)
  if (typeof prefix === 'string') prefs.forwardPrefix = prefix.slice(0, 80)

  const pendingCleanup = new Set<string>(Array.isArray(workspaceStore?.pendingSessionCleanup) ? workspaceStore.pendingSessionCleanup : [])
  const sessions = Object.fromEntries(Object.entries(bucket(sessionStore?.sessions)).filter(([id]) => !pendingCleanup.has(id)))
  return {
    sessions,
    workspaces: bucket(workspaceStore?.workspaces),
    forwarded: bucket(forwardedStore?.sessions),
    prefs,
  }
}

/** Number of notes the migration would carry, for the success notice. */
export function legacyNoteCount(snapshot: LegacySnapshot): number {
  let count = 0
  for (const record of Object.values(snapshot.sessions)) {
    if (Array.isArray(record?.items)) count += record.items.length
  }
  for (const record of Object.values(snapshot.workspaces)) {
    if (Array.isArray(record?.items)) count += record.items.length
  }
  return count
}

/** True when the browser holds anything worth migrating. */
export function hasLegacyData(snapshot: LegacySnapshot): boolean {
  return legacyNoteCount(snapshot) > 0
    || Object.keys(snapshot.forwarded).length > 0
    || Object.keys(snapshot.prefs).length > 0
}

/** Whether this browser already switched to host storage. */
export function hostModeMarked(): boolean {
  return readItem(STORAGE_MODE_KEY) === 'host'
}

/** Remember the one-way switch. Best effort: clearing site data loses it. */
export function markHostMode() {
  return writeItem(STORAGE_MODE_KEY, 'host')
}

/**
 * Whether a failure notice should surface now. The same reason is throttled to
 * once per day so a broken host does not toast on every reload.
 */
export function shouldNoticeStorage(code: string): boolean {
  let saved
  try { saved = parse(readItem(STORAGE_NOTICE_KEY)) } catch { return true }
  if (!saved || typeof saved !== 'object') return true
  if (saved.code !== code) return true
  const at = Number(saved.at)
  return !Number.isFinite(at) || Date.now() - at >= STORAGE_NOTICE_MS
}

export function rememberStorageNotice(code: string) {
  writeItem(STORAGE_NOTICE_KEY, JSON.stringify({ code, at: Date.now() }))
}
