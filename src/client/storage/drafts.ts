/**
 * The one unsaved composer draft, so closing the panel never loses text.
 *
 * Every workspace, session and panel surface reads and writes the same record
 * at DRAFT_STORAGE_KEY, so switching context never swaps or strands half-typed
 * text. A draft remembers its destination workspace and optional session link
 * while it has content.
 */
import { DRAFT_STORAGE_KEY } from '../constants'
import { readBrowserItem, setAsideUnreadable, storage } from './codec'
import { normalizeAttachments, type NoteAttachment } from '../domain/attachments'
import { normalizeLinkedSessionId } from '../domain/id'

export interface ComposerDraft {
  add: string
  attachments: NoteAttachment[]
  workspaceId: string | undefined
  // Missing follows the active session. Null is an explicit unlink for this draft.
  linkedSessionId?: string | null
}

export const RESET_DRAFT_SESSION_LINK = Symbol('reset draft session link')
const readDraftSessionLink = (value: unknown) => value === null ? null : normalizeLinkedSessionId(value)

const attachmentChanges = new Set<() => void>()

export function notifyDraftAttachments() {
  for (const listener of attachmentChanges) listener()
}

export function subscribeDraftAttachments(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === DRAFT_STORAGE_KEY || event.key === null) listener()
  }
  attachmentChanges.add(listener)
  window.addEventListener('storage', onStorage)
  return () => {
    attachmentChanges.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** Absent drafts are empty. A failed read or backup must block overwriting the draft. */
function readStoredRecord(): Record<string, any> | null {
  const ls = storage()
  if (!ls) return null
  let raw
  try {
    raw = readBrowserItem(ls, DRAFT_STORAGE_KEY)
  } catch {
    return null
  }
  if (!raw) return {}
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return setAsideUnreadable(DRAFT_STORAGE_KEY, raw) ? {} : null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return setAsideUnreadable(DRAFT_STORAGE_KEY, raw) ? {} : null
  }
  return parsed
}

/** Read the unsaved composer draft; corrupt or unavailable reads as empty. */
export function readDraft(): ComposerDraft {
  return draftFrom(readStoredRecord() ?? {})
}

function draftFrom(record: Record<string, any>): ComposerDraft {
  const linkedSessionId = readDraftSessionLink(record?.linkedSessionId)
  return {
    add: typeof record?.add === 'string' ? record.add : '',
    attachments: normalizeAttachments(record?.attachments),
    workspaceId: typeof record?.workspaceId === 'string' ? record.workspaceId : undefined,
    ...(linkedSessionId === undefined ? {} : { linkedSessionId }),
  }
}

/** Omission keeps the choice. Null opts out, while reset returns to the current-session default. */
export function saveDraft(
  text: string, attachments?: NoteAttachment[], workspaceId?: string | null,
  linkedSessionId?: string | null | typeof RESET_DRAFT_SESSION_LINK,
) {
  const ls = storage()
  if (!ls) return false
  const stored = readStoredRecord()
  if (!stored) return false
  const previous = draftFrom(stored)
  const record: Record<string, any> = {}
  if (previous.add) record.add = previous.add
  if (previous.attachments.length) record.attachments = previous.attachments
  if (previous.workspaceId) record.workspaceId = previous.workspaceId
  if (previous.linkedSessionId !== undefined) record.linkedSessionId = previous.linkedSessionId
  const value = String(text || '')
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
  // Inline editing is gone; retire any edit map left by an older version.
  delete record.edits
  try {
    ls.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ version: 1, ...record }))
  } catch {
    return false
  }
  if (attachments || linkChanged || ownerChanged) notifyDraftAttachments()
  return true
}

export function clearDraft() {
  return saveDraft('', [], null, RESET_DRAFT_SESSION_LINK)
}
