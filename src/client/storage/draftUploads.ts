import { MAX_TEXT } from '../constants'
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, uploadAttachment, type NoteAttachment } from '../domain/attachments'
import { uid } from '../domain/id'
import { notifyDraftAttachments, readDraft, RESET_DRAFT_SESSION_LINK, saveDraft } from './drafts'

export type DraftUploadError = 'attachmentUploadFailed' | 'attachmentDraftChanged' | 'attachmentLimit' | 'saveFailed'

type UploadItem = {
  kind: 'upload'
  id: string
  name: string
  size: number
  type: string
  loaded: number
  total: number | null
} & (
  | { status: 'uploading'; retryable: false; error?: undefined }
  | { status: 'failed'; retryable: boolean; error: DraftUploadError }
)

export type ComposerAttachmentItem =
  | { kind: 'attached'; id: string; attachment: NoteAttachment; index: number }
  | UploadItem

interface UploadEntry {
  item: UploadItem
  source: { file: File } | { attachment: NoteAttachment }
  attempt?: AbortController
}

type DraftEntry = NoteAttachment | UploadEntry
type SavedDraft = ReturnType<typeof readDraft>

interface DraftUploads {
  entries: DraftEntry[]
  saved: SavedDraft
  workspaceId?: string
  revision: number
}

// The page owns unresolved files so closing the panel or switching context
// leaves the requests and the draft intact. Each completed ref is saved.
let uploads: DraftUploads | undefined
const isUpload = (entry: DraftEntry): entry is UploadEntry => 'item' in entry

export function sameAttachments(a: readonly NoteAttachment[], b: readonly NoteAttachment[]) {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function attachedItems(attachments: readonly NoteAttachment[]): ComposerAttachmentItem[] {
  const occurrences = new Map<string, number>()
  return attachments.map((attachment, index) => {
    const { id, name, type, size } = attachment
    const identity = JSON.stringify([id, name, type, size])
    const occurrence = occurrences.get(identity) ?? 0
    occurrences.set(identity, occurrence + 1)
    return { kind: 'attached', id: `${identity}:${occurrence}`, attachment, index }
  })
}

function syncQueue(saved: SavedDraft) {
  const queue = uploads
  if (!queue) return undefined
  const sameFiles = sameAttachments(saved.attachments, queue.saved.attachments)
  const sameOwner = saved.workspaceId === queue.saved.workspaceId
  if (!sameFiles || !sameOwner || saved.add !== queue.saved.add) {
    // An external change invalidates older attempts. A deliberate retry can
    // attach their bytes to the now-current draft after the latest saved refs.
    if (!sameFiles || !sameOwner) queue.entries = [...saved.attachments, ...queue.entries.filter(isUpload)]
    queue.workspaceId = saved.workspaceId
    queue.revision++
  }
  // The link is metadata: it can change without invalidating an upload.
  queue.saved = saved
  return queue
}

export function readDraftUploadView(saved: SavedDraft) {
  const queue = syncQueue(saved)
  if (!queue || !queue.entries.some(isUpload)) return undefined
  const attached = attachedItems(saved.attachments)
  const hasRoom = saved.attachments.length < MAX_ATTACHMENTS
  let index = 0
  const items = queue.entries.map(entry => {
    if (!isUpload(entry)) return attached[index++]
    return entry.item.status === 'failed' && !hasRoom ? { ...entry.item, retryable: false } : entry.item
  })
  return { items, workspaceId: queue.workspaceId }
}

export function hasDraftUploads() {
  return uploads !== undefined
}

/** Keep the queue's guard in sync with text entered in this composer. */
export function acceptDraftUploadText(value: string, workspaceId: string | undefined) {
  if (!uploads) return
  const queue = uploads
  const add = value.slice(0, MAX_TEXT)
  queue.saved = { ...queue.saved, add, workspaceId: add || queue.saved.attachments.length ? workspaceId : undefined }
}

/** Keep the queue's owner guard in sync when this composer cycles its own binding. */
export function acceptDraftUploadBinding(
  workspaceId: string | undefined,
  linkedSessionId: string | null | undefined,
): () => void {
  const queue = uploads
  if (!queue) return () => {}
  const previousWorkspaceId = queue.workspaceId
  const previousSaved = queue.saved
  queue.workspaceId = workspaceId
  queue.saved = {
    ...queue.saved,
    workspaceId,
    ...(linkedSessionId === undefined ? { linkedSessionId: undefined } : { linkedSessionId }),
  }
  return () => {
    queue.workspaceId = previousWorkspaceId
    queue.saved = previousSaved
  }
}

function saveEntries(queue: DraftUploads, entries: DraftEntry[]) {
  const attachments = entries.filter((entry): entry is NoteAttachment => !isUpload(entry))
  const unresolved = entries.some(isUpload)
  const add = queue.saved.add.slice(0, MAX_TEXT)
  const workspaceId = (add.trim() || attachments.length || unresolved) ? queue.workspaceId : undefined
  const { saved: previousSaved, entries: previousEntries } = queue
  // saveDraft notifies listeners synchronously. They should see the matching
  // queue and persisted refs, including when a later file finishes first.
  queue.entries = entries
  queue.saved = { ...previousSaved, add, attachments, workspaceId }
  if (saveDraft(add, attachments, workspaceId ?? null)) {
    if (!unresolved) uploads = undefined
    return true
  }
  queue.entries = previousEntries
  queue.saved = previousSaved
  return false
}

function markFailed(queue: DraftUploads, entry: UploadEntry, error: DraftUploadError) {
  entry.attempt = undefined
  entry.item = { ...entry.item, status: 'failed', retryable: true, error }
  notifyDraftAttachments()
}

async function startUpload(queue: DraftUploads, entry: UploadEntry) {
  const attempt = new AbortController()
  const revision = queue.revision
  entry.attempt = attempt
  entry.item = { ...entry.item, status: 'uploading', retryable: false, loaded: 0, total: null, error: undefined }
  let attachment: NoteAttachment
  try {
    const { source } = entry
    attachment = 'attachment' in source ? source.attachment : await uploadAttachment(source.file, attempt.signal, progress => {
      if (entry.attempt !== attempt) return
      entry.item = { ...entry.item, ...progress }
      notifyDraftAttachments()
    })
    if (entry.attempt !== attempt) return
    // A failed local save keeps the successful ref for retry without another POST.
    entry.source = { attachment }
  } catch {
    if (entry.attempt === attempt) markFailed(queue, entry, 'attachmentUploadFailed')
    return
  }
  const latest = readDraft()
  syncQueue(latest)
  if (revision !== queue.revision) {
    markFailed(queue, entry, 'attachmentDraftChanged')
    return
  }
  if (latest.attachments.length >= MAX_ATTACHMENTS) {
    markFailed(queue, entry, 'attachmentLimit')
    return
  }
  const entries = queue.entries.map(candidate => candidate === entry ? attachment : candidate)
  if (!saveEntries(queue, entries)) markFailed(queue, entry, 'saveFailed')
  else entry.attempt = undefined
}

/** Reject the selection as a unit before starting any byte requests. */
export function addDraftUploads(files: readonly File[]) {
  if (!files.length) return true
  const saved = readDraft()
  const current = syncQueue(saved)
  if (files.length + (current?.entries.length ?? saved.attachments.length) > MAX_ATTACHMENTS
    || files.some(file => file.size < 1 || file.size > MAX_ATTACHMENT_BYTES)) return false
  const queue = current ?? { entries: saved.attachments, saved, workspaceId: saved.workspaceId, revision: 0 }
  const entries = files.map((file): UploadEntry => ({
    item: {
      kind: 'upload', id: uid(), name: file.name, size: file.size, type: file.type,
      status: 'uploading', retryable: false, loaded: 0, total: null,
    },
    source: { file },
  }))
  queue.entries = [...queue.entries, ...entries]
  uploads = queue
  for (const entry of entries) void startUpload(queue, entry)
  notifyDraftAttachments()
  return true
}

export function retryDraftUpload(id: string) {
  const saved = readDraft()
  const queue = syncQueue(saved)
  const entry = queue?.entries.find((candidate): candidate is UploadEntry => isUpload(candidate) && candidate.item.id === id)
  if (!queue || entry?.item.status !== 'failed') return
  if (saved.attachments.length >= MAX_ATTACHMENTS) {
    markFailed(queue, entry, 'attachmentLimit')
    return
  }
  void startUpload(queue, entry)
  notifyDraftAttachments()
}

export function removeDraftUpload(id: string) {
  const queue = syncQueue(readDraft())
  const entry = queue?.entries.find((candidate): candidate is UploadEntry => isUpload(candidate) && candidate.item.id === id)
  if (!queue || !entry) return
  const attempt = entry.attempt
  entry.attempt = undefined
  queue.entries = queue.entries.filter(candidate => candidate !== entry)
  if (!queue.entries.some(isUpload)) uploads = undefined
  attempt?.abort()
  notifyDraftAttachments()
}

export function removeDraftAttachment(index: number, rendered: SavedDraft): DraftUploadError | undefined {
  const saved = readDraft()
  const queue = syncQueue(saved)
  if (!sameAttachments(saved.attachments, rendered.attachments) || saved.workspaceId !== rendered.workspaceId) {
    notifyDraftAttachments()
    return 'attachmentDraftChanged'
  }
  if (!saved.attachments[index]) return
  if (queue) {
    let position = 0
    if (!saveEntries(queue, queue.entries.filter(entry => isUpload(entry) || position++ !== index))) return 'saveFailed'
  } else {
    const remaining = saved.attachments.filter((_, position) => position !== index)
    const keepsDraft = Boolean(saved.add.trim() || remaining.length)
    if (!saveDraft(
      saved.add,
      remaining,
      keepsDraft ? saved.workspaceId : null,
      keepsDraft ? undefined : RESET_DRAFT_SESSION_LINK,
    )) return 'saveFailed'
  }
}

export function disposeDraftUploads() {
  const queue = uploads
  uploads = undefined
  if (!queue) return
  for (const entry of queue.entries.filter(isUpload)) {
    const attempt = entry.attempt
    entry.attempt = undefined
    attempt?.abort()
  }
  notifyDraftAttachments()
}
