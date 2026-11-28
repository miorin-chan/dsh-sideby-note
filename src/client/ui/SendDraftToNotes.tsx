import React from 'react'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ConversationSnapshot } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsRuntime, SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots'
import { MAX_TEXT } from '../constants'
import type { ComposerInputForSession, ComposerInputSource } from '../domain/forward'
import { uid } from '../domain/id'
import {
  chatRoundSignature,
  clampSummaryText,
  conversationRoundSignature,
  hasOpenTurn,
  hasQueuedInbox,
  isComposerCompletelyEmpty,
  isOrdinaryIdleSession,
} from '../domain/summarize'
import type { MessageKey } from '../i18n/zh'
import { bindableSessionId, UNASSIGNED_WORKSPACE, workspaceCatalogReady, workspaceForSession } from '../scope'
import { requestSessionSummary, SummarizeRequestError } from '../storage/summarize-client'
import { updateWorkspaceNotes } from '../storage/workspace'
import { NOTE_ICON_MARKUP } from './headerEntry'
import { Tooltip, withTooltip } from './primitives'

type SessionSelectorHook = <Selected = SessionSnapshot>(selector?: (value: SessionSnapshot) => Selected) => Selected
type ChatSelectorHook = <Selected = unknown>(selector?: (value: unknown) => Selected) => Selected
type ConversationSelectorHook = <Selected = ConversationSnapshot>(selector?: (value: ConversationSnapshot) => Selected) => Selected
type ProjectionSelectorHook = <Selected = unknown>(key: string, selector?: (value: unknown) => Selected) => Selected

export type ComposerNoteSlotProps = Pick<PropsRuntime<'conversation.input.right'>, 'useInput' | 'inputActions'> & {
  sessionId: SessionIdOf
  useSession?: SessionSelectorHook
  useChat?: ChatSelectorHook
  useConversation?: ConversationSelectorHook
  useProjection?: ProjectionSelectorHook
}

interface SendDraftProps extends ComposerNoteSlotProps {
  getComposerInput: ComposerInputForSession
  getLocaleId?: () => string
  say: (key: MessageKey, vars?: Record<string, number>) => string
  showToast: (text: string, tone: 'success' | null) => void
}

interface PendingSummaryNote {
  workspaceId: string
  linkedSessionId: string
  id: string
  text: string
  writtenAt: number
  signature: string
}

interface SummarizeSessionState {
  pending: boolean
  retry?: PendingSummaryNote
}

const attempts = new WeakMap<ComposerInputSource['state'], {
  workspaceId: string
  revision: number
  id: string
  writtenAt: number
  pending: boolean
}>()

const summarizeStates = new Map<string, SummarizeSessionState>()
const summarizeListeners = new Set<() => void>()
let summarizeRevision = 0

function notifySummarizeState() {
  summarizeRevision += 1
  for (const listener of summarizeListeners) listener()
}

function subscribeSummarizeState(listener: () => void) {
  summarizeListeners.add(listener)
  return () => { summarizeListeners.delete(listener) }
}

function readSummarizeRevision() {
  return summarizeRevision
}

const useNoSession: SessionSelectorHook = () => undefined as never
const useNoChat: ChatSelectorHook = () => undefined as never
const useNoConversation: ConversationSelectorHook = () => undefined as never
const useNoProjection: ProjectionSelectorHook = () => undefined as never

function isSessionComposerTarget(target: EventTarget | null, sessionId: string): boolean {
  if (!(target instanceof HTMLElement)) return false
  const composer = target.closest('[data-composer-input]')
  if (!composer) return false
  const root = composer.closest('[data-conversation-session]')
  if (root && root.getAttribute('data-conversation-session') !== sessionId) return false
  return true
}

function summarizeErrorKey(error: unknown): MessageKey {
  if (error instanceof SummarizeRequestError) {
    if (error.code === 'SUMMARIZE_SESSION_BUSY' || error.code === 'SUMMARIZE_IN_PROGRESS') {
      return 'composer.summarizeBusy'
    }
    if (
      error.code === 'SUMMARIZE_UNAVAILABLE'
      || error.code === 'SUMMARIZE_NO_MODEL'
      || error.code === 'SUMMARIZE_MODEL_UNAVAILABLE'
    ) {
      return 'composer.summarizeUnavailable'
    }
  }
  return 'composer.summarizeFailed'
}

export function SendDraftToNotes({
  sessionId,
  useInput,
  inputActions,
  useSession,
  useChat,
  useConversation,
  useProjection,
  getComposerInput,
  getLocaleId,
  say,
  showToast,
}: SendDraftProps) {
  const draftUnavailable = useInput(state => state.phase !== 'plain' || (!state.draft.trim() && !state.attachmentIds.length))
  const inputCompletelyEmpty = useInput(isComposerCompletelyEmpty)

  const readSession = typeof useSession === 'function' ? useSession : useNoSession
  const readChat = typeof useChat === 'function' ? useChat : useNoChat
  const readConversation = typeof useConversation === 'function' ? useConversation : useNoConversation
  const readProjection = typeof useProjection === 'function' ? useProjection : useNoProjection

  const sessionIdleOrdinary = readSession(isOrdinaryIdleSession)
  const chatSignature = readChat(chatRoundSignature)
  const convSignature = readConversation(conversationRoundSignature)
  const inbox = readProjection('inbox')
  const turnBoundary = readProjection('turnBoundary')

  const inboxBusy = hasQueuedInbox(inbox)
  const turnOpen = hasOpenTurn(turnBoundary)
  const roundSignature = (typeof chatSignature === 'string' && chatSignature)
    || (typeof convSignature === 'string' && convSignature)
    || ''

  const [composing, setComposing] = React.useState(false)
  const composingRef = React.useRef(false)
  React.useEffect(() => {
    composingRef.current = false
    setComposing(false)
    if (typeof document === 'undefined') return undefined
    const onStart = (event: Event) => {
      if (!isSessionComposerTarget(event.target, sessionId)) return
      composingRef.current = true
      setComposing(true)
    }
    const onEnd = () => {
      if (!composingRef.current) return
      composingRef.current = false
      setComposing(false)
    }
    const onFocusOut = (event: Event) => {
      if (!composingRef.current || !isSessionComposerTarget(event.target, sessionId)) return
      composingRef.current = false
      setComposing(false)
    }
    document.addEventListener('compositionstart', onStart, true)
    document.addEventListener('compositionend', onEnd, true)
    document.addEventListener('focusout', onFocusOut, true)
    return () => {
      document.removeEventListener('compositionstart', onStart, true)
      document.removeEventListener('compositionend', onEnd, true)
      document.removeEventListener('focusout', onFocusOut, true)
    }
  }, [sessionId])

  const [savingDraftSession, setSavingDraftSession] = React.useState<string>()
  React.useSyncExternalStore(subscribeSummarizeState, readSummarizeRevision, readSummarizeRevision)
  const summarizePending = summarizeStates.get(sessionId)?.pending === true

  const summarizeEligible = Boolean(
    sessionId
    && !composing
    && inputCompletelyEmpty
    && sessionIdleOrdinary
    && !inboxBusy
    && !turnOpen
    && roundSignature.length > 0,
  )
  const mode: 'summarize' | 'draft' = summarizeEligible || (summarizePending && inputCompletelyEmpty && !composing)
    ? 'summarize'
    : 'draft'

  const saving = mode === 'summarize' ? summarizePending : savingDraftSession === sessionId
  const unavailable = mode === 'summarize' ? false : draftUnavailable
  const label = say(mode === 'summarize' ? 'composer.summarizeToNotes' : 'composer.sendToNotes')

  const persistSummaryNote = async (targetSessionId: string, entry: PendingSummaryNote) => {
    const saved = await updateWorkspaceNotes(entry.workspaceId, items => {
      if (items.some(item => item.id === entry.id)) return items
      const note = {
        id: entry.id,
        text: entry.text,
        done: false,
        createdAt: entry.writtenAt,
        updatedAt: entry.writtenAt,
        linkedSessionId: entry.linkedSessionId,
      }
      return [note, ...items]
    }).catch(() => false)

    const current = summarizeStates.get(targetSessionId)
    if (!saved) {
      if (current) current.retry = entry
      else summarizeStates.set(targetSessionId, { pending: false, retry: entry })
      showToast(say('toast.saveFailed'), null)
      return
    }
    if (current) delete current.retry
    showToast(say('composer.summarized'), 'success')
  }

  const summarize = async () => {
    if (!summarizeEligible || composingRef.current) return
    const input = getComposerInput(sessionId)
    if (input && !isComposerCompletelyEmpty(input.state.getSnapshot())) return

    const existing = summarizeStates.get(sessionId)
    if (existing?.pending) return

    const targetSessionId = sessionId
    const signature = roundSignature
    const retry = existing?.retry && existing.retry.signature === signature ? existing.retry : undefined
    if (existing?.retry && !retry) delete existing.retry

    if (retry) {
      const state = existing ?? { pending: false, retry }
      state.pending = true
      summarizeStates.set(targetSessionId, state)
      notifySummarizeState()
      try {
        await persistSummaryNote(targetSessionId, retry)
      } finally {
        state.pending = false
        if (!state.retry) summarizeStates.delete(targetSessionId)
        notifySummarizeState()
      }
      return
    }

    if (!workspaceCatalogReady()) {
      showToast(say('scope.loading'), null)
      return
    }
    // Freeze workspace and session binding at click time so switching sessions
    // while the model streams never cross-writes or touches any composer draft.
    const frozenWorkspaceId = workspaceForSession(targetSessionId)?.workspaceId ?? UNASSIGNED_WORKSPACE
    const frozenLinkedSessionId = bindableSessionId(targetSessionId) ?? targetSessionId

    const state: SummarizeSessionState = existing ?? { pending: false }
    state.pending = true
    summarizeStates.set(targetSessionId, state)
    notifySummarizeState()
    try {
      const rawSummary = await requestSessionSummary(targetSessionId, { locale: getLocaleId?.() })
      const text = clampSummaryText(rawSummary, MAX_TEXT)
      if (!text) {
        showToast(say('composer.summarizeFailed'), null)
        return
      }
      const noteEntry: PendingSummaryNote = {
        workspaceId: frozenWorkspaceId,
        linkedSessionId: frozenLinkedSessionId,
        id: uid(),
        text,
        writtenAt: Date.now(),
        signature,
      }
      await persistSummaryNote(targetSessionId, noteEntry)
    } catch (error) {
      showToast(say(summarizeErrorKey(error)), null)
    } finally {
      state.pending = false
      if (!state.retry) summarizeStates.delete(targetSessionId)
      notifySummarizeState()
    }
  }

  const sendDraft = async (button: HTMLButtonElement, keyboard: boolean) => {
    const input = getComposerInput(sessionId)
    if (!input) {
      showToast(say('toast.saveFailed'), null)
      return
    }
    const before = input.state.getSnapshot()
    const previous = attempts.get(input.state)
    if (previous?.pending || before.phase !== 'plain') return
    if (before.attachmentIds.length) {
      showToast(say('composer.attachments'), null)
      return
    }
    const text = before.draft.trim()
    if (!text) return
    if (text.length > MAX_TEXT) {
      showToast(say('composer.tooLong', { n: MAX_TEXT }), null)
      return
    }
    if (!workspaceCatalogReady()) {
      showToast(say('scope.loading'), null)
      return
    }
    const workspaceId = workspaceForSession(sessionId)?.workspaceId ?? UNASSIGNED_WORKSPACE
    const linkedSessionId = bindableSessionId(sessionId)
    // A timed-out host write may have already created this note. Retrying the
    // same draft revision reuses its id even if the toolbar is remounted.
    const attempt = previous?.revision === before.draftRev && previous.workspaceId === workspaceId
      ? previous
      : { workspaceId, revision: before.draftRev, id: uid(), writtenAt: Date.now(), pending: false }
    attempts.set(input.state, attempt)
    attempt.pending = true
    setSavingDraftSession(sessionId)
    try {
      const saved = await updateWorkspaceNotes(workspaceId, items => {
        if (items.some(item => item.id === attempt.id)) return items
        const note = {
          id: attempt.id, text, done: false, createdAt: attempt.writtenAt, updatedAt: attempt.writtenAt,
          ...(linkedSessionId ? { linkedSessionId } : {}),
        }
        return [note, ...items]
      }).catch(() => false)
      if (!saved) {
        showToast(say('toast.saveFailed'), null)
        return
      }
      let cleared = false
      // The note stores trimmed text. DSH's quote nodes appear as Markdown
      // blockquotes in the public clipboard projection, even when inline.
      const plainText = !before.occurrences.length && before.draft === text && !/>[ \n]/u.test(text)
      const current = input.state.getSnapshot()
      const focused = button.ownerDocument.activeElement
      if (plainText && !(focused instanceof HTMLElement && focused.isContentEditable)
        && getComposerInput(sessionId)?.state === input.state && current.phase === 'plain'
        && current.draftRev === before.draftRev && current.draft === before.draft && !current.attachmentIds.length) {
        inputActions.setDraft('')
        cleared = input.state.getSnapshot().draft === ''
        if (cleared) {
          attempts.delete(input.state)
          inputActions.persistDraft()
          if (keyboard && focused === button) input.focus?.()
        }
      }
      showToast(say(cleared ? 'composer.saved' : 'composer.savedDraftKept'), 'success')
    } finally {
      attempt.pending = false
      setSavingDraftSession(current => current === sessionId ? undefined : current)
    }
  }

  const button = (
    <button type="button" className="dsh-an-sendDraft" aria-label={label} title={Tooltip ? undefined : label}
      disabled={unavailable} aria-busy={saving} aria-disabled={saving || undefined} data-loading={saving || undefined}
      data-composer-mode={mode}
      onClick={event => {
        if (mode === 'summarize') {
          void summarize()
          return
        }
        void sendDraft(event.currentTarget, event.detail === 0)
      }}>
      <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: NOTE_ICON_MARKUP }} />
      <span className="dsh-an-sendDraftLabel">{label}</span>
    </button>
  )
  return withTooltip(label, button)
}
