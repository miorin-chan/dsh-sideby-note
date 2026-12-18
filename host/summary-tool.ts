import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { MAX_TEXT } from './normalize.js'

const TOOL = 'save_sideby_summary'
const SUMMARY_PROMPT = [
  '为本次请求前的对话写一个简短的待办标题。直接写用户关心的主题，任务写动作和具体对象，问答或讨论写问题本身。',
  '主题明确就停，只有容易混淆时才在主题后补一个限定。不加前缀，不写状态、进度、结论或下一步。',
  '沿用对话语言，中文尽量在 20 字以内。',
  `只调用 ${TOOL} 保存到边记部，不继续执行原任务，不在聊天里重复正文。`,
].join('')
const input = z.strictObject({ text: z.string().trim().min(1).max(MAX_TEXT).describe('One short, standalone title in plain text.') })
const { $schema: _, ...parameters } = z.toJSONSchema(input, { target: 'draft-7', io: 'input' })

type Agent = NonNullable<ReturnType<Context['agents']['get']>>
type Message = Parameters<Agent['followup']>[0]
export type SaveOutcome = 'saved' | 'retry-save'
export type SummaryTurn = ReturnType<typeof prepareSummaryTurn>

/** DSH captures the first step's tools before agent/pre-step. Attach them before followup wakes the agent. */
export function prepareSummaryTurn(
  ctx: Context, agent: Agent, turn: number, save: (id: Message['id'], text: string) => Promise<SaveOutcome>,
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
    name: TOOL,
    description: 'Save the conversation topic to Sideby Note.',
    parameters,
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    async execute(args, exec) {
      if (exec.agent !== agent || !admitted || !inTurn() || !exec.toolStep) {
        throw new Error('No authorized Sideby Note summary for this turn.')
      }
      exec.signal.throwIfAborted()
      write ??= save(messageId, input.parse(args).text)
      const outcome = await write
      // A failed write is retried by the user without another model request.
      exec.concludeTurn()
      return outcome === 'saved' ? 'Saved to Sideby Note.' : 'Not saved. The summary was retained for the user to retry saving without generating again.'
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
      get: (name, scope) => name === TOOL && visible(scope) ? definition : undefined,
      getAll: scope => visible(scope) ? [definition] : [],
    })
    yield () => { active = false }
  }, 'dsh-sideby-note: summary turn')

  return {
    dispose,
    async start(): Promise<SaveOutcome | 'not-saved'> {
      agent.followup({
        id: messageId, role: 'user', source: { kind: 'user' },
        content: [{ type: 'text', text: SUMMARY_PROMPT }],
      })
      await agent.whenIdle()
      return write ?? 'not-saved'
    },
  }
}
