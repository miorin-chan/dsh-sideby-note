import type { CommandUiContract } from '@deepseek-ai/dsh-client-ui-commands/client'
import type { CommandClaim, ConversationSnapshot, InputState, SessionInput, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { MAX_SUMMARY_INSTRUCTION, MAX_TEXT } from '../constants'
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
  /** The composer of the session on screen. */
  getComposerInput(sessionId: string): SessionInput | undefined
  /** The composer of any live session, including one the user has left. */
  getSessionInput(sessionId: string): SessionInput | undefined
  getActiveSessionId(): string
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
  if (slash < 0 || /\s/u.test(draft.slice(slash))) return undefined
  return draft.slice(0, slash)
}

const NOTE_COMMAND = '/note'
const SUMMARY_COMMAND = '/note-summary'

/** A draft that holds only the summary command and its optional instruction. */
export function isSummaryDraft(draft: string): boolean {
  return /^\s*\/note-summary(?:\s|$)/u.test(draft)
}

const WORD_CHAR = /[\p{L}\p{N}_]/u
const WHITESPACE = /\s/u

/** A trailing /note that DSH's trigger detector skips after a word character.
 * Direct adjacency still saves on Enter; other boundaries use the native menu. */
export function directNotePrefix(draft: string): string | undefined {
  if (!draft.endsWith(NOTE_COMMAND)) return undefined
  const slash = draft.length - NOTE_COMMAND.length
  if (slash === 0) return undefined
  const previous = draft.charAt(slash - 1)
  const blocked = WORD_CHAR.test(previous)
    || previous === '/'
    || (previous === ':' && slash >= 2 && !WHITESPACE.test(draft.charAt(slash - 2)))
  return blocked ? draft.slice(0, slash) : undefined
}

export function registerNoteCommands(commands: CommandUiContract, {
  getComposerInput, getSessionInput, getActiveSessionId, canSummarize, say, showToast,
}: NoteCommands) {
  const lifetime = new AbortController()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const attempts = new WeakMap<SessionInput['state'], SaveAttempt>()
  const summaries = new Map<string, 'running' | 'retry'>()
  const live = () => !lifetime.signal.aborted

  async function save(sessionId: string, input: SessionInput, before: InputState, body = before.draft) {
    if (!live()) return
    if (before.attachmentIds.length) return showToast(say('composer.attachments'), null)
    const text = body.trim()
    if (!text) return showToast(say('composer.noteHint'), null)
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
      // Only discard a plain draft or its one optional command separator.
      // Quotes have a Markdown projection and cannot be reconstructed from text.
      const current = input.state.getSnapshot()
      const bodyMatches = body === text || body === `${text} `
      const plain = !before.occurrences.length && bodyMatches && !/>[ \n]/u.test(text)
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

  /** Put an unused instruction back unless the user has started something else. */
  function restoreInstruction(sessionId: string, instruction: string) {
    const input = instruction ? getSessionInput(sessionId) : undefined
    const current = input?.state.getSnapshot()
    if (!input || current?.phase !== 'plain' || current.draft || current.attachmentIds.length
      || document.querySelector('[data-composer-composing]')) return
    input.setDraft(`${SUMMARY_COMMAND} ${instruction}`)
  }

  async function summarize(sessionId: string, instruction = '') {
    if (!live()) return
    if (storageMode() !== 'host') return showToast(say('composer.summaryUnavailable'), null)
    const wasRetry = summaries.get(sessionId) === 'retry'
    summaries.set(sessionId, 'running')
    let retry = wasRetry
    try {
      const response = await fetch('/api/dsh-sideby-note/summary', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(instruction ? { sessionId, instruction } : { sessionId, retryOnly: wasRetry }),
        signal: lifetime.signal,
      })
      if (!live()) return
      const outcome: unknown = response.ok ? (await response.json())?.outcome : 'unavailable'
      if (!live()) return
      retry = outcome === 'retry-save' || outcome === 'retry-pending' || (wasRetry && (outcome === 'busy' || !response.ok))
      if (outcome === 'saved') {
        requestHostRefresh()
        showToast(say('composer.saved'), 'success')
      } else {
        if (outcome !== 'retry-save') restoreInstruction(sessionId, instruction)
        showToast(say(outcome === 'retry-save' ? 'composer.summaryRetrySave'
          : outcome === 'retry-pending' ? 'composer.summaryPending'
          : outcome === 'not-saved' ? 'composer.summaryNotSaved' : 'composer.summaryUnavailable'), null)
      }
    } catch {
      if (!live()) return
      restoreInstruction(sessionId, instruction)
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
      if (input.draft.trim() === SUMMARY_COMMAND) return true
      return input.phase === 'plain' && (input.draft === '' || /^\/\S*$/u.test(input.draft))
        && summaryReady(sessionId, input)
    },
    ui: { kind: 'action', run: ({ sessionId }) => run(sessionId, 'note-summary') },
  })

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    window.addEventListener('keydown', event => {
      if (!live() || event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
        || event.repeat || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || event.getModifierState?.('AltGraph') === true) return
      const target = event.target as Element | null
      if (target === null || typeof target.matches !== 'function'
        || !target.matches('[data-composer-input][contenteditable="true"]')
        || target.closest('[data-composer-card]') === null
        || target.closest('[data-composer-composing]') !== null) return
      if (document.querySelector('[data-trigger-menu] [role="listbox"][aria-activedescendant]') !== null) return
      const hostSession = target.closest('[data-conversation-session]')?.getAttribute('data-conversation-session')
      const sessionId = hostSession || getActiveSessionId()
      if (!sessionId) return
      const input = getComposerInput(sessionId)
      if (!input) return
      const before = input.state.getSnapshot()
      if (before.phase !== 'plain') return
      const body = directNotePrefix(before.draft)
      if (body === undefined) return
      event.preventDefault()
      event.stopPropagation()
      void save(sessionId, input, before, body)
    }, { capture: true, signal: lifetime.signal })
  }

  function summaryClaim(sessionId: string, token: string): CommandClaim | undefined {
    if (!live() || token !== SUMMARY_COMMAND) return undefined
    // A command chip can outlive this registration and its translations.
    const unavailable: SubmitOutcome = { kind: 'error', text: say('composer.summaryUnavailable') }
    return {
      name: 'note-summary', token: `${SUMMARY_COMMAND} `, hint: say('composer.summaryInstruction'),
      async submit(args) {
        const input = live() ? getComposerInput(sessionId)?.state.getSnapshot() : undefined
        if (!input || storageMode() !== 'host' || !summaryReady(sessionId, input)) return unavailable
        const instruction = args.trim()
        if (instruction.length > MAX_SUMMARY_INSTRUCTION) {
          return { kind: 'error', text: say('composer.summaryInstructionTooLong', { n: MAX_SUMMARY_INSTRUCTION }) }
        }
        // The composer stays locked until this settles, but the request lasts a whole model turn.
        void summarize(sessionId, instruction)
        return { kind: 'success' }
      },
    }
  }

  /** The menu action takes no arguments. This source adds them without a second menu row. */
  const summarySource: InputTriggerSource = {
    trigger: '/',
    name: 'sideby-note',
    showGroupTitle: false,
    candidates: async () => [],
    onPick: () => undefined,
    matchSpace({ sessionId }, token) {
      const claim = summaryClaim(sessionId, token)
      return claim && { claim }
    },
    matchClaim: async ({ sessionId }, token) => summaryClaim(sessionId, token),
    async matchEnter({ sessionId }, line, signal) {
      signal.throwIfAborted()
      const claim = summaryClaim(sessionId, line.split(/\s/u, 1)[0]!)
      return claim && { claim }
    },
  }

  return {
    summarySource,
    dispose() {
      lifetime.abort()
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      summaries.clear()
    },
  }
}
