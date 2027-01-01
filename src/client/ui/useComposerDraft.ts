/** The add box: draft persistence, auto-grow and the composer key gestures. */
import React from 'react'
import {
  bindingContextOf,
  draftStorageForBinding,
  nextBinding,
  resolveDraftBinding,
  type NoteBinding,
} from '../domain/binding'
import { NOTE_BUDGET, textWeight } from '../domain/budget'
import { notifyDraftAttachments, readDraft, RESET_DRAFT_SESSION_LINK, saveDraft, subscribeDraftAttachments } from '../storage/drafts'
import { uid } from '../domain/id'
import { focusOnDesktop } from './focusOnDesktop'
import { insertTranscript, type DraftRange, type InsertResult } from '@miorin/dsh-voice-dictation'
import {
  acceptDraftUploadBinding, acceptDraftUploadText, addDraftUploads, attachedItems, hasDraftUploads, readDraftUploadView,
  removeDraftAttachment, removeDraftUpload, retryDraftUpload, sameAttachments,
} from '../storage/draftUploads'

// A write can outlive the composer when the panel follows a workspace jump.
let activeAction: 'submit' | 'recall' | undefined
type DraftCleanup = { saved: ReturnType<typeof readDraft>; remainingText: string }
let pendingCleanup: DraftCleanup | undefined
let savedSelection: { text: string; from: number; to: number; direction: 'forward' | 'backward' | 'none' } | undefined

type Draft = ReturnType<typeof readDraft>
const sameDraftLocation = (a: Draft, b: Draft) => a.workspaceId === b.workspaceId && a.linkedSessionId === b.linkedSessionId

export function useComposerDraft({
  workspaceId,
  getBindableSessionId,
  commit,
  report,
  onSubmitStart,
  onRecallStart,
  onSavedTo,
  storageInUse,
  canUpload,
  focusOnMount,
}: {
  workspaceId: string | null
  getBindableSessionId?: () => string | undefined
  commit: (workspaceId: string, update: (items: any[]) => any[]) => Promise<boolean>
  report: (kind: string, vars?: Record<string, string>) => void
  onSubmitStart?: () => void
  onRecallStart?: () => void
  onSavedTo?: (workspaceId: string) => void
  storageInUse: boolean
  canUpload: boolean
  focusOnMount: boolean
}) {
  const [draft, setDraft] = React.useState(() => readDraft())
  const draftRef = React.useRef(draft)
  const [uploadView, setUploadView] = React.useState(() => readDraftUploadView(draft))
  const inheritedAction = React.useRef(activeAction)
  const [action, setAction] = React.useState(inheritedAction.current)
  React.useLayoutEffect(() => {
    const syncDraft = () => {
      const pending = activeAction
      setAction(pending)
      if (pending) return
      const saved = readDraft()
      const uploads = readDraftUploadView(saved)
      setUploadView(uploads)
      const sameText = saved.add === draftRef.current.add
      const next = inheritedAction.current ? saved : {
        ...saved,
        add: draftRef.current.add,
        workspaceId: sameText ? (saved.workspaceId ?? uploads?.workspaceId) : (uploads?.workspaceId ?? draftRef.current.workspaceId),
        // A different tab may have replaced the text. Keep this visible text's
        // binding with it rather than importing a link meant for the other text.
        linkedSessionId: sameText ? saved.linkedSessionId : draftRef.current.linkedSessionId,
      }
      inheritedAction.current = undefined
      const current = draftRef.current
      if (next.add === current.add && sameDraftLocation(next, current) && sameAttachments(next.attachments, current.attachments)) return
      draftRef.current = next
      setDraft(next)
    }
    const unsubscribe = subscribeDraftAttachments(syncDraft)
    syncDraft()
    return unsubscribe
  }, [])
  const isSubmitting = action === 'submit'
  const isRecalling = action === 'recall'
  const draftLocked = isRecalling || Boolean(inheritedAction.current)
  const finishAction = () => {
    activeAction = undefined
    notifyDraftAttachments()
  }
  const addRef = React.useRef<HTMLTextAreaElement>(null)
  const [reviewingTerms, setReviewingTerms] = React.useState(false)
  /** The long text the user was asked about. Submitting it again unchanged saves it. */
  const askedText = React.useRef<string | undefined>(undefined)
  const composingRef = React.useRef(false)
  // DSH 0.2.2-rc.5, ui-conversation/src/client/input/editor/keymap.ts,
  // registerComposerKeymap (MIT). Safari can deliver the closing key late.
  const composingUntil = React.useRef(0)
  const isComposing = () => composingRef.current || Date.now() < composingUntil.current
  const onCompositionStart = () => { composingRef.current = true }
  const onCompositionEnd = () => { composingRef.current = false; composingUntil.current = Date.now() + 10 }

  const resizeAdd = node => {
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${node.scrollHeight + 2}px`
  }

  React.useLayoutEffect(() => {
    // Accepting one term can change the draft while the hidden textarea has zero height.
    if (!reviewingTerms) resizeAdd(addRef.current)
  }, [draft.add, reviewingTerms])

  React.useLayoutEffect(() => {
    const node = addRef.current
    if (!node) return
    if (focusOnMount && focusOnDesktop(node)) {
      const saved = savedSelection
      if (saved?.text === node.value) node.setSelectionRange(saved.from, saved.to, saved.direction)
      else node.setSelectionRange(node.value.length, node.value.length)
    }
    return () => {
      if (!node.value) savedSelection = undefined
      else savedSelection = {
        text: node.value, from: node.selectionStart, to: node.selectionEnd, direction: node.selectionDirection,
      }
    }
  }, [focusOnMount])

  const hasContent = (value: typeof draft) => Boolean(value.add.trim() || value.attachments.length)
  const showDraft = (next: typeof draft) => {
    draftRef.current = next
    setDraft(next)
  }
  const currentContext = () => bindingContextOf(workspaceId, getBindableSessionId?.())
  // Pin workspace-only drafts as explicitly unlinked, even if the panel later
  // returns to a conversation before the draft is submitted.
  const initialLink = (owner: string | undefined) => owner && owner === workspaceId ? currentContext().sessionId ?? null : undefined
  const bindingContext = currentContext()
  const binding = resolveDraftBinding(draft, bindingContext)
  const nextBindingTarget = binding ? nextBinding(binding, bindingContext) : null
  const attachmentItems = uploadView?.items ?? attachedItems(draft.attachments)
  const hasUnresolvedAttachments = uploadView !== undefined
  const addFiles = (files: readonly File[]) => {
    if (!files.length || !canUpload || activeAction) return
    if (!addDraftUploads(files)) {
      report('attachmentLimit')
      return
    }
    const saved = readDraft()
    const owner = saved.workspaceId ?? workspaceId ?? undefined
    const link = saved.linkedSessionId === undefined ? initialLink(owner) : saved.linkedSessionId
    if (owner !== saved.workspaceId || link !== saved.linkedSessionId) {
      acceptDraftUploadBinding(owner, link)
      if (!saveDraft(saved.add, undefined, owner, link)) report('saveFailed')
    }
  }
  const retryUpload = (id: string) => {
    if (canUpload && !activeAction) retryDraftUpload(id)
  }
  const resetLinkAfterRemovingLastFile = () => {
    const saved = readDraft()
    if (hasContent(saved) || hasContent(draftRef.current) || hasDraftUploads()) return
    if (saved.linkedSessionId === undefined && saved.workspaceId === undefined) return
    if (!saveDraft(saved.add, undefined, null, RESET_DRAFT_SESSION_LINK)) report('saveFailed')
  }
  const removeUpload = (id: string) => {
    if (activeAction) return
    removeDraftUpload(id)
    resetLinkAfterRemovingLastFile()
  }
  const removeAttachment = (index: number) => {
    if (activeAction) return
    const error = removeDraftAttachment(index, draft)
    if (error) report(error)
    else resetLinkAfterRemovingLastFile()
  }

  const clearSavedAttachments = ({ remainingText }: DraftCleanup) => {
    if (saveDraft(remainingText, [], null, RESET_DRAFT_SESSION_LINK)) {
      pendingCleanup = undefined
      showDraft({ add: remainingText, attachments: [], workspaceId: undefined })
    } else report('saveFailed')
  }

  const add = async () => {
    const submitted = draftRef.current
    const text = submitted.add.trim()
    const { attachments } = submitted
    const targetWorkspace = submitted.workspaceId ?? workspaceId
    if (!targetWorkspace || !hasContent(submitted) || activeAction || hasDraftUploads() || storageInUse) return
    const latest = readDraft()
    if (!sameAttachments(attachments, latest.attachments) || !sameDraftLocation(submitted, latest)) {
      notifyDraftAttachments()
      report('attachmentDraftChanged')
      return
    }
    const cleanup = pendingCleanup
    if (cleanup && latest.add === submitted.add && latest.add === cleanup.saved.add
      && sameDraftLocation(latest, cleanup.saved) && sameAttachments(latest.attachments, cleanup.saved.attachments)) {
      clearSavedAttachments(cleanup)
      return
    }
    pendingCleanup = undefined
    if (attachments.length && !canUpload) {
      report('attachmentUploadFailed')
      return
    }
    // Checked last, so the second Enter saves instead of meeting another notice.
    if (askedText.current !== text && textWeight(text) > NOTE_BUDGET) {
      askedText.current = text
      report('overBudget')
      return
    }
    const link = resolveDraftBinding(submitted, currentContext())?.sessionId
    activeAction = 'submit'
    onSubmitStart?.()
    notifyDraftAttachments()
    try {
      const now = Date.now()
      const item = {
        id: uid(), text, done: false, createdAt: now, updatedAt: now,
        ...(attachments.length ? { attachments } : {}),
        ...(link ? { linkedSessionId: link } : {}),
      }
      const ok = await commit(targetWorkspace, currentItems => [item, ...currentItems])
      if (!ok) {
        report('saveFailed')
        return
      }
      // Replace the length notice, which would otherwise outlast the save.
      if (askedText.current !== undefined) report('saved')
      askedText.current = undefined
      onSavedTo?.(targetWorkspace)
      const saved = readDraft()
      const current = draftRef.current
      if (!sameAttachments(saved.attachments, attachments) || !sameDraftLocation(saved, submitted)
        || saved.add !== current.add) {
        if (current === submitted) showDraft(saved)
        return
      }
      const cleanup = { saved, remainingText: current === submitted ? '' : current.add }
      pendingCleanup = cleanup
      clearSavedAttachments(cleanup)
    } finally {
      finishAction()
    }
  }

  /**
   * Replace the composer with a recalled note and put the caret at its end.
   *
   * This is the only text editor for a note: the row leaves the list and its
   * text lands here, where the user can change it and submit it again.
   */
  const recall = async (item, takeBack) => {
    if (activeAction || hasDraftUploads() || hasContent(draftRef.current) || hasContent(readDraft())) {
      report('recallBlocked')
      return
    }
    activeAction = 'recall'
    onRecallStart?.()
    notifyDraftAttachments()
    const recalledText = String(item.text || '')
    try {
      const before = readDraft()
      const next = {
        add: recalledText,
        attachments: item.attachments ?? [],
        workspaceId: item.workspaceId,
        linkedSessionId: item.linkedSessionId ?? null,
      }
      if (!saveDraft(next.add, next.attachments, next.workspaceId ?? null, next.linkedSessionId)) {
        report('saveFailed')
        return
      }
      if (!(await takeBack(item))) {
        const saved = readDraft()
        if (saved.add === next.add && sameDraftLocation(saved, next) && sameAttachments(saved.attachments, next.attachments)) {
          saveDraft(before.add, before.attachments, before.workspaceId ?? null, before.linkedSessionId === undefined ? RESET_DRAFT_SESSION_LINK : before.linkedSessionId)
        }
        return
      }
      showDraft(next)
      report('recalled')
    } finally {
      finishAction()
    }
    window.requestAnimationFrame(() => {
      const node = addRef.current
      if (!node || node.value !== recalledText) return
      if (focusOnDesktop(node)) node.setSelectionRange(node.value.length, node.value.length)
      resizeAdd(node)
    })
  }

  const applyBinding = (target: NoteBinding | null): NoteBinding | null => {
    if (storageInUse || activeAction) return null
    const ctx = currentContext()
    if (!target) return null
    const hasDraftContent = hasContent(draftRef.current) || hasDraftUploads()
    const patch = draftStorageForBinding(target, ctx, hasDraftContent)
    const storedLink = patch.linkedSessionId === 'reset' ? RESET_DRAFT_SESSION_LINK : patch.linkedSessionId
    const revertUploadBinding = acceptDraftUploadBinding(
      patch.workspaceId ?? undefined,
      patch.linkedSessionId === 'reset' ? undefined : patch.linkedSessionId,
    )
    const saved = saveDraft(draftRef.current.add, undefined, patch.workspaceId, storedLink)
    if (!saved) {
      revertUploadBinding()
      report('saveFailed')
      return null
    }
    return target
  }

  const cycleBinding = (): NoteBinding | null => {
    const ctx = currentContext()
    const current = resolveDraftBinding(draftRef.current, ctx)
    return applyBinding(current ? nextBinding(current, ctx) : null)
  }

  const changeWorkspace = (workspaceId: string) => {
    const saved = readDraft()
    const current = draftRef.current
    if (saved.add !== current.add || !sameDraftLocation(saved, current) || !sameAttachments(saved.attachments, current.attachments)) {
      report('attachmentDraftChanged')
      return
    }
    if (applyBinding({ level: 'workspace', workspaceId, sessionId: undefined }) && addRef.current) focusOnDesktop(addRef.current)
  }

  /** Persist one draft value through the same path as typing and recall. */
  const writeDraftText = (value: string) => {
    const saved = readDraft()
    const uploads = readDraftUploadView(saved)
    const keepOwner = Boolean(value.trim() || saved.attachments.length)
    const hadContent = hasContent(draftRef.current)
    const keepsDraft = keepOwner || Boolean(uploads)
    const keepLocation = keepsDraft || !hadContent
    const currentOwner = workspaceId != null ? workspaceId : undefined
    const owner = keepLocation
      ? saved.workspaceId ?? uploads?.workspaceId ?? (keepsDraft ? currentOwner : undefined)
      : undefined
    const storedOwner = (keepsDraft || !hadContent) ? owner : undefined
    const linkedSessionId = keepsDraft
      ? (saved.linkedSessionId === undefined ? initialLink(owner) : saved.linkedSessionId)
      : !hadContent ? saved.linkedSessionId : undefined
    const next = { add: value, attachments: saved.attachments, workspaceId: owner, linkedSessionId }
    showDraft(next)
    if (uploads) setUploadView(uploads)
    const written = saveDraft(value, undefined, storedOwner ?? null, linkedSessionId === undefined ? RESET_DRAFT_SESSION_LINK : linkedSessionId)
    if (written && uploads) acceptDraftUploadText(value, storedOwner)
    if (!written && (owner !== saved.workspaceId || linkedSessionId !== saved.linkedSessionId)) {
      showDraft({ add: value, attachments: saved.attachments, workspaceId: saved.workspaceId, linkedSessionId: saved.linkedSessionId })
    }
    return { written, saved, linkedSessionId }
  }

  const onDraftChange = event => {
    if (draftLocked) return
    writeDraftText(event.target.value)
    resizeAdd(event.target)
  }

  /** Glossary suggestions refer to the complete draft, including its original whitespace. */
  const replaceDraftText = (expected: string, next: string) => {
    if (draftLocked || activeAction || storageInUse || isComposing()) return false
    const current = draftRef.current
    const saved = readDraft()
    if (expected !== current.add || expected !== saved.add || !sameDraftLocation(current, saved)) return false
    if (writeDraftText(next).written) return true
    showDraft(current)
    report('saveFailed')
    return false
  }

  /** Insert a transcript over `range` and save the draft, or refuse while the composer is busy. */
  const insertDraftText = (text: string, range: DraftRange): InsertResult | { kind: 'blocked' } => {
    if (draftLocked || activeAction || storageInUse || isComposing()) return { kind: 'blocked' }
    const result = insertTranscript(draftRef.current.add, text, range)
    if (result.kind !== 'inserted') return result
    const written = writeDraftText(result.text)
    if (!written.written) report('saveFailed')
    window.requestAnimationFrame(() => {
      const current = addRef.current
      if (!current || current.value !== result.text) return
      if (document.activeElement === document.body) focusOnDesktop(current)
      current.setSelectionRange(result.end, result.end)
      resizeAdd(current)
    })
    return result
  }

  /**
   * Match the main composer: anywhere in the composer area, Enter adds the note
   * instead of activating a focused control (which uses Space); on the textarea,
   * Shift+Enter keeps the native line break, and Enter that belongs to an IME
   * candidate pick is left to the browser. A held Enter must not add note after note.
   */
  const onDraftKeyDown = (event: React.KeyboardEvent<HTMLElement>, blockSubmit: boolean) => {
    const onInput = event.target === addRef.current
    const composing = isComposing() || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
    if (event.key === 'Escape' && composing) event.stopPropagation()
    if (event.key !== 'Enter' || event.defaultPrevented) return
    if (!onInput && !composing) {
      event.preventDefault()
      event.stopPropagation()
      if (event.shiftKey) return
    }
    const accelerated = event.ctrlKey || event.metaKey
    if (event.altKey || event.getModifierState('AltGraph')
      || (event.ctrlKey && event.metaKey) || (accelerated && event.shiftKey)) {
      event.preventDefault()
      return
    }
    if (event.shiftKey || composing) return
    event.preventDefault()
    if (!blockSubmit && !event.repeat) void add()
  }

  return {
    draft, binding, nextBindingTarget, draftLocked, isSubmitting, isRecalling, hasUnresolvedAttachments, attachmentItems,
    getDraftText: () => draftRef.current.add,
    replaceDraftText, reviewingTerms, setReviewingTerms,
    addRef, isComposing, onCompositionStart, onCompositionEnd,
    add, recall, insertDraftText, addFiles, removeAttachment, retryUpload, removeUpload, cycleBinding, changeWorkspace, onDraftChange, onDraftKeyDown,
  }
}
