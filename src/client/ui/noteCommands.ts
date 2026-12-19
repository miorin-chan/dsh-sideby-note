import type { CommandUiContract } from '@deepseek-ai/dsh-client-ui-commands/client'
import type { ConversationSnapshot, InputState, SessionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerServiceContract, PickOutcome } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { MAX_TEXT } from '../constants'
import { uid } from '../domain/id'
import type { MessageKey } from '../i18n/zh'
import { bindableSessionId, UNASSIGNED_WORKSPACE, workspaceCatalogReady, workspaceForSession } from '../scope'
import { requestHostRefresh, storageMode } from '../storage/state'
import { updateWorkspaceNotes } from '../storage/workspace'
import { icon } from './primitives'

interface ChatAvailability {
  navigation: { items(): readonly { turn: number; prompt: string; response: string }[] }
  timeline: { turns: ReadonlyMap<number, { end?: { data: { reason: { kind: string } } } }> }
}

export function hasExchange(conversation: ConversationSnapshot) {
  const chat = conversation.views.get('chat' as never) as ChatAvailability | undefined
  return !!chat?.navigation.items().some(({ turn, prompt, response }) =>
    prompt && response && chat.timeline.turns.get(turn)?.end?.data.reason.kind === 'completed')
}

interface NoteCommands {
  getComposerInput(sessionId: string): SessionInput | undefined
  canSummarize(sessionId: string): boolean
  say(key: MessageKey, vars?: Record<string, number>): string
  showToast(text: string, tone: 'success' | null): void
}

interface SaveAttempt {
  workspaceId: string
  text: string
  id: string
  writtenAt: number
  pending: boolean
}

// DSH checks availability with the trigger still in the draft. After a pick
// it consumes only the slash token, leaving the user's separator in place.
function notePrefix(draft: string) {
  const slash = draft.lastIndexOf('/')
  if (slash < 0 || (slash > 0 && draft[slash - 1] !== ' ') || /\s/u.test(draft.slice(slash))) return undefined
  return draft.slice(0, slash)
}

export function registerNoteCommands(commands: CommandUiContract, {
  getComposerInput, canSummarize, say, showToast,
}: NoteCommands) {
  const lifetime = new AbortController()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const attempts = new WeakMap<SessionInput['state'], SaveAttempt>()
  const summaries = new Map<string, 'running' | 'retry'>()
  const live = () => !lifetime.signal.aborted

  async function save(sessionId: string, input: SessionInput, before: InputState) {
    if (!live()) return
    if (before.attachmentIds.length) return showToast(say('composer.attachments'), null)
    const text = before.draft.trim()
    if (!text || !before.draft.endsWith(' ')) return showToast(say('composer.noteHint'), null)
    if (text.length > MAX_TEXT) return showToast(say('composer.tooLong', { n: MAX_TEXT }), null)
    if (!workspaceCatalogReady()) return showToast(say('scope.loading'), null)
    const previous = attempts.get(input.state)
    if (previous?.pending) return
    const workspaceId = workspaceForSession(sessionId)?.workspaceId ?? UNASSIGNED_WORKSPACE
    const linkedSessionId = bindableSessionId(sessionId)
    // Retyping /note advances draftRev. Reuse the id for the same failed
    // payload in case the host committed it before the response timed out.
    const attempt = previous?.text === text && previous.workspaceId === workspaceId
      ? previous : { workspaceId, text, id: uid(), writtenAt: Date.now(), pending: false }
    attempts.set(input.state, attempt)
    attempt.pending = true
    try {
      const saved = await updateWorkspaceNotes(workspaceId, items => {
        if (items.some(item => item.id === attempt.id)) return items
        return [{
          id: attempt.id, text, done: false, createdAt: attempt.writtenAt, updatedAt: attempt.writtenAt,
          ...(linkedSessionId ? { linkedSessionId } : {}),
        }, ...items]
      }).catch(() => false)
      if (!live()) return
      if (!saved) return showToast(say('composer.saveFailed'), null)
      attempts.delete(input.state)
      // Only discard a plain draft plus the one command separator. Quotes
      // have a Markdown projection and cannot be reconstructed from text.
      const current = input.state.getSnapshot()
      const plain = !before.occurrences.length && before.draft === `${text} ` && !/>[ \n]/u.test(text)
      let cleared = false
      if (plain && getComposerInput(sessionId)?.state === input.state && current.phase === 'plain'
        && current.draftRev === before.draftRev && current.draft === before.draft && !current.attachmentIds.length
        && !document.querySelector('[data-composer-composing]')) {
        input.setDraft('')
        cleared = input.state.getSnapshot().draft === ''
      }
      showToast(say(cleared ? 'composer.saved' : 'composer.savedDraftKept'), 'success')
    } finally {
      attempt.pending = false
    }
  }

  function summaryReady(sessionId: string, input: InputState) {
    return !input.attachmentIds.length && !input.occurrences.length && !input.queue?.length
      && canSummarize(sessionId) && summaries.get(sessionId) !== 'running'
  }

  async function summarize(sessionId: string) {
    if (!live()) return
    if (storageMode() !== 'host') return showToast(say('composer.summaryUnavailable'), null)
    const wasRetry = summaries.get(sessionId) === 'retry'
    summaries.set(sessionId, 'running')
    let retry = wasRetry
    try {
      const response = await fetch('/api/dsh-sideby-note/summary', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId, retryOnly: wasRetry }),
        signal: lifetime.signal,
      })
      if (!live()) return
      const outcome: unknown = response.ok ? (await response.json())?.outcome : 'unavailable'
      if (!live()) return
      retry = outcome === 'retry-save' || (wasRetry && (outcome === 'busy' || !response.ok))
      if (outcome === 'saved') {
        requestHostRefresh()
        showToast(say('composer.saved'), 'success')
      } else {
        showToast(say(outcome === 'retry-save' ? 'composer.summaryRetrySave'
          : outcome === 'not-saved' ? 'composer.summaryNotSaved' : 'composer.summaryUnavailable'), null)
      }
    } catch {
      if (!live()) return
      showToast(say('composer.summaryUnavailable'), null)
    } finally {
      if (!live()) summaries.delete(sessionId)
      else if (retry) summaries.set(sessionId, 'retry')
      else summaries.delete(sessionId)
    }
  }

  // Keyboard picks can run inside an editor transaction. Wait for its commit
  // when the old token is still visible. Never act on a subsequent edit.
  function run(sessionId: string, kind: 'note' | 'note-summary') {
    if (!live()) return
    const input = getComposerInput(sessionId)
    if (!input) return
    const initial = input.state.getSnapshot()
    const expected = kind === 'note' ? notePrefix(initial.draft) ?? initial.draft : ''
    const execute = () => {
      if (!live()) return
      const current = input.state.getSnapshot()
      if (getComposerInput(sessionId)?.state !== input.state || current.phase !== 'plain'
        || current.draft !== expected || document.querySelector('[data-composer-composing]')) return
      if (kind === 'note') void save(sessionId, input, current)
      else if (summaryReady(sessionId, current)) void summarize(sessionId)
      else showToast(say('composer.summaryUnavailable'), null)
    }
    if (initial.draft === expected && initial.phase === 'plain') execute()
    else {
      const timer = setTimeout(() => {
        timers.delete(timer)
        execute()
      }, 0)
      timers.add(timer)
    }
  }

  const noteIcon = icon('IconListPenOutlineRegular') ?? undefined
  const summaryIcon = icon('IconSparkleRegular') ?? undefined

  commands.register({
    name: 'note', label: () => say('composer.sendToNotes'), icon: noteIcon,
    description: () => say('composer.noteDescription'),
    available: ({ sessionId }) => {
      const input = getComposerInput(sessionId)?.state.getSnapshot()
      return !!input && (input.phase === 'adjudicating' && input.draft.trim() === '/note'
        || input.phase === 'plain' && (input.draft === '' || notePrefix(input.draft) !== undefined))
    },
    ui: { kind: 'action', run: ({ sessionId }) => run(sessionId, 'note') },
  })
  commands.register({
    name: 'note-summary', label: () => say('composer.summarize'), icon: summaryIcon,
    description: () => say('composer.summaryHint'),
    available: ({ sessionId }) => {
      const input = getComposerInput(sessionId)?.state.getSnapshot()
      if (!input) return false
      // An unclaimed bare command falls through to chat on Enter. Always
      // handle an exact invocation, even if we can only report a refusal.
      if (input.draft.trim() === '/note-summary') return true
      return input.phase === 'plain' && (input.draft === '' || /^\/\S*$/u.test(input.draft))
        && summaryReady(sessionId, input)
    },
    ui: { kind: 'action', run: ({ sessionId }) => run(sessionId, 'note-summary') },
  })

  return () => {
    lifetime.abort()
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    summaries.clear()
  }
}

const SUMMARY_COMMAND = '/note-summary'

/** Refuse /note-summary lines that carry trailing text instead of sending them as chat. */
export function registerNoteInputSource(inputTriggers: InputTriggerServiceContract, {
  say,
}: Pick<NoteCommands, 'say'>) {
  return inputTriggers.registerSource({
    trigger: '/',
    name: 'sideby-note',
    showGroupTitle: false,
    candidates: async () => [],
    onPick: () => undefined,
    async matchEnter(_session, line, signal): Promise<PickOutcome> {
      const rest = line.slice(SUMMARY_COMMAND.length)
      if (!line.startsWith(SUMMARY_COMMAND) || !/^\s/u.test(rest) || rest.trim() === '') return
      signal.throwIfAborted()
      throw new Error(say('composer.summaryArgs'))
    },
  })
}
