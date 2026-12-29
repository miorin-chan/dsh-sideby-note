import type { InputState, SessionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {
  InputTriggerCandidate,
  InputTriggerServiceContract,
  InputTriggerSource,
} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { createSlashCommandSource, type SlashCommandOutcome } from '@miorin/dsh-client-micro-ui/slash-command'
import { NOTE_BUDGET, SUMMARY_INSTRUCTION_BUDGET, textWeight } from '../domain/budget'
import { uid } from '../domain/id'
import type { MessageKey } from '../i18n/zh'
import { bindableSessionId, UNASSIGNED_WORKSPACE, workspaceCatalogReady, workspaceForSession } from '../scope'
import { updateWorkspaceNotes } from '../storage/workspace'
import { icon } from './primitives'
import type { SummaryRequest } from './summaryRequest'

interface NoteCommands {
  /** The composer of the session on screen. */
  getComposerInput(sessionId: string): SessionInput | undefined
  /** The composer of any live session, including one the user has left. */
  getSessionInput(sessionId: string): SessionInput | undefined
  readonly summary: SummaryRequest
  say(key: MessageKey, vars?: Record<string, string | number>): string
  showToast(text: string, tone: 'success' | null): void
}

const COMMAND_NAMES = ['sideby-note', 'summarize-note'] as const
type CommandName = (typeof COMMAND_NAMES)[number]

/** What one leading command does with the content typed after it. */
interface DraftCommand {
  readonly name: CommandName
  readonly icon: () => InputTriggerCandidate['icon']
  readonly label: MessageKey
  readonly description: MessageKey
  readonly hint: MessageKey
  /** Text weight above which Enter has to be pressed twice. */
  readonly budget: number
  readonly overBudget: MessageKey
  /** Refusal for missing content. Absent when content is optional. */
  readonly emptyHint?: MessageKey
  readonly refuseAttachments: MessageKey
  /** Why the command cannot run now, regardless of its content. */
  refuse(sessionId: string, input: InputState): MessageKey | undefined
  /** Settles with nothing once saved, otherwise with the notice key to show. */
  submit(sessionId: string, input: SessionInput, text: string): Promise<MessageKey | undefined>
}

/** A long payload waiting for the user to confirm it with another Enter. */
interface LengthQuestion {
  readonly command: CommandName
  readonly text: string
  readonly draftRev: number
  readonly failed: boolean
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
    name: 'sideby-note',
    icon: () => icon('IconListPenOutlineRegular') ?? undefined,
    label: 'composer.sendToNotes',
    description: 'composer.noteDescription',
    hint: 'composer.noteInputHint',
    budget: NOTE_BUDGET,
    overBudget: 'composer.overBudget',
    emptyHint: 'composer.noteHint',
    refuseAttachments: 'composer.attachments',
    refuse(_sessionId, input) {
      if (input.attachmentIds.length) return 'composer.attachments'
      return workspaceCatalogReady() ? undefined : 'scope.loading'
    },
    async submit(sessionId, input, text) {
      const workspaceId = workspaceForSession(sessionId)?.workspaceId ?? UNASSIGNED_WORKSPACE
      const linkedSessionId = bindableSessionId(sessionId)
      // Retrying after editing keeps the id for the same failed payload in case
      // the host committed it before the response timed out.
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

function summaryCommand(summary: SummaryRequest, signal: AbortSignal): DraftCommand {
  return {
    name: 'summarize-note',
    icon: () => icon('IconSparkleRegular') ?? undefined,
    label: 'composer.summarize',
    description: 'composer.summaryHint',
    hint: 'composer.summaryInputHint',
    budget: SUMMARY_INSTRUCTION_BUDGET,
    overBudget: 'composer.summaryInstructionOverBudget',
    refuseAttachments: 'composer.summaryUnavailable',
    refuse(sessionId, input) {
      return !input.attachmentIds.length && summary.available(sessionId, input) ? undefined : 'composer.summaryUnavailable'
    },
    submit: (sessionId, _input, instruction) => summary.send(sessionId, instruction, signal),
  }
}

/** Register `/sideby-note` and `/summarize-note` as leading claimed slash commands. */
export function registerNoteCommands(
  inputTriggers: InputTriggerServiceContract,
  { getComposerInput, getSessionInput, summary, say, showToast }: NoteCommands,
) {
  const lifetime = new AbortController()
  const live = () => !lifetime.signal.aborted
  const questions = new WeakMap<SessionInput['state'], LengthQuestion>()
  const commands: readonly DraftCommand[] = [saveCommand(), summaryCommand(summary, lifetime.signal)]

  async function execute(
    command: DraftCommand,
    pending: WeakSet<SessionInput['state']>,
    sessionId: string,
    args: string,
    attachments: readonly unknown[],
  ): Promise<SlashCommandOutcome> {
    if (!live()) return { kind: 'error', text: '' }
    const input = getSessionInput(sessionId) ?? getComposerInput(sessionId)
    const before = input?.state.getSnapshot()
    if (!input || !before) return { kind: 'error', text: say('scope.loading') }
    if (attachments.length > 0) return { kind: 'error', text: say(command.refuseAttachments) }
    const text = args.trim()
    const refusal = command.refuse(sessionId, before) ?? (text ? undefined : command.emptyHint)
    if (refusal) return { kind: 'error', text: say(refusal) }
    if (pending.has(input.state)) return { kind: 'error', text: say('attachment.busy') }
    const question = questions.get(input.state)
    const confirmed = question?.command === command.name
      && question.text === text
      && (question.failed || question.draftRev === before.draftRev)
    if (!confirmed && textWeight(text) > command.budget) {
      questions.set(input.state, { command: command.name, text, draftRev: before.draftRev, failed: false })
      return { kind: 'error', text: say(command.overBudget) }
    }
    pending.add(input.state)
    try {
      const notice = await command.submit(sessionId, input, text)
      if (!live()) return { kind: 'error', text: '' }
      if (notice) {
        if (textWeight(text) > command.budget) {
          questions.set(input.state, { command: command.name, text, draftRev: before.draftRev, failed: true })
        }
        return { kind: 'error', text: say(notice) }
      }
      questions.delete(input.state)
      showToast(say('composer.saved'), 'success')
      return { kind: 'success' }
    } finally {
      pending.delete(input.state)
    }
  }

  const source = createSlashCommandSource<{ readonly sessionId: string }, unknown, unknown, InputTriggerCandidate['icon']>({
    name: 'sideby-note',
    showGroupTitle: false,
    commands: commands.map(command => {
      const pending = new WeakSet<SessionInput['state']>()
      return {
        name: command.name,
        icon: command.icon,
        label: () => say(command.label),
        description: () => say(command.description),
        hint: () => say(command.hint),
        attachments: false,
        refuseAttachments: () => say(command.refuseAttachments),
        submit: ({ session, args, attachments }) => execute(command, pending, session.sessionId, args, attachments),
      }
    }),
  })

  const unregister = inputTriggers.registerSource(source as unknown as InputTriggerSource)
  return () => {
    lifetime.abort()
    unregister()
  }
}
