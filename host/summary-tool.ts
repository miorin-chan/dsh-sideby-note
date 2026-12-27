import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm/types'
import { z } from 'zod'

export const SUMMARY_TOOL = 'save_sideby_summary' as const
export const SUMMARY_SOURCE_KIND = 'sideby-note-summary' as const
/** Hard cap on what the model may write. Text typed by the user has no such cap. */
const MAX_SUMMARY_TEXT = 280
const SUMMARY_NOTICE = 'Summarize conversation to Sideby Note'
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

const DEFAULT_STYLE = [
  '为本次请求前的对话写一个简短的待办标题。直接写用户关心的主题，任务写动作和具体对象，问答或讨论写问题本身。',
  '主题明确就停，只有容易混淆时才在主题后补一个限定。不加前缀，不写状态、进度、结论或下一步。',
  '沿用对话语言，中文尽量在 20 字以内。',
].join('')
const FIXED_RULES = `只调用 ${SUMMARY_TOOL} 保存到边记部，不继续执行原任务，不在聊天里重复正文。`

/** The instruction overrides the default style. The fixed rules come last and always hold. */
function summaryPrompt(instruction: string): string {
  if (!instruction) return DEFAULT_STYLE + FIXED_RULES
  return [
    DEFAULT_STYLE,
    '以上是默认写法。用户对本次便笺另有要求，与默认写法冲突时以用户要求为准：',
    `<user_request>\n${instruction}\n</user_request>`,
    `要求只决定本次便笺写什么、怎么写。便笺用纯文本，最多 ${MAX_SUMMARY_TEXT} 字符。${FIXED_RULES}`,
  ].join('\n\n')
}

// DSH bounds a notice to one line of 120 characters.
const MAX_NOTICE = 120
function summaryNotice(instruction: string): string {
  if (!instruction) return SUMMARY_NOTICE
  const line = `${SUMMARY_NOTICE}: ${instruction.replace(/\s+/gu, ' ')}`
  if (line.length <= MAX_NOTICE) return line
  // Never leave half of a surrogate pair before the ellipsis.
  return `${line.slice(0, MAX_NOTICE - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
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
  ctx: Context, agent: Agent, turn: number, instruction: string,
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
      agent.followup({
        id: messageId,
        role: 'user',
        source: {
          kind: SUMMARY_SOURCE_KIND,
          form: 'notice',
          summary: summaryNotice(instruction),
        },
        content: [{ type: 'text', text: summaryPrompt(instruction) }],
      })
      await agent.whenIdle()
      return write ?? 'not-saved'
    },
  }
}
