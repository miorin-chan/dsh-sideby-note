/**
 * The notes panel shared by the floating popover and the main global view.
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
  bindingContextOf,
  classifyBinding,
  describeDestination,
  nextBindingActionKey,
  nextComposerBinding,
  type ComposerBindingContext,
  type NoteBinding,
} from '../domain/binding'
import type { LocaleLike } from '../i18n'
import type { PanelMessageKey } from '../i18n/panel'
import {
  bindableSessionId,
  recentContextWorkspace,
  UNASSIGNED_WORKSPACE,
  workspaceById,
  workspaceCatalogReady,
  workspaceChoices,
  workspaceForAnySession,
  workspaceForSession,
  type NoteWorkspace,
  type ScopeMode,
} from '../scope'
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

import { TodoRow, type ArchiveActionView, type PrimaryAction } from './TodoRow'
import { BindingGlyph, Button, withTooltip } from './primitives'
import { PanelHead } from './PanelHead'
import { PanelFooter } from './PanelFooter'
import { ComposerForm } from './ComposerForm'
import { RowBindingMenu, WorkspacePicker } from './WorkspacePicker'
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
  sessionWorkspaceId?: string
  nameOfWorkspace: (id: string) => string
  say: (key: PanelMessageKey, vars?: Record<string, string>) => string
  renderFactorySlot?: RenderFactorySlot
  readFileDrag: FileDragService['read']
  rawSessionTitle: (id: string) => string | undefined
  sessionIssue: (id: string) => PanelMessageKey | undefined
  onOpenSession: (sessionId: string) => void
  voiceRuntime: VoiceRuntime
  onPanelClose?: () => void
}

function MemoComposer({
  composerRef, closing, sessionId, sessionWorkspaceId, localeId, nameOfWorkspace, say, renderFactorySlot,
  readFileDrag, rawSessionTitle, sessionIssue, onOpenSession, voiceRuntime, onPanelClose, ...options
}: MemoComposerProps) {
  const { workspaceId, getBindableSessionId, canUpload, storageInUse, report } = options
  const workspacePickerBtnRef = React.useRef<HTMLButtonElement>(null)
  const {
    draft, binding, draftLocked, isSubmitting, isRecalling, hasUnresolvedAttachments, attachmentItems,
    addRef, composing, isComposing, onCompositionStart, onCompositionEnd,
    add, recall, addFiles, removeAttachment, removeUpload, retryUpload, selectBinding, onDraftChange, onDraftKeyDown,
    getDraftText, insertDraftText,
  } = useComposerDraft({ ...options, onSubmitStart: () => voice.clearAction(), onRecallStart: () => voice.cancel() })
  const boundSessionWorkspaceId = binding?.level === 'session'
    ? (workspaceForAnySession(binding.sessionId)?.workspaceId ?? (binding.workspaceId !== UNASSIGNED_WORKSPACE ? binding.workspaceId : undefined))
    : undefined
  const effectiveBinding: NoteBinding | null = binding?.level === 'session'
    ? { ...binding, workspaceId: boundSessionWorkspaceId ?? UNASSIGNED_WORKSPACE }
    : binding
  const destination = effectiveBinding?.workspaceId ?? draft.workspaceId ?? workspaceId
  const destinationPending = !destination
  const owner = destination === UNASSIGNED_WORKSPACE ? null : destination
  const scopeKey = JSON.stringify([workspaceId, sessionId, destination, effectiveBinding?.sessionId, closing])
  const disabled = draftLocked || isSubmitting || isRecalling || storageInUse || destinationPending || !!closing
  const voice = useVoiceDictation({
    runtime: voiceRuntime,
    locale: localeId,
    scopeKey,
    editorRef: addRef,
    workspaceId: owner,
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
    composing,
    disabled,
  })
  const reviewingOverlay = voice.state.phase === 'idle' && Boolean(voice.state.action?.review)
  const blockSubmit = voice.busy || voice.state.phase === 'review'
  usePanelEscape(closing ? undefined : onPanelClose, () => voice.expanded || reviewingOverlay)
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

  const workspaceTitle = destination && destination !== UNASSIGNED_WORKSPACE
    ? workspaceById(destination)?.title
    : undefined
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

  const bindableId = getBindableSessionId?.()
  const composerBindingCtx: ComposerBindingContext = {
    defaultWorkspaceId: workspaceId && workspaceId !== UNASSIGNED_WORKSPACE ? workspaceId : null,
    pending: destinationPending,
    activeSessionId: bindableId,
    sessionWorkspaceId: sessionWorkspaceId ?? null,
    hasWorkspaces: workspaceChoices().length > 0,
    isKnownWorkspace: id => Boolean(workspaceById(id)),
  }
  const bindingWorkspaceName = effectiveBinding && effectiveBinding.level !== 'none'
    ? (workspaceById(effectiveBinding.workspaceId)?.title || nameOfWorkspace(effectiveBinding.workspaceId))
    : undefined
  const linkedIssue = effectiveBinding?.level === 'session' ? sessionIssue(effectiveBinding.sessionId) : undefined
  const rawLinkedTitle = effectiveBinding?.level === 'session' ? rawSessionTitle(effectiveBinding.sessionId)?.trim() : undefined
  const bindingSessionName = effectiveBinding?.level === 'session'
    ? (effectiveBinding.sessionId === sessionId
        ? (rawLinkedTitle || say('session.current'))
        : linkedIssue
          ? [say(linkedIssue), rawLinkedTitle].filter(Boolean).join(' · ')
          : (rawLinkedTitle || say('session.linked')))
    : undefined
  const destCopy = effectiveBinding
    ? describeDestination(effectiveBinding, bindingWorkspaceName, bindingSessionName, say)
    : { text: say('scope.loading'), label: say('scope.loading') }
  const nextTarget = nextComposerBinding(effectiveBinding, composerBindingCtx)
  const nextActionKey = nextBindingActionKey(nextTarget)
  const nextActionLabel = nextActionKey ? say(nextActionKey) : undefined
  const toggleTooltip = nextActionLabel ? `${destCopy.label} · ${nextActionLabel}` : destCopy.label
  const controlsDisabled = destinationPending || storageInUse || draftLocked || isSubmitting || isRecalling
  const keepComposerFocus = (event: React.MouseEvent) => event.preventDefault()

  let companion: React.ReactNode
  if (!effectiveBinding) {
    companion = h('span', { className: 'dsh-an-composerUnassigned' }, say('scope.loading'))
  } else if (effectiveBinding.level === 'workspace') {
    companion = h(WorkspacePicker, {
      say,
      selectedId: workspaceById(effectiveBinding.workspaceId) ? effectiveBinding.workspaceId : 'keep-ws',
      workspaceName: bindingWorkspaceName || effectiveBinding.workspaceId,
      sessionWorkspaceId,
      disabled: controlsDisabled,
      buttonRef: workspacePickerBtnRef,
      onSelect: (wsId, hadFocus) => {
        if (wsId !== effectiveBinding.workspaceId) {
          selectBinding({ level: 'workspace', workspaceId: wsId, sessionId: undefined }, { keepTriggerFocus: hadFocus })
        }
        if (hadFocus && typeof window !== 'undefined') {
          window.requestAnimationFrame(() => workspacePickerBtnRef.current?.focus({ preventScroll: true }))
        }
      },
    })
  } else if (effectiveBinding.level === 'session') {
    const canJumpSession = effectiveBinding.sessionId !== sessionId && !linkedIssue
    const jumpLabel = rawLinkedTitle ? `${say('session.open')} — ${rawLinkedTitle}` : say('session.open')
    const sessionNode = canJumpSession
      ? withTooltip(jumpLabel, h('button', {
          type: 'button',
          className: 'dsh-an-composerSessionJump',
          'aria-label': jumpLabel,
          onMouseDown: keepComposerFocus,
          onClick: () => onOpenSession(effectiveBinding.sessionId),
        },
        h('bdi', { className: 'dsh-an-composerSessionName' }, bindingSessionName),
        h('span', { className: 'dsh-an-sessionGlyph', 'aria-hidden': true }, '↗')))
      : h('bdi', { className: 'dsh-an-composerSessionName' }, bindingSessionName)
    companion = h('div', { className: 'dsh-an-composerSession', title: destCopy.text },
      sessionNode,
      boundSessionWorkspaceId && h('span', { className: 'dsh-an-composerMetaSep', 'aria-hidden': true }, '·'),
      boundSessionWorkspaceId && h('bdi', { className: 'dsh-an-composerWorkspaceName' }, bindingWorkspaceName),
    )
  } else {
    companion = h('span', { className: 'dsh-an-composerUnassigned' }, say('scope.unassigned'))
  }

  const bindingControl = h('div', { className: 'dsh-an-composerBinding' },
    withTooltip(toggleTooltip, h('button', {
      type: 'button',
      className: 'dsh-an-bindingToggle',
      'data-binding': effectiveBinding?.level ?? 'none',
      'aria-label': destCopy.label,
      'aria-description': nextActionLabel,
      disabled: controlsDisabled || !nextTarget,
      onMouseDown: keepComposerFocus,
      onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
        const trigger = event.currentTarget
        const hadTriggerFocus = document.activeElement === trigger
        const currentCtx: ComposerBindingContext = {
          defaultWorkspaceId: workspaceId && workspaceId !== UNASSIGNED_WORKSPACE ? workspaceId : null,
          pending: bindingContextOf(workspaceId, getBindableSessionId?.()).pending,
          activeSessionId: getBindableSessionId?.(),
          sessionWorkspaceId: sessionWorkspaceId ?? null,
          hasWorkspaces: workspaceChoices().length > 0,
          isKnownWorkspace: id => Boolean(workspaceById(id)),
        }
        const target = nextComposerBinding(effectiveBinding, currentCtx)
        if (!target) return
        const applied = selectBinding(target, { keepTriggerFocus: hadTriggerFocus })
        if (applied && hadTriggerFocus && !nextComposerBinding(applied, currentCtx)) {
          addRef.current?.focus({ preventScroll: true })
        }
      },
    }, h(BindingGlyph, { size: 16, level: effectiveBinding?.level ?? 'none' }))),
    companion,
  )

  return h(ComposerForm, {
    say,
    draft: draft.add,
    placeholder,
    destination: destinationHint,
    destinationPending,
    bindingControl,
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
    voice,
    blockSubmit,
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
  contextWorkspace?: NoteWorkspace | null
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
  onOpenSession: (sessionId: string, note?: NoteJump) => void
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
  const inheritedWorkspace = sessionWorkspace ?? props.contextWorkspace ?? null
  const catalogReady = workspaceCatalogReady()
  // Pure list-filter override. Keeps the second segment pinned in Global/standalone panels.
  const [filterOverride, setFilterOverride] = React.useState<{ sessionId: string; targetId: string | null }>()
  const [pinnedFilter, setPinnedFilter] = React.useState<{ sessionId: string; targetId: string }>()
  const filterTargetValid = (id: string | null | undefined) =>
    id === null || id === UNASSIGNED_WORKSPACE || Boolean(id && workspaceById(id))
  const validOverride = filterOverride?.sessionId === sessionId && filterTargetValid(filterOverride.targetId)
  const validPinned = pinnedFilter?.sessionId === sessionId && Boolean(pinnedFilter.targetId) && filterTargetValid(pinnedFilter.targetId)
  React.useLayoutEffect(() => {
    if (filterOverride && !validOverride && (catalogReady || filterOverride.sessionId !== sessionId)) {
      setFilterOverride(undefined)
    }
    if (pinnedFilter && !validPinned && (catalogReady || pinnedFilter.sessionId !== sessionId)) {
      setPinnedFilter(undefined)
    }
  }, [filterOverride, validOverride, pinnedFilter, validPinned, catalogReady, sessionId])

  const workspaceId = inheritedWorkspace?.workspaceId ?? (catalogReady ? UNASSIGNED_WORKSPACE : null)
  const [dismissedSessionJump, dismissSessionJump] = React.useState<NoteJump>()
  const jump = props.noteToReveal
  const showLinkedNote = jump?.viaSession && jump !== dismissedSessionJump && jump.workspaceId !== inheritedWorkspace?.workspaceId
  const workspaceFilter = validOverride
    ? filterOverride.targetId
    : mode === 'workspace' && !showLinkedNote
      ? inheritedWorkspace?.workspaceId ?? null
      : null
  const filterRealWorkspace = workspaceFilter && workspaceFilter !== UNASSIGNED_WORKSPACE
    ? workspaceById(workspaceFilter)
    : undefined
  const defaultComposerWorkspace = filterRealWorkspace
    ?? sessionWorkspace
    ?? props.contextWorkspace
    ?? recentContextWorkspace()
    ?? workspaceForAnySession(props.getActiveSessionId())
    ?? workspaceChoices()[0]
    ?? null
  const composerWorkspaceId = defaultComposerWorkspace?.workspaceId ?? (catalogReady ? UNASSIGNED_WORKSPACE : null)
  const getBindableSessionId = () => bindableSessionId(sessionId)
  const effectiveMode: ScopeMode = workspaceFilter ? 'workspace' : 'global'
  const nameOfWorkspace = (id: string) => {
    if (id === UNASSIGNED_WORKSPACE) return say('scope.unassigned')
    if (!catalogReady) return say('scope.loading')
    const entry = workspaceById(id)
    return entry ? entry.title || id : say('scope.removed')
  }
  const report = typeof props.onToast === 'function' ? props.onToast : () => {}
  const { allItems, syncError, commit, moveNote } = useMemoStore(workspaceFilter)
  const items = React.useMemo(() => workspaceFilter
    ? allItems.filter(item => item.workspaceId === workspaceFilter).map(item => ({ ...item, id: item.noteId }))
    : allItems, [allItems, workspaceFilter])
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
  const openCountsByWorkspace = React.useMemo(() => {
    const counts = new Map<string, number>()
    if (!countsAvailable) return counts
    for (const item of allItems) {
      if (!item.done) counts.set(item.workspaceId, (counts.get(item.workspaceId) ?? 0) + 1)
    }
    return counts
  }, [allItems, countsAvailable])
  const globalOpenCount = countsAvailable ? allItems.filter(item => !item.done).length : null
  const unassignedOpenCount = countsAvailable ? (openCountsByWorkspace.get(UNASSIGNED_WORKSPACE) ?? 0) : null
  const workspaceOpenCount = (id: string) => countsAvailable ? (openCountsByWorkspace.get(id) ?? 0) : null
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

  const inserting = React.useRef(new Map<string, { operation: AbortController }>())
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
  const openItems = orderNotes(items, 'open', orders.open, inheritedWorkspace?.workspaceId, sessionId)
  const doneItems = orderNotes(items, 'done', orders.done, inheritedWorkspace?.workspaceId, sessionId)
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
  const revealItem = noteToReveal && (noteToReveal.viaSession || inheritedWorkspace?.workspaceId === noteToReveal.workspaceId)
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

  const selectFilter = (target: 'global' | string) => {
    if (jump?.viaSession) dismissSessionJump(jump)
    dismissClearConfirm()
    if (target === 'global') {
      if (inheritedWorkspace && !validPinned) {
        setFilterOverride(undefined)
        writeScopeMode('global')
        setMode('global')
        notifyTodoChange()
      } else {
        setFilterOverride({ sessionId, targetId: null })
      }
      return
    }
    if (target === sessionWorkspace?.workspaceId) {
      setPinnedFilter(undefined)
      setFilterOverride(undefined)
      writeScopeMode('workspace')
      setMode('workspace')
      notifyTodoChange()
      return
    }
    setPinnedFilter({ sessionId, targetId: target })
    setFilterOverride({ sessionId, targetId: target })
  }

  const chooseScope = (next: ScopeMode, targetId?: string) => {
    if (next === 'global') {
      if (effectiveMode === 'global') return
      selectFilter('global')
      return
    }
    const desired = targetId ?? (validPinned ? pinnedFilter.targetId : inheritedWorkspace?.workspaceId)
    if (!desired) return
    if (effectiveMode === 'workspace' && workspaceFilter === desired) return
    selectFilter(desired)
  }

  const insertItem = async (item: WorkspaceNote, trigger: HTMLButtonElement, options?: { targetWorkspaceId?: string; archivedRecall?: boolean }) => {
    const key = noteKey(item)
    const contentKey = noteContentKey(item)
    if (inserting.current.has(key) || pendingWrites.current.has(key)) return
    const currentStoreMode = storageMode()
    if (currentStoreMode === 'probing' || currentStoreMode === 'error') {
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
    inserting.current.set(key, { operation })
    setInserts(new Map(inserting.current))
    try {
      const archivedRecall = Boolean(options?.archivedRecall && item.linkedSessionId)
      if (!retryArchive) {
        let destination = sessionId
        let allowBlank = false
        let payload: Parameters<typeof appendToConversation>[1] = item
        if (options?.targetWorkspaceId) {
          if (!props.openInsertTarget) return
          const opened = await props.openInsertTarget({ workspaceId: options.targetWorkspaceId }, operation)
          if (!opened || operation.signal.aborted) return
          destination = opened
          allowBlank = true
          payload = archivedRecall
            ? {
                text: item.text,
                attachments: item.attachments,
                sessionReference: {
                  sessionId: item.linkedSessionId!,
                  label: props.sessionTitle(item.linkedSessionId!) || item.linkedSessionId!,
                },
              }
            : { text: item.text, attachments: item.attachments }
        } else if (isMainSurface && item.linkedSessionId && !props.sessionIssue(item.linkedSessionId)) {
          if (!props.openInsertTarget) return
          const opened = await props.openInsertTarget({ sessionId: item.linkedSessionId }, operation)
          if (!opened || operation.signal.aborted) return
          destination = opened
          allowBlank = false
          payload = item
        } else {
          allowBlank = !item.linkedSessionId || Boolean(props.sessionIssue(item.linkedSessionId))
          payload = item.linkedSessionId === sessionId ? item : { text: item.text, attachments: item.attachments }
        }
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
        if (restoreFocus && typeof window !== 'undefined') window.requestAnimationFrame(() => {
          if (typeof window === 'undefined' || typeof document === 'undefined' || !panelRef.current?.isConnected) return
          if (document.activeElement !== document.body && document.activeElement !== trigger) return
          panelRef.current?.querySelector<HTMLElement>('.dsh-an-doneToggle')?.focus({ preventScroll: true })
        })
      }
      const success = retryArchive
        ? 'archived'
        : archivedRecall
          ? 'insertedWithRecall'
          : item.attachments?.length
            ? 'insertedWithAttachments'
            : 'inserted'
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
    if (hadFocus && typeof window !== 'undefined') window.requestAnimationFrame(() => {
      if (typeof window === 'undefined' || typeof document === 'undefined' || !panelRef.current?.isConnected) return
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
    const currentStoreMode = storageMode()
    if (currentStoreMode === 'probing' || currentStoreMode === 'error') { report('saveFailed'); return }
    const done = item.done !== true
    const hadFocus = document.activeElement === trigger
    const rows = trigger.closest('.dsh-an-rows')
    const dataRows = () => rows?.isConnected ? [...rows.children].filter((node): node is HTMLElement => node instanceof HTMLElement && Boolean(node.dataset.rowId)) : []
    const index = rows ? dataRows().findIndex(node => node.contains(trigger)) : -1
    const moveFocusAfterLeave = () => {
      if (!hadFocus) return
      if (typeof window === 'undefined') return
      window.requestAnimationFrame(() => {
        if (typeof window === 'undefined' || typeof document === 'undefined' || !panelRef.current?.isConnected) return
        if (document.activeElement !== document.body && document.activeElement !== trigger) return
        const remaining = dataRows()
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

  const setRowBinding = async (item: WorkspaceNote, target: NoteBinding, hadFocus: boolean) => {
    const key = noteKey(item)
    const pending = pendingWrites.current
    if (inserting.current.has(key) || pending.has(key) || !countsAvailable) return false
    const current = classifyBinding(item.workspaceId, item.linkedSessionId)
    if (target.level === current.level && target.workspaceId === current.workspaceId && target.sessionId === current.sessionId) {
      return false
    }
    pending.add(key)
    try {
      const movedAcrossWorkspaces = target.workspaceId !== item.workspaceId
      const result = await setNoteBinding(item, target)
      if (!result.ok) return false
      const leftFilter = Boolean(workspaceFilter && target.workspaceId !== workspaceFilter)
      if (leftFilter) {
        if (target.level === 'none') report('unlinkedGlobal')
        else report('savedElsewhere', { workspace: nameOfWorkspace(target.workspaceId) })
      }
      if (hadFocus && (movedAcrossWorkspaces || leftFilter)) {
        const nextRowId = workspaceFilter
          ? (result.noteId ?? item.noteId)
          : JSON.stringify([target.workspaceId, result.noteId ?? item.noteId])
        if (typeof window !== 'undefined') window.requestAnimationFrame(() => {
          if (typeof window === 'undefined' || typeof document === 'undefined' || !panelRef.current?.isConnected) return
          const active = document.activeElement
          if (active && active !== document.body && panelRef.current?.contains(active)) return
          if (leftFilter) {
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

  const row = (item: WorkspaceNote, grouped = false) => {
    const owner: string = item.workspaceId
    const linkedSessionId = item.linkedSessionId
    const issue = linkedSessionId && props.sessionIssue(linkedSessionId)
    const currentSession = !issue && linkedSessionId === sessionId
    const viewArchive = linkedSessionId && issue === 'session.archived' && props.archiveLink(linkedSessionId)
    const linkedTitle = linkedSessionId ? props.sessionTitle(linkedSessionId) : undefined
    const sessionLink = linkedSessionId ? {
      current: currentSession,
      archive: viewArchive && props.useSessionAccess ? {
        id: linkedSessionId as SessionIdOf, open: viewArchive, useSessionAccess: props.useSessionAccess,
      } : undefined,
      unavailable: issue ? say(issue) : undefined,
      title: linkedTitle,
      onOpen: currentSession || issue ? undefined : (event: React.MouseEvent<HTMLButtonElement>) => props.onOpenSession(linkedSessionId, {
        workspaceId: owner, noteId: item.noteId, viaSession: true,
        keyboardTrigger: event.detail === 0 && event.currentTarget === document.activeElement ? event.currentTarget : undefined,
      }),
    } : undefined

    const key = noteKey(item)
    const contentKey = noteContentKey(item)
    const archived = item.done === true
    const retryArchive = hasArchiveRetry(contentKey)
    const insertPending = inserts.has(key)

    let primaryAction: PrimaryAction | undefined
    if (!archived) {
      if (retryArchive) {
        primaryAction = {
          kind: 'retryArchive',
          label: say('item.retryArchive'),
          pending: insertPending,
          onRun: trigger => { void insertItem(item, trigger) },
        }
      } else if (linkedSessionId && issue === 'session.archived') {
        const recallWs = (owner !== UNASSIGNED_WORKSPACE && workspaceById(owner) ? owner : undefined)
          ?? workspaceForAnySession(linkedSessionId)?.workspaceId
          ?? sessionWorkspace?.workspaceId
          ?? (workspaceChoices().length === 1 ? workspaceChoices()[0].workspaceId : undefined)
        const recallLabel = say('item.recallArchived')
        if (!props.openInsertTarget || (!recallWs && workspaceChoices().length === 0)) {
          primaryAction = { kind: 'disabled', label: recallLabel, reason: say('toast.workspaceUnavailable') }
        } else if (recallWs) {
          primaryAction = {
            kind: 'recallArchived',
            label: recallLabel,
            pending: insertPending,
            onRun: trigger => { void insertItem(item, trigger, { targetWorkspaceId: recallWs, archivedRecall: true }) },
          }
        } else {
          primaryAction = {
            kind: 'pickWorkspace',
            label: recallLabel,
            pending: insertPending,
            onPick: (wsId, trigger) => { void insertItem(item, trigger, { targetWorkspaceId: wsId, archivedRecall: true }) },
          }
        }
      } else if (linkedSessionId && (issue === 'session.loading' || issue === 'toast.sessionUnavailable')) {
        primaryAction = { kind: 'disabled', label: say('item.insert'), reason: say(issue) }
      } else if (linkedSessionId && !issue && linkedSessionId !== sessionId) {
        if (!isMainSurface) {
          const jumpLabel = linkedTitle ? `${say('session.open')} — ${linkedTitle}` : say('session.open')
          primaryAction = {
            kind: 'jump',
            label: jumpLabel,
            onRun: trigger => props.onOpenSession(linkedSessionId, {
              workspaceId: owner,
              noteId: item.noteId,
              viaSession: true,
              keyboardTrigger: trigger === document.activeElement ? trigger : undefined,
            }),
          }
        } else {
          primaryAction = {
            kind: 'insert',
            label: say('item.writeSession'),
            pending: insertPending,
            onRun: trigger => { void insertItem(item, trigger) },
          }
        }
      } else if (!isMainSurface && sessionId) {
        primaryAction = {
          kind: 'insert',
          label: say('item.insert'),
          pending: insertPending,
          onRun: trigger => { void insertItem(item, trigger) },
        }
      } else {
        const targetWs = (owner !== UNASSIGNED_WORKSPACE && workspaceById(owner) ? owner : undefined)
          ?? (workspaceChoices().length === 1 ? workspaceChoices()[0].workspaceId : undefined)
        if (!props.openInsertTarget || (!targetWs && workspaceChoices().length === 0)) {
          primaryAction = { kind: 'disabled', label: say('item.insert'), reason: say('toast.workspaceUnavailable') }
        } else if (targetWs) {
          primaryAction = {
            kind: 'insert',
            label: say('item.writeWorkspace', { workspace: nameOfWorkspace(targetWs) }),
            pending: insertPending,
            onRun: trigger => { void insertItem(item, trigger, { targetWorkspaceId: targetWs }) },
          }
        } else {
          primaryAction = {
            kind: 'pickWorkspace',
            label: say('item.insertPickWorkspace'),
            pending: insertPending,
            onPick: (wsId, trigger) => { void insertItem(item, trigger, { targetWorkspaceId: wsId }) },
          }
        }
      }
    }

    const rowBinding = classifyBinding(owner, linkedSessionId)
    const rowWorkspaceName = rowBinding.level !== 'none' ? nameOfWorkspace(owner) : undefined
    const rowSessionName = rowBinding.level === 'session'
      ? (currentSession ? say('session.current') : issue ? [say(issue), linkedTitle].filter(Boolean).join(' · ') : linkedTitle)
      : undefined
    const rowDesc = describeDestination(rowBinding, rowWorkspaceName, rowSessionName, say)
    const bindingControl = countsAvailable ? h(RowBindingMenu, {
      say,
      current: rowBinding,
      label: rowDesc.label,
      tooltip: `${rowDesc.label} · ${say('binding.change')}`,
      disabled: insertPending || archiving.has(key),
      sessionWorkspaceId: sessionWorkspace?.workspaceId,
      contextWorkspaceId: composerWorkspaceId,
      activeSessionId: getBindableSessionId(),
      currentSessionTitle: rowSessionName,
      onSelect: (target, hadFocus) => { void setRowBinding(item, target, hadFocus) },
    }) : undefined

    const showWorkspace = effectiveMode === 'global' && !grouped
    const isCurrentWorkspace = sessionWorkspace?.workspaceId === owner
    const canFilterWorkspace = showWorkspace && !isCurrentWorkspace && workspaceChoices().length > 0
      && (owner === UNASSIGNED_WORKSPACE || workspaceById(owner) !== undefined)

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
      primaryAction,
      sessionLink,
      bindingControl,
      workspaceName: showWorkspace ? nameOfWorkspace(owner) : undefined,
      removedWorkspaceId: catalogReady && owner !== UNASSIGNED_WORKSPACE && !workspaceById(owner) ? owner : undefined,
      isCurrentWorkspace,
      onFilterWorkspace: canFilterWorkspace ? () => selectFilter(owner) : undefined,
      rowRef: item === revealItem ? revealRowRef : undefined,
      highlighted: item === revealItem && revealedNote?.note === noteToReveal && revealedNote.highlighted,
      say,
      renderFactorySlot: props.renderFactorySlot,
      localeId,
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
      scopeMode: effectiveMode,
      activeFilterId: workspaceFilter,
      pinnedFilterId: validPinned ? pinnedFilter.targetId : null,
      globalOpenCount,
      unassignedOpenCount,
      workspaceOpenCount,
      sessionWorkspaceId: sessionWorkspace?.workspaceId,
      workspacePending: !inheritedWorkspace && !catalogReady,
      countStatus,
      onClose: isMainSurface ? undefined : props.onClose,
      onScopeChange: chooseScope,
      onFilterSelect: selectFilter,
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
      sessionWorkspaceId: sessionWorkspace?.workspaceId,
      localeId,
      voiceRuntime: props.voiceRuntime,
      onPanelClose: props.onClose,
      nameOfWorkspace,
      say,
      workspaceId: composerWorkspaceId,
      rawSessionTitle: props.sessionTitle,
      sessionIssue: id => props.sessionIssue(id),
      onOpenSession: id => { props.onOpenSession(id) },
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
      groupGlobal: effectiveMode === 'global',
      nameOfWorkspace,
      sessionWorkspaceId: sessionWorkspace?.workspaceId,
      onFilterWorkspace: selectFilter,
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
