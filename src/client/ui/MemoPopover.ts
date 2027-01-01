/**
 * The floating notes panel.
 *
 * State, handlers and effects for the list in view; the markup lives in the
 * sibling components, the geometry in usePanelGeometry and the store in
 * useSessionMemoStore.
 */
import React from 'react'
import type { PropsRuntime, RenderFactorySlot, SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots'
import type { FileDragService } from '@deepseek-ai/dsh-client-ui-file-drag/client'
import { SCOPE_MODE_KEY } from '../constants'
import {
  bindingActionKey,
  bindingContextOf,
  classifyBinding,
  describeComposerBinding,
  nextBinding,
} from '../domain/binding'
import type { LocaleLike } from '../i18n'
import type { PanelMessageKey } from '../i18n/panel'
import { bindableSessionId, UNASSIGNED_WORKSPACE, workspaceCatalogReady, workspaceChoices, workspaceForSession, workspaceById, type ScopeMode } from '../scope'
import { STORE_READY_LISTENERS, TODO_LISTENERS, notifyTodoChange } from '../storage/events'
import { retryStorage } from '../storage/boot'
import { readScopeMode, readSectionOrders, writeScopeMode, writeSectionOrders } from '../storage/prefs'
import { hasArchiveRetry, setArchiveRetry } from '../storage/archiveRetries'
import {
  clearCopyProgress,
  copyProgressRevision,
  readCopyProgress,
  subscribeCopyProgress,
  writeCopyProgress,
} from '../storage/copyProgress'
import { isHostConnectionFailure, storageFailure, storageMode } from '../storage/state'
import { readWorkspaceRecord } from '../storage/workspace'
import { useMemoStore, type WorkspaceNote } from './useSessionMemoStore'
import { usePanelGeometry } from './usePanelGeometry'

import { useSections } from './useSections'
import { useComposerDraft } from './useComposerDraft'
import { useVoiceDictation } from './voice'
import type { VoiceRuntime } from '@miorin/dsh-voice-dictation'
import { matchesNote, useNoteActions } from './useNoteActions'
import { useRowReorder } from './useRowReorder'
import { useClearConfirm } from './useClearConfirm'
import { useListEdge } from './useListEdge'
import { usePanelEscape } from './usePanelEscape'
import { scrollNoteIntoView } from './position'
import { orderNotes, type SectionOrders } from '../domain/order'
import {
  canCopyBrowserImage,
  copyAttachmentsToHostClipboard,
  copyImageAttachment,
  copyText,
  hostFileClipboardSupported,
  probeHostFileClipboard,
  subscribeHostFileClipboard,
} from '../domain/clipboard'
import {
  advanceCopyProgress,
  planCopyArchiveStep,
  remainingNoteView,
  type ClipboardCapabilities,
  type CopyArchiveStep,
} from '../domain/takeout'
import { appendToConversation, type ComposerInputForSession } from '../domain/forward'

import { TodoRow, type ArchiveActionView, type WriteLink } from './TodoRow'
import { Button } from './primitives'
import { PanelHead } from './PanelHead'
import { PanelFooter } from './PanelFooter'
import { ComposerForm } from './ComposerForm'
import { WorkspacePicker } from './WorkspacePicker'
import { NoteList } from './NoteList'

const h = React.createElement
const NOTE_HIGHLIGHT_MS = 2500

function subscribeStorageStatus(callback: () => void) {
  STORE_READY_LISTENERS.add(callback)
  TODO_LISTENERS.add(callback)
  return () => {
    STORE_READY_LISTENERS.delete(callback)
    TODO_LISTENERS.delete(callback)
  }
}

interface MemoComposerHandle {
  recall: ReturnType<typeof useComposerDraft>['recall']
  focus: () => void
}

type MemoComposerProps = Parameters<typeof useComposerDraft>[0] & {
  composerRef: React.Ref<MemoComposerHandle>
  closing?: boolean
  localeId: string
  sessionId: string
  nameOfWorkspace: (id: string) => string
  say: (key: PanelMessageKey, vars?: Record<string, string>) => string
  renderFactorySlot?: RenderFactorySlot
  readFileDrag: FileDragService['read']
  showBinding: boolean
  sessionTitle: (id: string) => string | undefined
  voiceRuntime: VoiceRuntime
  onPanelClose?: () => void
}

function MemoComposer({ composerRef, closing, sessionId, localeId, nameOfWorkspace, say, renderFactorySlot, readFileDrag, showBinding, sessionTitle, voiceRuntime, onPanelClose, ...options }: MemoComposerProps) {
  const { workspaceId, getBindableSessionId, canUpload, storageInUse, report } = options
  const {
    draft, binding, nextBindingTarget, draftLocked, isSubmitting, isRecalling, hasUnresolvedAttachments, attachmentItems,
    addRef, isComposing, onCompositionStart, onCompositionEnd,
    add, recall, addFiles, removeAttachment, removeUpload, retryUpload, cycleBinding, onDraftChange, onDraftKeyDown,
    getDraftText, insertDraftText, changeWorkspace, replaceDraftText, reviewingTerms, setReviewingTerms,
  } = useComposerDraft({ ...options, onSubmitStart: () => voice.clearAction(), onRecallStart: () => voice.cancel() })
  const destination = draft.workspaceId ?? workspaceId
  const destinationPending = !destination
  const owner = destination === UNASSIGNED_WORKSPACE ? null : destination
  const scopeKey = JSON.stringify([workspaceId, sessionId, destination, binding?.sessionId, closing])
  const disabled = draftLocked || isSubmitting || isRecalling || storageInUse || destinationPending || !!closing
  const voice = useVoiceDictation({
    runtime: voiceRuntime,
    locale: localeId,
    scopeKey,
    editorRef: addRef,
    workspaceId: owner ?? undefined,
    sessionId: binding?.sessionId,
    copyText: text => { void copyText(text).then(ok => report(ok ? 'copied' : 'copyFailed')) },
    getDraft: getDraftText,
    getRange: () => {
      const node = addRef.current
      // A restored, unfocused textarea starts at 0 even when it already contains a draft.
      if (!node || (document.activeElement !== node && !node.selectionStart && !node.selectionEnd)) {
        const end = getDraftText().length
        return { start: end, end }
      }
      return { start: node.selectionStart, end: node.selectionEnd }
    },
    insertText: insertDraftText,
    disabled: disabled || reviewingTerms,
  })
  const canReviewTerms = voice.state.phase === 'idle' && !voice.state.action?.review && voice.state.action?.kind !== 'busy'
  const blockSubmit = reviewingTerms || voice.busy || voice.state.phase === 'review'
  usePanelEscape(closing ? undefined : onPanelClose, () => voice.expanded || reviewingTerms)
  React.useImperativeHandle(composerRef, (): MemoComposerHandle => ({
    recall: (item, takeBack) => {
      if (blockSubmit) {
        report('recallBlocked')
        return Promise.resolve()
      }
      return recall(item, takeBack)
    },
    focus: () => addRef.current?.focus({ preventScroll: true }),
  }), [recall, report, blockSubmit])
  const workspaceTitle = destination ? workspaceById(destination)?.title : undefined
  let destinationHint: string | undefined
  if (!destination) destinationHint = say('scope.loading')
  else if (destination !== UNASSIGNED_WORKSPACE && !workspaceById(destination)) destinationHint = nameOfWorkspace(destination)
  else if (destination !== workspaceId || destination === UNASSIGNED_WORKSPACE || workspaceTitle) {
    destinationHint = say('add.destination', { workspace: workspaceTitle || nameOfWorkspace(destination) })
  }
  const placeholder = !destination
    ? say('scope.loading')
    : workspaceTitle
      ? say('add.workspacePlaceholder', { workspace: workspaceTitle })
      : say('add.placeholder')
  const bindingTargetName = binding?.level === 'session'
    ? sessionTitle(binding.sessionId)
    : binding?.level === 'workspace'
      ? (workspaceById(binding.workspaceId)?.title || nameOfWorkspace(binding.workspaceId))
      : undefined
  const bindingCopy = binding ? describeComposerBinding(binding, nextBindingTarget, bindingTargetName, say) : undefined
  const differentOwner = draft.workspaceId && draft.workspaceId !== workspaceId &&
    (draft.add.trim() || attachmentItems.length) && workspaceChoices().some(choice => choice.workspaceId !== draft.workspaceId)
  return h(ComposerForm, {
    say,
    draft: draft.add,
    placeholder,
    destination: destinationHint,
    destinationPending,
    draftPicker: differentOwner && !storageInUse && !draftLocked && !isSubmitting && !destinationPending
      ? h(WorkspacePicker, { say, destination: destinationHint, selectedId: draft.workspaceId, onSelect: changeWorkspace })
      : null,
    noteBinding: showBinding || (binding && binding.level !== 'none') ? {
      level: binding?.level ?? 'none',
      label: bindingCopy?.label ?? say('binding.none'),
      actionLabel: bindingCopy?.actionLabel,
      tooltip: bindingCopy?.tooltip ?? say('scope.loading'),
      disabled: !nextBindingTarget,
      onCycle: (event: React.MouseEvent<HTMLButtonElement>) => {
        const hadFocus = document.activeElement === event.currentTarget
        const next = cycleBinding()
        if (next && hadFocus && !nextBinding(next, bindingContextOf(workspaceId, getBindableSessionId?.()))) {
          addRef.current?.focus({ preventScroll: true })
        }
      },
    } : undefined,
    attachments: draft.attachments,
    attachmentItems,
    renderFactorySlot,
    readFileDrag,
    draftLocked,
    isSubmitting,
    isRecalling,
    hasUnresolvedAttachments,
    canUpload,
    storageInUse,
    onFiles: addFiles,
    onRemove: removeAttachment,
    onRemoveUpload: removeUpload,
    onRetryUpload: retryUpload,
    onReadFailed: () => report('attachmentReadFailed'),
    onUnavailable: () => report('attachmentUnavailable'),
    onBusy: () => report('attachmentBusy'),
    inputRef: addRef,
    onDraftChange,
    onCompositionStart,
    onCompositionEnd,
    onKeyDown: event => onDraftKeyDown(event, blockSubmit),
    voice: reviewingTerms ? undefined : voice,
    blockSubmit,
    review: !disabled && canReviewTerms && draft.add && renderFactorySlot ? {
      scopeKey, workspaceId: owner, getDraftText, isComposing, replaceDraftText, renderFactorySlot,
      onReviewChange: setReviewingTerms,
    } : undefined,
    onSubmit: event => {
      event.preventDefault()
      if (!isComposing() && !blockSubmit) void add()
    },
  })
}

const noteKey = (item: WorkspaceNote) => JSON.stringify([item.workspaceId, item.noteId])
const noteContentKey = (item: WorkspaceNote) => JSON.stringify([noteKey(item), item.text, item.attachments ?? []])

interface CopyRetry {
  item: WorkspaceNote
  completedAt: number
  pending: boolean
  generation: number
}

function archivedVersion(item: WorkspaceNote) {
  const note = readWorkspaceRecord(item.workspaceId).items.find(candidate => candidate.id === item.noteId)
  return note?.done && note.createdAt === item.createdAt && matchesNote(note, item) ? note.completedAt : undefined
}

type PartialForward = Extract<Awaited<ReturnType<typeof appendToConversation>>, { status: 'partial' }>

// Partial handoffs reference the retained draft instance on this page.
const partialForwards = new Map<string, PartialForward>()

function hasUnresolvedForward(result: PartialForward, current: ReturnType<ComposerInputForSession>): boolean {
  if (!result.state) return result.draftChanged
  if (!current) return true
  const draft = current.state.getSnapshot()
  if (result.draftChanged && draft.draft && draft.draft !== result.draftBefore) return true
  if (result.remainingAttachmentIds.some(id => draft.attachmentIds.includes(id))) return true
  return current.state === result.state && result.attachmentListChanged && draft.attachmentIds.length > 0
    && result.attachmentIdsBefore.some((id, index) => draft.attachmentIds[index] !== id)
}

export type NoteJump = Pick<WorkspaceNote, 'workspaceId' | 'noteId'> & {
  keyboardTrigger?: HTMLButtonElement
  viaSession?: true
}

export type InsertTarget = { workspaceId: string } | { sessionId: string }

interface MemoPopoverProps {
  sessionId: string
  surface?: 'popover' | 'main'
  closing?: boolean
  noteToReveal?: NoteJump
  getComposerInput: ComposerInputForSession
  renderFactorySlot?: RenderFactorySlot
  readFileDrag: FileDragService['read']
  say: (key: PanelMessageKey, vars?: Record<string, string | number>) => string
  locale?: LocaleLike
  getLocaleId?: () => string
  localeId?: string
  anchorRef: React.RefObject<HTMLButtonElement | null>
  placement: string
  focusComposerOnMount: boolean
  onClose?: (restoreFocus?: boolean) => void
  onOpenWorkspace?: (note: NoteJump) => void
  onOpenSession: (sessionId: string, note: NoteJump) => void
  archiveLink: (sessionId: string) => (() => void) | undefined
  useSessionAccess?: PropsRuntime<'main'>['useSessionAccess']
  openInsertTarget?: (target: InsertTarget, operation: AbortController) => Promise<string | undefined>
  getActiveSessionId: () => string
  sessionIssue: (id: string, allowBlank?: boolean) =>
    'session.archived' | 'session.blank' | 'session.missing' | 'session.loading' | 'toast.sessionUnavailable' | undefined
  sessionTitle: (id: string) => string | undefined
  onToast?: (kind: string, vars?: Record<string, string>) => void
  voiceRuntime: VoiceRuntime
}

export function MemoPopover(props: MemoPopoverProps) {
  const isMainSurface = props.surface === 'main'
  const say = props.say
  const localeService = props.locale
  // Re-render the open panel on language changes independently of the frame seat.
  const subscribeLocale = React.useCallback(callback => {
    if (localeService && typeof localeService.subscribe === 'function') return localeService.subscribe(callback)
    return () => {}
  }, [localeService])
  const readLocaleRevision = React.useCallback(() => {
    if (!localeService) return 0
    try {
      const snapshot = typeof localeService.getSnapshot === 'function'
        ? localeService.getSnapshot()
        : localeService.getLocale()
      return snapshot && typeof snapshot === 'object' ? snapshot.revision ?? 0 : 0
    } catch {
      return 0
    }
  }, [localeService])
  React.useSyncExternalStore(subscribeLocale, readLocaleRevision, () => 0)
  const localeId = typeof props.getLocaleId === 'function'
    ? props.getLocaleId()
    : (props.localeId || 'en')
  const sessionId = props.sessionId || ''
  /** The saved filter applies whenever its workspace is available. */
  const [mode, setMode] = React.useState(() => readScopeMode())
  React.useEffect(() => {
    const onStorage = event => {
      if (event && event.key === SCOPE_MODE_KEY) setMode(readScopeMode())
    }
    const onStoreChange = () => {
      const current = storageMode()
      if (current === 'host' || current === 'error') setMode(readScopeMode())
    }
    TODO_LISTENERS.add(onStoreChange)
    window.addEventListener('storage', onStorage)
    return () => {
      TODO_LISTENERS.delete(onStoreChange)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  const sessionWorkspace = workspaceForSession(sessionId)
  const catalogReady = workspaceCatalogReady()
  // A visit belongs to this panel only. Returning to Global also leaves the saved filter alone.
  const [visit, setVisit] = React.useState<{ sessionId: string; workspaceId: string | null }>()
  const visiting = visit?.workspaceId ? workspaceById(visit.workspaceId) : undefined
  const validVisit = visit?.sessionId === sessionId && (visit.workspaceId === null || Boolean(visiting))
  React.useLayoutEffect(() => {
    if (visit && !validVisit && (catalogReady || visit.sessionId !== sessionId)) setVisit(undefined)
  }, [visit, validVisit, catalogReady, sessionId])
  const workspace = validVisit && visiting ? visiting : sessionWorkspace
  const workspaceId = workspace?.workspaceId ?? (catalogReady ? UNASSIGNED_WORKSPACE : null)
  const [dismissedSessionJump, dismissSessionJump] = React.useState<NoteJump>()
  const jump = props.noteToReveal
  const showLinkedNote = jump?.viaSession && jump !== dismissedSessionJump && jump.workspaceId !== workspace?.workspaceId
  const workspaceFilter = validVisit ? visit.workspaceId
    : mode === 'workspace' && !showLinkedNote ? workspace?.workspaceId ?? null : null
  const getBindableSessionId = () => workspace?.workspaceId === sessionWorkspace?.workspaceId ? bindableSessionId(sessionId) : undefined
  const effectiveMode = workspaceFilter ? 'workspace' : 'global'
  const nameOfWorkspace = (id: string) => {
    if (id === UNASSIGNED_WORKSPACE) return say('scope.unassigned')
    if (!catalogReady) return say('scope.loading')
    const entry = workspaceById(id)
    return entry ? entry.title || id : say('scope.removed')
  }
  const report = typeof props.onToast === 'function' ? props.onToast : () => {}
  const { allItems, syncError, commit, moveNote } = useMemoStore(workspaceFilter)
  const workspaceItems = React.useMemo(() => workspace
    ? allItems.filter(item => item.workspaceId === workspace.workspaceId)
    : [], [allItems, workspace])
  const items = React.useMemo(() => workspaceFilter
    ? workspaceItems.map(item => ({ ...item, id: item.noteId }))
    : allItems, [allItems, workspaceFilter, workspaceItems])
  const storeMode = React.useSyncExternalStore(subscribeStorageStatus, storageMode, storageMode)
  React.useSyncExternalStore(subscribeCopyProgress, copyProgressRevision, copyProgressRevision)
  const hostFilesSupported = React.useSyncExternalStore(
    subscribeHostFileClipboard,
    hostFileClipboardSupported,
    hostFileClipboardSupported,
  )
  React.useEffect(() => {
    if (storeMode === 'host') void probeHostFileClipboard()
  }, [storeMode])
  const clipboardCapabilities: ClipboardCapabilities = {
    hostFiles: storeMode === 'host' && hostFilesSupported,
    browserImage: storeMode === 'host' && canCopyBrowserImage(),
  }
  const countsAvailable = storeMode === 'host' || storeMode === 'local'
  const globalOpenCount = countsAvailable ? allItems.filter(item => !item.done).length : null
  const workspaceOpenCount = countsAvailable && workspace ? workspaceItems.filter(item => !item.done).length : null
  const countStatus = storeMode === 'error' ? say('storage.hostError') : say('storage.loading')
  const failure = React.useSyncExternalStore(subscribeStorageStatus, storageFailure, storageFailure)
  const connectionError = storeMode === 'error' || (storeMode === 'host' && isHostConnectionFailure(failure))
  const storageInUse = connectionError && failure?.code === 'STORE_IN_USE'
  const [retrying, setRetrying] = React.useState(false)
  const { sectionsRef, showOpen, showDone, toggleOpen, toggleDone, applySections } = useSections()
  /** Rows with a binding or archive write in flight; their other actions wait for it. */
  const pendingWrites = React.useRef(new Set<string>())
  const [archiving, setArchiving] = React.useState<ReadonlySet<string>>(() => new Set())
  // The latest manual archive owns the retry, even when the archived section is collapsed.
  const copyGeneration = React.useRef(0)
  const [copyRetry, setCopyRetry] = React.useState<CopyRetry>()
  React.useLayoutEffect(() => {
    setCopyRetry(undefined)
    return () => { copyGeneration.current++ }
  }, [sessionId, workspaceId, workspaceFilter, props.closing, storeMode])
  React.useLayoutEffect(() => {
    if (copyRetry && archivedVersion(copyRetry.item) !== copyRetry.completedAt) {
      copyGeneration.current++
      setCopyRetry(undefined)
    }
  }, [items, copyRetry])

  const retryCopy = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!copyRetry || copyRetry.pending || copyGeneration.current !== copyRetry.generation) return
    const button = event.currentTarget
    const { item, completedAt } = copyRetry
    const generation = ++copyGeneration.current
    const current = () => copyGeneration.current === generation && archivedVersion(item) === completedAt
    // Storage can change before the corresponding cross-tab event arrives.
    if (!current()) {
      setCopyRetry(undefined)
      notifyTodoChange()
      report('noteChanged')
      return
    }
    setCopyRetry({ ...copyRetry, generation, pending: true })
    const copied = await copyText(item.text, current)
    if (copyGeneration.current !== generation) return
    if (!current()) {
      setCopyRetry(undefined)
      return
    }
    if (copied && document.activeElement === button && !document.getSelection()?.toString()) {
      panelRef.current?.querySelector<HTMLElement>('.dsh-an-doneToggle')?.focus({ preventScroll: true })
    }
    setCopyRetry(copied ? undefined : { ...copyRetry, generation })
    report(copied ? 'copied' : 'copyFailed')
  }

  const inserting = React.useRef(new Map<string, { operation: AbortController; target?: WriteLink }>())
  const [inserts, setInserts] = React.useState(() => new Map(inserting.current))
  React.useLayoutEffect(() => {
    const operations = inserting.current
    setInserts(new Map())
    // Main-panel inserts belong to the navigation and outlive this page.
    if (isMainSurface) return
    return () => {
      for (const { operation } of operations.values()) operation.abort()
      operations.clear()
    }
  }, [sessionId, isMainSurface, props.closing])
  const canUpload = storeMode === 'host'
  const composerRef = React.useRef<MemoComposerHandle>(null)
  const { setDone, move, takeBack, setNoteBinding } = useNoteActions({ commit, moveNote, report })
  const panelRef = React.useRef<HTMLElement>(null)
  const {
    style,
    resizeCorner,
    resetPanelSize,
    startPanelResize,
    onPanelResizeKeyDown,
  } = usePanelGeometry(props.anchorRef, isMainSurface ? 'main' : props.placement, panelRef, props.closing)

  const [orders, setOrders] = React.useState(readSectionOrders)
  const chooseOrder = (patch: Partial<SectionOrders>) => {
    setOrders(current => ({ ...current, ...patch }))
    writeSectionOrders(patch)
  }
  const openItems = orderNotes(items, 'open', orders.open, workspace?.workspaceId, sessionId)
  const doneItems = orderNotes(items, 'done', orders.done, workspace?.workspaceId, sessionId)
  const manualOrder = orders.open === 'manual'
  const openCount = openItems.length
  const total = items.length
  const { listRef, listHasMore, syncListEdge } = useListEdge({ items, showOpen, showDone })
  const openById = new Map(openItems.map(item => [item.id, item]))
  const reorder = useRowReorder({
    ids: manualOrder && !props.closing ? openItems.map(item => item.id) : [],
    groupFor: id => openById.get(id)?.workspaceId,
    scrollRef: listRef,
    onMove: (id, index) => {
      const item = openById.get(id)
      if (!manualOrder || !item) return Promise.resolve(false)
      const first = openItems.findIndex(candidate => candidate.workspaceId === item.workspaceId)
      return move(item, index - first)
    },
  })

  const [revealedNote, setRevealedNote] = React.useState<{ note: NoteJump; highlighted: boolean }>()
  const revealRowRef = React.useRef<HTMLLIElement>(null)
  const noteToReveal = props.noteToReveal
  const revealItem = noteToReveal && (noteToReveal.viaSession || workspace?.workspaceId === noteToReveal.workspaceId)
    ? items.find(item => item.workspaceId === noteToReveal.workspaceId && item.noteId === noteToReveal.noteId)
    : undefined
  React.useLayoutEffect(() => {
    if (!noteToReveal || !revealItem || revealedNote?.note === noteToReveal) return
    const section = revealItem.done ? 'done' : 'open'
    if (!sectionsRef.current[section]) {
      applySections({ ...sectionsRef.current, [section]: true })
      return
    }
    const list = listRef.current
    const row = revealRowRef.current
    if (!list || !row) return
    scrollNoteIntoView(list, row)
    const { keyboardTrigger } = noteToReveal
    if (keyboardTrigger && (document.activeElement === keyboardTrigger || document.activeElement === document.body)) {
      row.focus({ preventScroll: true })
    }
    syncListEdge()
    setRevealedNote({ note: noteToReveal, highlighted: true })
  })
  React.useEffect(() => {
    if (!revealedNote?.highlighted) return
    const timer = window.setTimeout(() => {
      setRevealedNote(current => current === revealedNote ? { ...revealedNote, highlighted: false } : current)
    }, NOTE_HIGHLIGHT_MS)
    return () => window.clearTimeout(timer)
  }, [revealedNote])

  const clearDone = async () => {
    const idsByWorkspace = new Map<string, Set<string>>()
    for (const item of doneItems) {
      const ids = idsByWorkspace.get(item.workspaceId)
      if (ids) ids.add(item.noteId)
      else idsByWorkspace.set(item.workspaceId, new Set([item.noteId]))
    }
    let clearedAny = false
    for (const [owner, ids] of idsByWorkspace) {
      const ok = await commit(owner, current => current.filter(item => !item.done || !ids.has(item.id)))
      if (!ok) {
        report(clearedAny ? 'clearPartial' : 'saveFailed')
        return
      }
      clearedAny = true
    }
    report('cleared')
    applySections({ open: sectionsRef.current.open, done: false })
  }
  const { confirmClear, askClearConfirm, dismissClearConfirm, confirmClearDone } = useClearConfirm({
    sessionId,
    scope: workspaceFilter,
    showDone,
    doneCount: doneItems.length,
    onConfirm: clearDone,
  })

  const chooseScope = (next: ScopeMode) => {
    if (next === effectiveMode) return
    if (jump?.viaSession) dismissSessionJump(jump)
    dismissClearConfirm()
    if (validVisit && next === 'global') {
      setVisit({ sessionId, workspaceId: null })
      return
    }
    setVisit(undefined)
    writeScopeMode(next)
    setMode(next)
    notifyTodoChange()
  }

  const chooseWorkspace = (workspaceId: string) => {
    if (jump?.viaSession) dismissSessionJump(jump)
    dismissClearConfirm()
    setVisit({ sessionId, workspaceId })
  }

  const insertItem = async (item: WorkspaceNote, trigger: HTMLButtonElement, target?: WriteLink) => {
    const key = noteKey(item)
    const contentKey = noteContentKey(item)
    if (inserting.current.has(key) || pendingWrites.current.has(key)) return
    const mode = storageMode()
    if (mode === 'probing' || mode === 'error') {
      report('saveFailed')
      return
    }
    const unchanged = () => {
      const current = readWorkspaceRecord(item.workspaceId).items.find(note => note.id === item.noteId)
      return Boolean(current && !current.done && matchesNote(current, item))
    }
    const noteChanged = () => {
      // A competing write may be visible before the browser delivers its storage event.
      notifyTodoChange()
      report('noteChanged')
    }
    if (!unchanged()) return noteChanged()
    const retryArchive = hasArchiveRetry(contentKey)
    const operation = new AbortController()
    inserting.current.set(key, { operation, target })
    setInserts(new Map(inserting.current))
    try {
      if (!retryArchive) {
        let destination = sessionId
        if (target) {
          const address = target === 'workspace' ? { workspaceId: item.workspaceId }
            : item.linkedSessionId ? { sessionId: item.linkedSessionId } : undefined
          if (!address || !props.openInsertTarget) return
          const opened = await props.openInsertTarget(address, operation)
          if (!opened || operation.signal.aborted) return
          destination = opened
        }
        const allowBlank = target === 'workspace' || !item.linkedSessionId
        const bindingIsCurrent = () => props.getActiveSessionId() === destination && !props.sessionIssue(destination, allowBlank) && unchanged()
        if (!unchanged()) return noteChanged()
        if (props.sessionIssue(destination, allowBlank)) return report('sessionUnavailable')
        if (!destination || props.getActiveSessionId() !== destination) return report('sessionMismatch')
        const partialKey = JSON.stringify([contentKey, destination])
        const previous = partialForwards.get(partialKey)
        if (previous && hasUnresolvedForward(previous, props.getComposerInput(destination))) {
          report('insertPartial')
          return
        }
        partialForwards.delete(partialKey)
        // Address only this transfer to the selected editor. Archive against the original binding.
        const payload = target ? { ...item, linkedSessionId: destination } : item
        const result = await appendToConversation(destination, payload, props.getComposerInput, operation.signal, bindingIsCurrent)
        if (result.status === 'partial') {
          partialForwards.set(partialKey, result)
          report('insertPartial')
          return
        }
        if (result.status === 'sessionMismatch' && !unchanged()) return noteChanged()
        if (result.status !== 'inserted') {
          if (result.status !== 'cancelled') report(result.status)
          return
        }
        setArchiveRetry(contentKey, true)
      }
      const restoreFocus = document.activeElement === trigger
      const ok = await setDone(item, true).catch(() => false)
      if (ok) {
        setArchiveRetry(contentKey, false)
        clearCopyProgress(contentKey)
        if (restoreFocus) requestAnimationFrame(() => {
          if (document.activeElement !== document.body && document.activeElement !== trigger) return
          panelRef.current?.querySelector<HTMLElement>('.dsh-an-doneToggle')?.focus({ preventScroll: true })
        })
      }
      const success = retryArchive ? 'archived' : item.attachments?.length ? 'insertedWithAttachments' : 'inserted'
      report(ok ? success : 'archiveFailed')
    } finally {
      operation.abort()
      if (inserting.current.get(key)?.operation === operation) {
        inserting.current.delete(key)
        setInserts(new Map(inserting.current))
      }
    }
  }

  /**
   * 退回 moves the note's text into the top composer and removes the row.
   * The composer is the only text editor, so recalling over an existing draft
   * would silently destroy it; ask the user to send or clear it first instead.
   */
  const recallItem = (item: WorkspaceNote) => {
    const key = noteKey(item)
    if (!inserting.current.has(key) && !pendingWrites.current.has(key)) {
      void composerRef.current?.recall(item, async target => {
        const ok = await takeBack(target)
        if (ok) clearCopyProgress(noteContentKey(target))
        return ok
      })
    }
  }

  const undoCopyProgress = (item: WorkspaceNote, trigger: HTMLButtonElement) => {
    const key = noteKey(item)
    if (inserting.current.has(key) || pendingWrites.current.has(key)) return
    const hadFocus = document.activeElement === trigger
    const rowEl = trigger.closest('.dsh-an-row')
    clearCopyProgress(noteContentKey(item))
    if (hadFocus) requestAnimationFrame(() => {
      if (document.activeElement !== document.body && document.activeElement !== trigger) return
      rowEl?.querySelector<HTMLElement>('.dsh-an-archive')?.focus({ preventScroll: true })
    })
  }

  const archiveActionFor = (step: CopyArchiveStep, pending: boolean): ArchiveActionView => {
    const labelKey = step.kind === 'text' ? (step.archive ? 'item.copyArchive' : 'item.copyText')
      : step.kind === 'files' ? (step.attachments.length === 1 ? 'item.copyAttachmentArchive' : 'item.copyAttachmentsArchive')
        : step.kind === 'image' ? (step.archive ? 'item.copyAttachmentArchive' : 'item.copyAttachment')
          : 'item.archive'
    return { label: say(labelKey), icon: step.archive ? 'archive' : 'copy', pending }
  }

  /**
   * Take out remaining parts progressively or reopen an archived note.
   * When the final step moves a row out of its section, keyboard focus lands
   * on the archive toggle of the row that took its place, or on the section head.
   */
  const toggleArchive = async (item: WorkspaceNote, trigger: HTMLButtonElement) => {
    const key = noteKey(item)
    const contentKey = noteContentKey(item)
    if (inserting.current.has(key) || pendingWrites.current.has(key)) return
    const mode = storageMode()
    if (mode === 'probing' || mode === 'error') { report('saveFailed'); return }
    const done = item.done !== true
    const hadFocus = document.activeElement === trigger
    const rows = trigger.closest('.dsh-an-rows')
    const index = rows ? [...rows.children].findIndex(node => node.contains(trigger)) : -1
    const moveFocusAfterLeave = () => {
      if (!hadFocus) return
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body && document.activeElement !== trigger) return
        const remaining = rows?.isConnected ? [...rows.children] : []
        const next = remaining[Math.min(index, remaining.length - 1)]?.querySelector<HTMLElement>('.dsh-an-archive')
        ;(next ?? panelRef.current?.querySelector<HTMLElement>('.dsh-an-doneToggle'))?.focus({ preventScroll: true })
      })
    }
    const setBusy = (active: boolean) => setArchiving(current => {
      if (active === current.has(key)) return current
      const next = new Set(current)
      if (active) next.add(key)
      else next.delete(key)
      return next
    })
    pendingWrites.current.add(key)
    setBusy(true)
    const generation = ++copyGeneration.current
    const current = () => generation === copyGeneration.current
    setCopyRetry(undefined)
    try {
      const progress = done ? readCopyProgress(contentKey) : undefined
      const step = done ? planCopyArchiveStep(item, progress, clipboardCapabilities) : undefined
      const copied = !step || step.kind === 'none' ? false
        : step.kind === 'text' ? await copyText(step.text, current)
          : step.kind === 'files' ? await copyAttachmentsToHostClipboard(step.attachments)
            : await copyImageAttachment(step.attachment)
      if (step && step.kind !== 'none' && !copied && (!step.archive || step.kind !== 'text')) {
        report('copyFailed')
        return
      }
      if (step && step.archive === false) {
        writeCopyProgress(contentKey, advanceCopyProgress(progress, step))
        report(step.kind === 'text' ? 'copiedText' : 'copiedAttachment')
        return
      }
      const ok = await setDone(item, done).catch(() => false)
      if (!ok) {
        report(copied ? 'copiedArchiveFailed' : 'saveFailed')
        return
      }
      if (done) setArchiveRetry(contentKey, false)
      clearCopyProgress(contentKey)
      if (step?.kind === 'text') {
        if (!current()) return
        if (!copied) {
          const completedAt = archivedVersion(item)
          if (completedAt === undefined) return report('noteChanged')
          setCopyRetry({ item, completedAt, generation, pending: false })
        }
      }
      report(!done ? 'unarchived' : step?.kind === 'none' ? 'archived' : copied ? 'copiedArchived' : 'archivedCopyFailed')
      moveFocusAfterLeave()
    } finally {
      pendingWrites.current.delete(key)
      setBusy(false)
    }
  }

  const cycleRowBinding = async (item: WorkspaceNote, hadFocus: boolean) => {
    const key = noteKey(item)
    const pending = pendingWrites.current
    if (inserting.current.has(key) || pending.has(key) || !countsAvailable) return false
    const ctx = bindingContextOf(workspaceId, getBindableSessionId())
    const current = classifyBinding(item.workspaceId, item.linkedSessionId)
    const target = nextBinding(current, ctx)
    if (!target) return false
    pending.add(key)
    try {
      const movedAcrossWorkspaces = target.workspaceId !== item.workspaceId
      const result = await setNoteBinding(item, target)
      if (!result.ok) return false
      const leftWorkspaceFilter = Boolean(workspaceFilter && target.workspaceId !== workspaceFilter)
      if (leftWorkspaceFilter) report('unlinkedGlobal')
      // Follow a moved row or a link that disappears after the last available step.
      if (hadFocus && (movedAcrossWorkspaces || !nextBinding(target, ctx))) {
        const nextRowId = workspaceFilter
          ? (result.noteId ?? item.noteId)
          : JSON.stringify([target.workspaceId, result.noteId ?? item.noteId])
        requestAnimationFrame(() => {
          const active = document.activeElement
          if (active && active !== document.body && panelRef.current?.contains(active)) return
          if (leftWorkspaceFilter) {
            composerRef.current?.focus()
            return
          }
          const nextRow = [...(panelRef.current?.querySelectorAll<HTMLLIElement>('.dsh-an-row') ?? [])]
            .find(node => node.dataset.rowId === nextRowId)
          const nextBtn = nextRow?.querySelector<HTMLButtonElement>('.dsh-an-sessionBinding:not(:disabled)')
            ?? nextRow?.querySelector<HTMLButtonElement>('.dsh-an-rewind')
          nextBtn?.focus({ preventScroll: true })
        })
      }
      return true
    } finally {
      pending.delete(key)
    }
  }

  const row = (item: WorkspaceNote) => {
    const owner: string = item.workspaceId
    const linkedSessionId = item.linkedSessionId
    const issue = linkedSessionId && props.sessionIssue(linkedSessionId)
    const currentSession = !issue && linkedSessionId === sessionId
    const viewArchive = linkedSessionId && issue === 'session.archived' && props.archiveLink(linkedSessionId)
    const sessionLink = linkedSessionId ? {
      current: currentSession,
      archive: viewArchive && props.useSessionAccess ? {
        id: linkedSessionId as SessionIdOf, open: viewArchive, useSessionAccess: props.useSessionAccess,
      } : undefined,
      unavailable: issue ? say(issue) : undefined,
      title: props.sessionTitle(linkedSessionId),
      onOpen: currentSession || issue ? undefined : (event: React.MouseEvent<HTMLButtonElement>) => props.onOpenSession(linkedSessionId, {
        workspaceId: owner, noteId: item.noteId, viaSession: true,
        keyboardTrigger: event.detail === 0 && event.currentTarget === document.activeElement ? event.currentTarget : undefined,
      }),
    } : undefined
    const rowCtx = bindingContextOf(workspaceId, getBindableSessionId())
    const rowBinding = classifyBinding(owner, linkedSessionId)
    const rowNext = nextBinding(rowBinding, rowCtx)
    const bindingAction = countsAvailable && rowNext ? {
      actionLevel: rowNext.level,
      label: say(bindingActionKey(rowBinding, rowNext)),
      onCycle: (hadFocus: boolean) => cycleRowBinding(item, hadFocus),
    } : undefined
    const showWorkspace = isMainSurface || effectiveMode === 'global'
    const canOpenWorkspace = showWorkspace && owner !== UNASSIGNED_WORKSPACE
      && workspaceById(owner) !== undefined && props.onOpenWorkspace
    const key = noteKey(item)
    const contentKey = noteContentKey(item)
    const archived = item.done === true
    const progress = archived ? undefined : readCopyProgress(contentKey)
    const view = archived ? undefined : remainingNoteView(item, progress)
    const archivePending = archiving.has(key)
    const archiveAction: ArchiveActionView = archived
      ? { label: say('item.unarchive'), icon: 'unarchive', pending: archivePending }
      : archiveActionFor(planCopyArchiveStep(item, progress, clipboardCapabilities), archivePending)
    return h(TodoRow, {
      key: item.id,
      item,
      archived,
      insertPending: inserts.has(key),
      pendingLink: inserts.get(key)?.target,
      main: isMainSurface,
      retryArchive: hasArchiveRetry(contentKey),
      sessionLink,
      bindingAction,
      workspaceName: showWorkspace ? nameOfWorkspace(owner) : undefined,
      removedWorkspaceId: catalogReady && owner !== UNASSIGNED_WORKSPACE && !workspaceById(owner) ? owner : undefined,
      isCurrentWorkspace: sessionWorkspace?.workspaceId === owner,
      onOpenWorkspace: canOpenWorkspace
        ? (event: React.MouseEvent<HTMLButtonElement>) => props.onOpenWorkspace({
            workspaceId: owner,
            noteId: item.noteId,
            keyboardTrigger: event.detail === 0 && event.currentTarget === document.activeElement ? event.currentTarget : undefined,
          })
        : undefined,
      rowRef: item === revealItem ? revealRowRef : undefined,
      highlighted: item === revealItem && revealedNote?.note === noteToReveal && revealedNote.highlighted,
      say,
      renderFactorySlot: props.renderFactorySlot,
      localeId,
      onInsert: insertItem,
      onRecall: recallItem,
      onUndoCopy: view?.hasProgress ? undoCopyProgress : undefined,
      onToggleArchive: toggleArchive,
      visibleText: view?.text,
      visibleAttachments: view ? view.attachments.map(entry => entry.attachment) : undefined,
      archiveAction,
      dragProps: manualOrder && !item.done ? reorder.dragProps(item.id) : undefined,
      onReorderKey: manualOrder && !item.done ? reorder.reorderKey(item.id) : undefined,
    })
  }

  const bodyChildren = [
    h(PanelHead, {
      say,
      surface: isMainSurface ? 'main' : 'popover',
      globalOpenCount,
      workspaceOpenCount,
      workspaceName: workspace ? workspace.title || say('scope.workspace') : null,
      workspaceId: workspace?.workspaceId,
      sessionWorkspaceId: sessionWorkspace?.workspaceId,
      onWorkspaceChange: chooseWorkspace,
      workspacePending: !workspace && !catalogReady,
      countStatus,
      onClose: isMainSurface ? undefined : props.onClose,
      scopeMode: effectiveMode,
      onScopeChange: chooseScope,
    }),
    connectionError && h('div', { className: 'dsh-an-storageStatus' },
      h('div', { role: 'status' },
        h('p', null, say(storageInUse ? 'storage.inUse' : 'storage.hostError')),
        failure && h('p', { className: 'dsh-an-storageFailure' }, say('storage.failure', { code: failure.code })),
      ),
      h('button', {
        type: 'button',
        className: 'dsh-an-mini dsh-an-reconnect',
        'aria-disabled': retrying,
        'aria-busy': retrying,
        onClick: async (event: React.MouseEvent<HTMLButtonElement>) => {
          if (retrying) return
          const button = event.currentTarget
          const hadFocus = document.activeElement === button
          setRetrying(true)
          try {
            const restored = await retryStorage() === 'host'
            if (restored && hadFocus && (document.activeElement === button || document.activeElement === document.body)) {
              composerRef.current?.focus()
            }
          } finally {
            setRetrying(false)
          }
        },
      }, say(retrying ? 'storage.reconnecting' : 'storage.retry')),
    ),
    h(MemoComposer, {
      composerRef,
      closing: props.closing,
      sessionId,
      localeId,
      voiceRuntime: props.voiceRuntime,
      onPanelClose: props.onClose,
      nameOfWorkspace,
      say,
      workspaceId,
      showBinding: Boolean(sessionId),
      sessionTitle: id => {
        const issue = props.sessionIssue(id)
        const title = props.sessionTitle(id)
        return issue ? [say(issue), title].filter(Boolean).join(' · ') : title
      },
      getBindableSessionId,
      commit,
      report,
      onSavedTo: targetWorkspace => {
        if (workspaceFilter && targetWorkspace !== workspaceFilter) report('savedElsewhere', { workspace: nameOfWorkspace(targetWorkspace) })
      },
      storageInUse,
      canUpload,
      focusOnMount: props.focusComposerOnMount,
      renderFactorySlot: props.renderFactorySlot,
      readFileDrag: props.readFileDrag,
    }),
    copyRetry && h('div', { className: 'dsh-an-copyStatus' },
      h('div', null, say('toast.archivedCopyFailed'),
        h('div', { className: 'dsh-an-copyStatusPreview', dir: 'auto' }, copyRetry.item.text),
      ),
      h(Button, {
        size: 'sm', variant: 'outline',
        'aria-busy': copyRetry.pending, 'aria-disabled': copyRetry.pending,
        onClick: retryCopy,
      }, say('item.retryCopy'))),
    storeMode === 'probing' && h('p', { className: 'dsh-an-listStatus', role: 'status' }, countStatus),
    storeMode !== 'probing' && h(NoteList, {
      say,
      listRef,
      listHasMore,
      syncListEdge,
      showOpen,
      toggleOpen,
      openItems,
      openListRef: reorder.listRef,
      hideEmptyState: storageInUse,
      openCount,
      total,
      row,
      showDone,
      toggleDone,
      doneItems,
      orders,
      chooseOrder,
      clearConfirmText: say(workspaceFilter ? 'popover.clearConfirm' : 'popover.clearGlobalConfirm', { n: doneItems.length }),
      confirmClear,
      askClearConfirm,
      dismissClearConfirm,
      confirmClearDone,
    }),
    h(PanelFooter, { say, mode: connectionError ? 'error' : storeMode, syncError }),
  ]

  if (isMainSurface) {
    return h(
      'section',
      {
        ref: panelRef as React.RefObject<HTMLElement>,
        className: 'dsh-an-mainStage',
        'aria-label': say('popover.title'),
        'data-dsh-sideby-note-main': '',
      },
      h('div', { className: 'dsh-an-mainColumn' }, ...bodyChildren),
    )
  }

  const resizeCornerPath = resizeCorner === 'bottom-right'
    ? 'M 21.73 7.49 C 20.76 16.62 16.62 20.76 7.49 21.73'
    : 'M 6.27 7.49 C 7.24 16.62 11.38 20.76 20.51 21.73'
  const content = h(
    'div',
    {
      ref: panelRef as React.RefObject<HTMLDivElement>,
      className: 'dsh-an-popover',
      style,
      role: 'dialog',
      'aria-label': say('popover.title'),
      'data-placement': props.placement,
    },
    resizeCorner
      ? h('div', {
          className: 'dsh-an-resizeHandle',
          'data-corner': resizeCorner,
          role: 'separator',
          'aria-label': say('resize.panel'),
          'aria-keyshortcuts': 'ArrowLeft ArrowRight ArrowUp ArrowDown Home',
          tabIndex: 0,
          title: say('resize.hint'),
          onPointerDown: startPanelResize,
          onDoubleClick: resetPanelSize,
          onKeyDown: onPanelResizeKeyDown,
        },
          h('svg', {
            className: 'dsh-an-resizeCorner',
            viewBox: '0 0 28 28',
            width: 28,
            height: 28,
            fill: 'none',
            'aria-hidden': 'true',
          },
            h('path', {
              d: resizeCornerPath,
              stroke: 'currentColor',
              strokeWidth: 3,
              strokeLinecap: 'round',
              vectorEffect: 'non-scaling-stroke',
            }),
          ),
        )
      : null,
    ...bodyChildren,
  )

  return content
}
