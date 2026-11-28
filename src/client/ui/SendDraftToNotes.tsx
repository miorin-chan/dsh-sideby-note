import React from 'react'
import type { PropsRuntime, SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConversationSnapshot, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import { requestHostRefresh, storageMode } from '../storage/state'
import { MAX_TEXT } from '../constants'
import type { ComposerInputForSession, ComposerInputSource } from '../domain/forward'
import { uid } from '../domain/id'
import type { MessageKey } from '../i18n/zh'
import { bindableSessionId, UNASSIGNED_WORKSPACE, workspaceCatalogReady, workspaceForSession } from '../scope'
import { updateWorkspaceNotes } from '../storage/workspace'
import { NOTE_ICON_MARKUP } from './headerEntry'
import { Tooltip, withTooltip } from './primitives'

export type ComposerNoteSlotProps = Pick<PropsRuntime<'conversation.input.right'>, 'useInput' | 'inputActions'> & {
  sessionId: SessionIdOf
  useSession?: (select: (session: SessionSnapshot) => boolean) => boolean
  useConversation?: (select: (conversation: ConversationSnapshot) => boolean) => boolean
}

interface ChatAvailability {
  navigation: { items(): readonly { turn: number; prompt: string; response: string }[] }
  timeline: { turns: ReadonlyMap<number, { end?: { data: { reason: { kind: string } } } }> }
}

function hasExchange(conversation: ConversationSnapshot) {
  // The Chat target publishes bounded previews and exact turn outcomes.
  const chat = conversation.views.get('chat' as never) as ChatAvailability | undefined
  return !!chat?.navigation.items().some(({ turn, prompt, response }) =>
    prompt && response && chat.timeline.turns.get(turn)?.end?.data.reason.kind === 'completed')
}

function summaryInputEmpty(input: Pick<InputState, 'phase' | 'draft' | 'attachmentIds' | 'occurrences' | 'queue'>) {
  return input.phase === 'plain' && input.draft === '' && !input.attachmentIds.length
    && !input.occurrences.length && !input.queue?.length
}

const useUnavailable = () => false
const summaryRequests = new Map<string, 'running' | 'retry'>()
const summaryListeners = new Set<() => void>()
function subscribeSummary(listener: () => void) {
  summaryListeners.add(listener)
  return () => { summaryListeners.delete(listener) }
}
function updateSummary(sessionId: string, state?: 'running' | 'retry') {
  if (state) summaryRequests.set(sessionId, state)
  else summaryRequests.delete(sessionId)
  summaryListeners.forEach(listener => listener())
}

interface SendDraftProps extends ComposerNoteSlotProps {
  getComposerInput: ComposerInputForSession
  say: (key: MessageKey, vars?: Record<string, number>) => string
  showToast: (text: string, tone: 'success' | null) => void
}

const attempts = new WeakMap<ComposerInputSource['state'], {
  workspaceId: string
  revision: number
  id: string
  writtenAt: number
  pending: boolean
}>()

export function SendDraftToNotes({ sessionId, useInput, inputActions, useSession = useUnavailable,
  useConversation = useUnavailable, getComposerInput, say, showToast }: SendDraftProps) {
  const unavailable = useInput(state => state.phase !== 'plain' || (!state.draft.trim() && !state.attachmentIds.length))
  const empty = useInput(summaryInputEmpty)
  const idle = useSession(session => session.openState === 'open' && !session.blank && !session.removed
    && !session.subagent && !session.running && !session.loadingOlder && !session.awaitingFirstTurn && !session.pendingSubmissions.length)
  const completed = useConversation(hasExchange)
  const summary = idle && completed && empty
  const [savingSession, setSavingSession] = React.useState<string>()
  const summaryState = React.useSyncExternalStore(subscribeSummary, () => summaryRequests.get(sessionId))
  const saving = savingSession === sessionId || summaryState === 'running'
  const label = say(summary ? summaryState === 'retry' ? 'composer.retrySummary' : 'composer.summarize' : 'composer.sendToNotes')

  const summarize = async (button: HTMLButtonElement) => {
    const input = getComposerInput(sessionId)?.state.getSnapshot()
    const composing = [...button.ownerDocument.querySelectorAll('[data-composer-composing]')]
      .some(editor => editor.closest('[data-conversation-session]')?.getAttribute('data-conversation-session') === sessionId)
    if (!input || !summaryInputEmpty(input) || composing || summaryRequests.get(sessionId) === 'running') return
    if (storageMode() !== 'host') {
      showToast(say('composer.summaryUnavailable'), null)
      return
    }
    const wasRetry = summaryRequests.get(sessionId) === 'retry'
    updateSummary(sessionId, 'running')
    let retry = wasRetry
    try {
      const response = await fetch('/api/dsh-sideby-note/summary', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId, retryOnly: wasRetry }),
      })
      const outcome: unknown = response.ok ? (await response.json())?.outcome : 'unavailable'
      retry = outcome === 'retry-save' || (wasRetry && (outcome === 'busy' || !response.ok))
      if (outcome === 'saved') {
        requestHostRefresh()
        showToast(say('composer.saved'), 'success')
      } else {
        showToast(say(outcome === 'retry-save' ? 'composer.summaryRetrySave'
          : outcome === 'not-saved' ? 'composer.summaryNotSaved' : 'composer.summaryUnavailable'), null)
      }
    } catch {
      showToast(say('composer.summaryUnavailable'), null)
    } finally {
      updateSummary(sessionId, retry ? 'retry' : undefined)
    }
  }

  const send = async (button: HTMLButtonElement, keyboard: boolean) => {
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
    setSavingSession(sessionId)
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
      setSavingSession(current => current === sessionId ? undefined : current)
    }
  }

  const button = (
    <button type="button" className="dsh-an-sendDraft" aria-label={label} title={Tooltip ? undefined : label}
      disabled={unavailable && !summary} aria-busy={saving} aria-disabled={saving || undefined} data-loading={saving || undefined}
      onClick={event => {
        if (saving || summaryRequests.get(sessionId) === 'running') return
        if (summary) void summarize(event.currentTarget)
        else void send(event.currentTarget, event.detail === 0)
      }}>
      {summary ? <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
        strokeWidth="1.25" strokeLinecap="round"><path d="M3 4h10M3 8h7m-7 4h4" /></svg>
        : <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: NOTE_ICON_MARKUP }} />}
      <span className="dsh-an-sendDraftLabel">{label}</span>
    </button>
  )
  return withTooltip(label, button)
}
