import type { CommandContribution, CommandUiContract } from '@deepseek-ai/dsh-client-ui-commands/client'
import type { ConversationSnapshot, InputState, SessionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerServiceContract } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { NOTE_BUDGET, SUMMARY_INSTRUCTION_BUDGET, textWeight } from '../domain/budget'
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
  say(key: MessageKey, vars?: Record<string, string | number>): string
  showToast(text: string, tone: 'success' | null): void
}

const COMMAND_NAMES = ['note', 'note-summary'] as const
type CommandName = (typeof COMMAND_NAMES)[number]

/** What one command does with the text typed before it. Menu rows, Enter, body
 * extraction, repeat protection and draft handling are shared by every command. */
interface DraftCommand {
  readonly name: CommandName
  readonly icon: CommandContribution['icon']
  readonly label: MessageKey
  description(text: string): MessageKey
  /** Text weight above which Enter has to be pressed twice. */
  readonly budget: number
  readonly overBudget: MessageKey
  /** Refusal for a missing text. Absent when the text is optional. */
  readonly emptyHint?: MessageKey
  /** Why the command cannot run now, regardless of its text. */
  refuse(sessionId: string, input: InputState): MessageKey | undefined
  /** Settles with nothing once a note is saved, otherwise with the notice to show. */
  submit(sessionId: string, input: SessionInput, text: string): Promise<MessageKey | undefined>
}

/** A long text waiting for the user to confirm it with another Enter. */
interface LengthQuestion {
  readonly command: CommandName
  readonly text: string
  readonly draft: string
  readonly draftRev: number
}

interface SaveAttempt {
  workspaceId: string
  text: string
  id: string
  writtenAt: number
}

function saveCommand(): DraftCommand {
  const attempts = new WeakMap<SessionInput['state'], SaveAttempt>()
  return {
    name: 'note',
    icon: icon('IconListPenOutlineRegular') ?? undefined,
    label: 'composer.sendToNotes',
    description: () => 'composer.noteDescription',
    budget: NOTE_BUDGET,
    overBudget: 'composer.overBudget',
    emptyHint: 'composer.noteHint',
    refuse(_sessionId, input) {
      if (input.attachmentIds.length) return 'composer.attachments'
      return workspaceCatalogReady() ? undefined : 'scope.loading'
    },
    async submit(sessionId, input, text) {
      const workspaceId = workspaceForSession(sessionId)?.workspaceId ?? UNASSIGNED_WORKSPACE
      const linkedSessionId = bindableSessionId(sessionId)
      // Retyping /note advances draftRev. Reuse the id for the same failed
      // payload in case the host committed it before the response timed out.
      const previous = attempts.get(input.state)
      const attempt = previous?.text === text && previous.workspaceId === workspaceId
        ? previous : { workspaceId, text, id: uid(), writtenAt: Date.now() }
      attempts.set(input.state, attempt)
      const saved = await updateWorkspaceNotes(workspaceId, items => {
        if (items.some(item => item.id === attempt.id)) return items
        return [{
          id: attempt.id, text, done: false, createdAt: attempt.writtenAt, updatedAt: attempt.writtenAt,
          ...(linkedSessionId ? { linkedSessionId } : {}),
        }, ...items]
      }).catch(() => false)
      if (!saved) return 'composer.saveFailed'
      attempts.delete(input.state)
      return undefined
    },
  }
}

function summaryCommand(canSummarize: NoteCommands['canSummarize'], signal: AbortSignal): DraftCommand {
  // The request behind each session's generated but unsaved summary.
  const retained = new Map<string, string>()
  return {
    name: 'note-summary',
    icon: icon('IconSparkleRegular') ?? undefined,
    label: 'composer.summarize',
    description: text => text ? 'composer.summaryHintWithText' : 'composer.summaryHint',
    budget: SUMMARY_INSTRUCTION_BUDGET,
    overBudget: 'composer.summaryInstructionOverBudget',
    refuse(sessionId, input) {
      return storageMode() === 'host' && !input.attachmentIds.length && !input.queue?.length && canSummarize(sessionId)
        ? undefined : 'composer.summaryUnavailable'
    },
    async submit(sessionId, _input, instruction) {
      const previous = retained.get(sessionId)
      const retryOnly = previous !== undefined && (!instruction || instruction === previous)
      let outcome: unknown
      try {
        const response = await fetch('/api/dsh-sideby-note/summary', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, instruction, retryOnly }),
          signal,
        })
        outcome = response.ok ? (await response.json())?.outcome : 'busy'
      } catch {
        return 'composer.summaryUnavailable'
      }
      if (outcome === 'retry-save') {
        if (!retryOnly) retained.set(sessionId, instruction)
        return 'composer.summaryRetrySave'
      }
      if (outcome === 'retry-pending') return 'composer.summaryPending'
      // The host may still hold the summary when it was too busy to answer.
      if (outcome === 'busy') return 'composer.summaryUnavailable'
      retained.delete(sessionId)
      if (outcome === 'not-saved') return 'composer.summaryNotSaved'
      if (outcome !== 'saved') return 'composer.summaryUnavailable'
      if (!signal.aborted) requestHostRefresh()
      return undefined
    },
  }
}

// DSH checks availability with the trigger still in the draft. After a pick
// it consumes only the slash token, leaving the user's separator in place.
function commandPrefix(draft: string) {
  const slash = draft.lastIndexOf('/')
  if (slash < 0 || /\s/u.test(draft.slice(slash))) return undefined
  return draft.slice(0, slash)
}

const WORD_CHAR = /[\p{L}\p{N}_]/u
const WHITESPACE = /\s/u

/** A trailing command that DSH's trigger detector skips after a word character.
 * Direct adjacency still runs on Enter; other boundaries use the native menu. */
function directCommand(draft: string): { name: CommandName; body: string } | undefined {
  const name = COMMAND_NAMES.find(candidate => draft.endsWith(`/${candidate}`))
  if (!name) return undefined
  const slash = draft.length - name.length - 1
  if (slash === 0) return undefined
  const previous = draft.charAt(slash - 1)
  const blocked = WORD_CHAR.test(previous)
    || previous === '/'
    || (previous === ':' && slash >= 2 && !WHITESPACE.test(draft.charAt(slash - 2)))
  return blocked ? { name, body: draft.slice(0, slash) } : undefined
}

export function registerNoteCommands(commands: CommandUiContract, {
  getComposerInput, getSessionInput, getActiveSessionId, canSummarize, say, showToast,
}: NoteCommands) {
  const lifetime = new AbortController()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const live = () => !lifetime.signal.aborted
  type Execute = (sessionId: string, input: SessionInput, before: InputState, body?: string) => Promise<void>
  const executors = new Map<CommandName, Execute>()
  const questions = new WeakMap<SessionInput['state'], LengthQuestion>()

  /** A menu pick consumes the command, leaving only the text. Until the draft
   * changes, Enter answers the length question instead of sending the text as chat. */
  function confirmedCommand(input: SessionInput, before: InputState): { name: CommandName; body: string } | undefined {
    const question = questions.get(input.state)
    return question?.draftRev === before.draftRev && question.draft === before.draft
      ? { name: question.command, body: before.draft } : undefined
  }

  /** Only discard a plain draft or its one optional command separator.
   * Quotes have a Markdown projection and cannot be reconstructed from text. */
  function clearUnchangedDraft(sessionId: string, input: SessionInput, before: InputState, body: string, text: string) {
    const current = input.state.getSnapshot()
    if (before.occurrences.length || (body !== text && body !== `${text} `) || />[ \n]/u.test(text)
      || getSessionInput(sessionId)?.state !== input.state || current.phase !== 'plain'
      || current.draftRev !== before.draftRev || current.draft !== before.draft || current.attachmentIds.length
      || document.querySelector('[data-composer-composing]')) return false
    input.setDraft('')
    return input.state.getSnapshot().draft === ''
  }

  function register(command: DraftCommand) {
    const pending = new WeakSet<SessionInput['state']>()

    const execute: Execute = async (sessionId, input, before, body = before.draft) => {
      if (!live()) return
      const text = body.trim()
      const refusal = command.refuse(sessionId, before) ?? (text ? undefined : command.emptyHint)
      if (refusal) return showToast(say(refusal), null)
      if (pending.has(input.state)) return
      const question = questions.get(input.state)
      const confirmed = question?.command === command.name && question.text === text
      if (!confirmed && textWeight(text) > command.budget) {
        questions.set(input.state, { command: command.name, text, draft: before.draft, draftRev: before.draftRev })
        return showToast(say(command.overBudget), null)
      }
      pending.add(input.state)
      try {
        const notice = await command.submit(sessionId, input, text)
        if (!live()) return
        if (notice) return showToast(say(notice), null)
        questions.delete(input.state)
        const cleared = !text || clearUnchangedDraft(sessionId, input, before, body, text)
        showToast(say(cleared ? 'composer.saved' : 'composer.savedDraftKept'), 'success')
      } finally {
        pending.delete(input.state)
      }
    }
    executors.set(command.name, execute)

    // Keyboard picks can run inside an editor transaction. Wait for its commit
    // when the old token is still visible. Never act on a subsequent edit.
    function pick(sessionId: string) {
      if (!live()) return
      const input = getComposerInput(sessionId)
      if (!input) return
      const initial = input.state.getSnapshot()
      const expected = commandPrefix(initial.draft) ?? initial.draft
      const settle = () => {
        if (!live()) return
        const current = input.state.getSnapshot()
        if (getComposerInput(sessionId)?.state !== input.state || current.phase !== 'plain'
          || current.draft !== expected || document.querySelector('[data-composer-composing]')) return
        void execute(sessionId, input, current)
      }
      if (initial.draft === expected && initial.phase === 'plain') settle()
      else {
        const timer = setTimeout(() => {
          timers.delete(timer)
          settle()
        }, 0)
        timers.add(timer)
      }
    }

    commands.register({
      name: command.name, label: () => say(command.label), icon: command.icon,
      description: () => {
        const draft = getComposerInput(getActiveSessionId())?.state.getSnapshot().draft ?? ''
        return say(command.description(commandPrefix(draft)?.trim() ?? ''))
      },
      // Stay listed when the command cannot run: a hidden command falls through
      // to chat on Enter, while a listed one explains the refusal.
      available: ({ sessionId }) => {
        const input = getComposerInput(sessionId)?.state.getSnapshot()
        return !!input && (input.phase === 'adjudicating' && input.draft.trim() === `/${command.name}`
          || input.phase === 'plain' && (input.draft === '' || commandPrefix(input.draft) !== undefined))
      },
      ui: { kind: 'action', run: ({ sessionId }) => pick(sessionId) },
    })
  }

  register(saveCommand())
  register(summaryCommand(canSummarize, lifetime.signal))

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
      const command = directCommand(before.draft) ?? confirmedCommand(input, before)
      if (!command) return
      event.preventDefault()
      event.stopPropagation()
      void executors.get(command.name)?.(sessionId, input, before, command.body)
    }, { capture: true, signal: lifetime.signal })
  }

  return () => {
    lifetime.abort()
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
  }
}

/** Refuse text after a command instead of sending the whole line as chat. */
export function registerNoteInputSource(inputTriggers: InputTriggerServiceContract, {
  say,
}: Pick<NoteCommands, 'say'>) {
  return inputTriggers.registerSource({
    trigger: '/',
    name: 'sideby-note',
    showGroupTitle: false,
    candidates: async () => [],
    onPick: () => undefined,
    async matchEnter(_session, line, signal) {
      const [token] = line.split(/\s/u, 1)
      if (token === line || !COMMAND_NAMES.some(name => token === `/${name}`)) return undefined
      signal.throwIfAborted()
      throw new Error(say('composer.textAfterCommand', { command: token! }))
    },
  })
}
