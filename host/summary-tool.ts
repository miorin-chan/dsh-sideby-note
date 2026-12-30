import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm/types'
import { z } from 'zod'
import { MAX_SUMMARY_TEXT, SUMMARY_TOOL, summaryPrompt } from './summary-prompt.js'

export const SUMMARY_SOURCE_KIND = 'sideby-note-summary' as const
const SAVED_RESULT = 'Saved to Sideby Note.'
const RETRY_SAVE_RESULT = 'Not saved. The summary was retained for the user to retry saving without generating again.'

export interface SidebySummaryMessageSource {
  readonly kind: typeof SUMMARY_SOURCE_KIND
  readonly form: 'notice'
  readonly summary: string
}

declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    'sideby-note-summary': SidebySummaryMessageSource
  }
}

const input = z.strictObject({ text: z.string().trim().min(1).max(MAX_SUMMARY_TEXT) })
function toolParameters(textDescription: string) {
  const described = z.strictObject({ text: input.shape.text.describe(textDescription) })
  const { $schema: _, ...parameters } = z.toJSONSchema(described, { target: 'draft-7', io: 'input' })
  return parameters
}

type Agent = NonNullable<ReturnType<Context['agents']['get']>>
type Message = Parameters<Agent['followup']>[0]
export type SaveOutcome = 'saved' | 'retry-save'
export type SummaryTurn = ReturnType<typeof prepareSummaryTurn>

/** DSH captures the first step's tools before agent/pre-step. Attach them before followup wakes the agent. */
export function prepareSummaryTurn(
  ctx: Pick<Context, 'agents'>, agent: Agent, turn: number, instruction: string, locale: string,
  save: (id: Message['id'], text: string) => Promise<SaveOutcome>,
) {
  const messageId = randomUUID() as Message['id']
  let active = true
  let admitted = false
  let write: Promise<SaveOutcome> | undefined

  function inTurn(): boolean {
    if (!active) return false
    const boundary = ctx.agents.turnBoundaryOf(agent.session)
    return boundary.openTurnStartSeq !== null && boundary.lastTurn === turn
  }

  const definition: Parameters<Context['tools']['register']>[0] = {
    name: SUMMARY_TOOL,
    description: instruction ? 'Save the requested note to Sideby Note.' : 'Save the conversation topic to Sideby Note.',
    parameters: toolParameters(instruction
      ? 'The note in plain text, written as the user requested.' : 'One short, standalone title in plain text.'),
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
      presentationMeta(args, value) {
        const parsed = input.safeParse(args)
        return {
          ...(parsed.success ? { text: parsed.data.text } : {}),
          outcome: value === SAVED_RESULT ? 'saved' : 'retry-save',
        }
      },
    },
    async execute(args, exec) {
      if (exec.agent !== agent || !admitted || !inTurn() || !exec.toolStep) {
        throw new Error('No authorized Sideby Note summary for this turn.')
      }
      exec.signal.throwIfAborted()
      write ??= save(messageId, input.parse(args).text)
      const outcome = await write
      // A failed write is retried by the user without another model request.
      exec.concludeTurn()
      return outcome === 'saved' ? SAVED_RESULT : RETRY_SAVE_RESULT
    },
  }

  const visible = (scope: unknown) => scope === undefined || (scope === agent && !write && inTurn())
  const dispose = agent.ctx.effect(function* () {
    yield agent.ctx.on('agent/pre-step', async (step, next) => {
      const offered = step.agent === agent && step.turn === turn && step.messages.some(message => message.id === messageId)
      const decision = await next()
      if (offered && decision.kind === 'enter' && decision.messages.some(message => message.id === messageId)) admitted = true
      return decision
    }, { prepend: true })
    yield agent.ctx.on('session/event', (session, event) => {
      if (session === agent.session && event.type === 'turn/end' && event.data.turn === turn) return dispose()
    })
    yield agent.ctx.tools.include({
      get: (name, scope) => name === SUMMARY_TOOL && visible(scope) ? definition : undefined,
      getAll: scope => visible(scope) ? [definition] : [],
    })
    yield () => { active = false }
  }, 'dsh-sideby-note: summary turn')

  return {
    dispose,
    async start(): Promise<SaveOutcome | 'not-saved'> {
      const { notice, text } = summaryPrompt(locale, instruction)
      agent.followup({
        id: messageId,
        role: 'user',
        source: {
          kind: SUMMARY_SOURCE_KIND,
          form: 'notice',
          summary: notice,
        },
        content: [{ type: 'text', text }],
      })
      await agent.whenIdle()
      return write ?? 'not-saved'
    },
  }
}
