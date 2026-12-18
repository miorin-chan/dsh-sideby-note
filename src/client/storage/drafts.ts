/**
 * The unsaved composer draft, so closing the panel never loses text.
 *
 * Every workspace, session and panel surface reads the same `global` record,
 * so switching context never swaps or strands half-typed text. Legacy
 * per-workspace and per-session records are folded into it by
 * `migrateDraftsToGlobal` and retired. The map field stays `sessions` so the
 * existing store keeps its shape.
 */
import { DRAFT_STORAGE_KEY, GLOBAL_DRAFT_KEY, MAX_TEXT } from '../constants'
import { setAsideUnreadable, storage } from './codec'
import { normalizeAttachments, type NoteAttachment } from '../domain/attachments'
import { normalizeLinkedSessionId } from '../domain/id'
import { UNASSIGNED_WORKSPACE } from '../scope'

export interface ScopeDraft {
  add: string
  attachments: NoteAttachment[]
  workspaceId: string | undefined
  // Missing follows the active session. Null is an explicit unlink for this draft.
  linkedSessionId?: string | null
}

export const RESET_DRAFT_SESSION_LINK = Symbol('reset draft session link')
const readDraftSessionLink = (value: unknown) => value === null ? null : normalizeLinkedSessionId(value)

const keyOf = value => (value ? String(value) : '')
const attachmentChanges = new Set<(key: string) => void>()

export function notifyDraftAttachments(key: string) {
  for (const listener of attachmentChanges) listener(key)
}

export function subscribeDraftAttachments(listener: (key: string) => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === DRAFT_STORAGE_KEY || event.key === null) listener('')
  }
  attachmentChanges.add(listener)
  window.addEventListener('storage', onStorage)
  return () => {
    attachmentChanges.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** Empty unsaved-draft store. */
export function emptyDraftStore() {
  return { version: 1, sessions: {} }
}

/**
 * Read the unsaved composer drafts; corrupt or unavailable reads as empty.
 * An unreadable payload is parked under `<key>.corrupt` first, so half-typed
 * text is never destroyed by the next write.
 */
export function readDraftStore() {
  const ls = storage()
  if (!ls) return emptyDraftStore()
  let raw
  try {
    raw = ls.getItem(DRAFT_STORAGE_KEY)
  } catch {
    return emptyDraftStore()
  }
  if (!raw) return emptyDraftStore()
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    setAsideUnreadable(DRAFT_STORAGE_KEY, raw)
    return emptyDraftStore()
  }
  const sessions = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed.sessions : undefined
  const broken = !parsed || typeof parsed !== 'object' || Array.isArray(parsed)
    || (sessions !== undefined && (!sessions || typeof sessions !== 'object' || Array.isArray(sessions)))
  if (broken) {
    setAsideUnreadable(DRAFT_STORAGE_KEY, raw)
    return emptyDraftStore()
  }
  return { version: 1, sessions: bucketOf(sessions) }
}

/** The stored map, or an empty one when the field is absent. */
function bucketOf(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

export function writeDraftStore(store) {
  const ls = storage()
  if (!ls) return false
  try {
    ls.setItem(DRAFT_STORAGE_KEY, JSON.stringify(store))
    return true
  } catch {
    return false
  }
}

/** The unsaved composer draft of one scope (a workspace or a lone session). */
export function readScopeDrafts(key): ScopeDraft {
  const id = keyOf(key)
  const record = id ? readDraftStore().sessions[id] : null
  const linkedSessionId = readDraftSessionLink(record?.linkedSessionId)
  return {
    add: typeof record?.add === 'string' ? record.add : '',
    attachments: normalizeAttachments(record?.attachments),
    workspaceId: typeof record?.workspaceId === 'string' ? record.workspaceId : undefined,
    ...(linkedSessionId === undefined ? {} : { linkedSessionId }),
  }
}

export function pruneDraftScope(store, key) {
  const record = store.sessions[key]
  if (!record) return
  const hasAdd = typeof record.add === 'string' && record.add.length > 0
  const hasOwner = typeof record.workspaceId === 'string' && record.workspaceId.length > 0
  if (!hasAdd && !hasOwner && readDraftSessionLink(record.linkedSessionId) === undefined && normalizeAttachments(record.attachments).length === 0) {
    delete store.sessions[key]
  }
}

/** Omission keeps the choice. Null opts out, while reset returns to the current-session default. */
export function saveAddDraft(
  key: string, text: string, attachments?: NoteAttachment[], workspaceId?: string | null,
  linkedSessionId?: string | null | typeof RESET_DRAFT_SESSION_LINK,
) {
  const id = keyOf(key)
  if (!id) return false
  const store = readDraftStore()
  const record = store.sessions[id] || {}
  const value = String(text || '').slice(0, MAX_TEXT)
  if (value) record.add = value
  else delete record.add
  if (attachments?.length) record.attachments = attachments
  else if (attachments) delete record.attachments
  const previousOwner = typeof record.workspaceId === 'string' ? record.workspaceId : undefined
  if (workspaceId) record.workspaceId = workspaceId
  else if (workspaceId === null) delete record.workspaceId
  const ownerChanged = previousOwner !== (typeof record.workspaceId === 'string' ? record.workspaceId : undefined)
  const previousLink = readDraftSessionLink(record.linkedSessionId)
  const link = readDraftSessionLink(linkedSessionId)
  if (link !== undefined) record.linkedSessionId = link
  else if (linkedSessionId === RESET_DRAFT_SESSION_LINK) delete record.linkedSessionId
  const linkChanged = previousLink !== readDraftSessionLink(record.linkedSessionId)
  // Inline editing is gone; retire an edit map left by an older version.
  delete record.edits
  store.sessions[id] = record
  pruneDraftScope(store, id)
  const written = writeDraftStore(store)
  if (written && (attachments || linkChanged || ownerChanged)) notifyDraftAttachments(id)
  return written
}

export function clearAddDraft(key: string) {
  return saveAddDraft(key, '', [], null, RESET_DRAFT_SESSION_LINK)
}

const hasContent = record => {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false
  const add = typeof record.add === 'string' && record.add.length > 0
  const attachments = normalizeAttachments(record.attachments).length > 0
  const workspaceId = typeof record.workspaceId === 'string' && record.workspaceId.length > 0
  return add || attachments || workspaceId || readDraftSessionLink(record.linkedSessionId) !== undefined
}

/** The destination an old per-workspace or per-session key stood for. */
function legacyOwner(key: string) {
  return key.startsWith('ws:') && key.length > 3 ? key.slice(3) : UNASSIGNED_WORKSPACE
}

/**
 * Fold all legacy per-workspace/per-session drafts into the single global key.
 *
 * Runs before the composer reads its draft. The draft matching the active
 * context (first found in `preferredKeys`) wins; otherwise the first non-empty
 * legacy record in key order is kept. Every legacy copy is then retired so a
 * later workspace switch cannot resurrect or replace the global draft.
 */
export function migrateDraftsToGlobal(preferredKeys: readonly string[] = [], preferredOwner?: string | null) {
  const store = readDraftStore()
  const legacyKeys = Object.keys(store.sessions).filter(key => key !== GLOBAL_DRAFT_KEY)
  const existing = store.sessions[GLOBAL_DRAFT_KEY]
  if (existing) {
    let changed = legacyKeys.length > 0
    for (const key of legacyKeys) delete store.sessions[key]
    // A draft migrated while its workspace was still resolving takes the
    // destination as soon as the context becomes known.
    if (preferredOwner && hasContent(existing) && !existing.workspaceId) {
      existing.workspaceId = preferredOwner
      changed = true
    }
    if (!changed) return false
    const written = writeDraftStore(store)
    if (written) notifyDraftAttachments(GLOBAL_DRAFT_KEY)
    return written
  }
  const candidates = legacyKeys.filter(key => hasContent(store.sessions[key]))
  if (candidates.length === 0) return false
  const preferred = preferredKeys.map(keyOf).find(key => candidates.includes(key))
  const source = preferred ?? [...candidates].sort()[0]
  const legacy = store.sessions[source]
  const add = typeof legacy.add === 'string' ? legacy.add.slice(0, MAX_TEXT) : ''
  const attachments = normalizeAttachments(legacy.attachments)
  const linkedSessionId = readDraftSessionLink(legacy.linkedSessionId)
  const explicitOwner = typeof legacy.workspaceId === 'string' && legacy.workspaceId ? legacy.workspaceId : undefined
  const contextOwner = preferred
    ? (source.startsWith('ws:')
      ? (preferredOwner ?? legacyOwner(source))
      : preferredOwner === undefined ? UNASSIGNED_WORKSPACE : preferredOwner ?? undefined)
    : legacyOwner(source)
  const workspaceId = explicitOwner ?? contextOwner
  store.sessions = {
    [GLOBAL_DRAFT_KEY]: {
      ...(add ? { add } : {}),
      ...(attachments.length ? { attachments } : {}),
      ...(workspaceId ? { workspaceId } : {}),
      ...(linkedSessionId === undefined ? {} : { linkedSessionId }),
    },
  }
  const written = writeDraftStore(store)
  if (written) notifyDraftAttachments(GLOBAL_DRAFT_KEY)
  return written
}
