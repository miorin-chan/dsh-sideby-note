import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { MAX_TEXT } from './normalize.js'
import type { Note } from './store-spec.js'
import type { Store } from './store.js'
import { workspaceForSession, workspaceMembership } from './workspace-migration.js'

export const SUMMARY_PATH = '/api/dsh-sideby-note/summary'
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
type Outcome = 'saved' | 'retry-save' | 'not-saved' | 'unavailable' | 'busy'

interface Run {
  readonly agent: Agent
  readonly workspaceId: string
  readonly messageId: Message['id']
  readonly turn: number
  admitted?: true
  offTool?: () => void
  write?: Promise<'saved' | 'retry-save'>
}
interface PendingNote {
  readonly workspaceId: string
  readonly note: Note & { readonly linkedSessionId: Agent['id'] }
}

function hasExchange(session: Agent['session']): boolean {
  let turn: number | undefined
  let user = false
  let reply = false
  for (const event of session.snapshotEvents()) {
    if (event.type === 'turn/start') {
      turn = event.data.turn
      user = reply = false
    } else if (turn !== undefined && event.type === 'user/message' && event.data.source.kind === 'user') {
      user ||= event.data.content.some(block => block.type === 'text' && Boolean(block.text.trim()))
    } else if (event.type === 'assistant/message' && event.data.turn === turn && !event.data.interrupted && user) {
      reply ||= event.data.message.content.some(block => block.type === 'text' && Boolean(block.text.trim()))
    } else if (event.type === 'turn/end' && event.data.turn === turn) {
      if (reply && event.data.reason.kind === 'completed') return true
      turn = undefined
    }
  }
  return false
}

export function registerSummary(ctx: Context, store: Pick<Store, 'ready' | 'insertNote'>) {
  const running = new Set<string>()
  const runs = new Map<Agent['session'], Run>()
  const pending = new Map<string, PendingNote>()
  let closed = false

  async function save(entry: PendingNote): Promise<'saved' | 'retry-save'> {
    try {
      await store.insertNote(entry.workspaceId, entry.note)
      pending.delete(entry.note.linkedSessionId)
      return 'saved'
    } catch {
      return 'retry-save'
    }
  }

  function isSummaryTurn(run: Run): boolean {
    const boundary = ctx.agents.turnBoundaryOf(run.agent.session)
    return !closed && runs.get(run.agent.session) === run && boundary.openTurnStartSeq !== null
      && boundary.lastTurn === run.turn
  }

  function releaseTool(run: Run): void {
    const offTool = run.offTool
    run.offTool = undefined
    offTool?.()
  }

  function registerSaveTool(run: Run): () => void {
    const definition: Parameters<Context['tools']['register']>[0] = {
      name: TOOL,
      description: 'Save the conversation topic to Sideby Note.',
      parameters,
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
      async execute(args, exec) {
        if (exec.agent !== run.agent || !run.admitted || !isSummaryTurn(run) || !exec.toolStep) {
          throw new Error('No authorized Sideby Note summary for this turn.')
        }
        exec.signal.throwIfAborted()
        if (!run.write) {
          const { text } = input.parse(args)
          const time = Date.now()
          const entry = { workspaceId: run.workspaceId, note: {
            id: run.messageId, text, done: false, createdAt: time, updatedAt: time, linkedSessionId: run.agent.id,
          } }
          pending.set(run.agent.id, entry)
          run.write = save(entry)
        }
        const outcome = await run.write
        // End generation even if persistence failed. Only the user's retry may
        // reattempt the write, using the exact captured text and note identity.
        exec.concludeTurn()
        return outcome === 'saved' ? 'Saved to Sideby Note.' : 'Not saved. The summary was retained for the user to retry saving without generating again.'
      },
    }
    const activeFor = (scope: unknown): boolean => scope === run.agent && !run.write && isSummaryTurn(run)
    return run.agent.ctx.tools.include({
      get: (name, scope) => (name === TOOL && (scope === undefined || activeFor(scope)) ? definition : undefined),
      getAll: scope => (scope === undefined || activeFor(scope) ? [definition] : []),
    })
  }

  const offStep = ctx.on('agent/pre-step', async ({ agent, turn, messages }, next) => {
    const run = runs.get(agent.session)
    const decision = await next()
    if (run?.agent === agent && run.turn === turn && decision.kind === 'enter'
      && messages.some(message => message.id === run.messageId)
      && decision.messages.some(message => message.id === run.messageId)) run.admitted = true
    return decision
  })
  const offTurnEnd = ctx.on('session/event', (session, event) => {
    if (event.type !== 'turn/end') return
    const run = runs.get(session)
    if (run?.turn === event.data.turn) releaseTool(run)
  })

  async function summarize(sessionId: Agent['id'], signal: AbortSignal, retryOnly: boolean): Promise<Outcome> {
    if (running.has(sessionId)) return 'busy'
    running.add(sessionId)
    let run: Run | undefined
    try {
      const retry = pending.get(sessionId)
      if (retry) return await save(retry)
      if (retryOnly) return 'unavailable'
      const membership = workspaceMembership(ctx.get('workspaceRegistry'))
      if (!membership) return 'unavailable'
      const workspaceId = workspaceForSession(membership, sessionId)
      await store.ready()
      const resolved = await ctx.sessionController.resolveAgent(sessionId)
      if (closed || signal.aborted || !('agent' in resolved)) return 'unavailable'
      const { agent } = resolved
      if (agent.status !== 'idle' || agent.inbox.nextTurn.length || agent.inbox.nextStep.length) return 'busy'
      if (agent.session.header.origin === 'subagent' || !hasExchange(agent.session)) return 'unavailable'

      const messageId = randomUUID() as Message['id']
      const turn = ctx.agents.turnBoundaryOf(agent.session).lastTurn + 1
      run = { agent, workspaceId, messageId, turn }
      runs.set(agent.session, run)
      // DSH resolves the step's tools before agent/pre-step admits its messages.
      run.offTool = registerSaveTool(run)
      agent.followup({
        id: messageId, role: 'user', source: { kind: 'user' },
        content: [{ type: 'text', text: SUMMARY_PROMPT }],
      })
      await agent.whenIdle()
      return run.write ? await run.write : 'not-saved'
    } catch (error) {
      ctx.logger.warn('Sideby Note summary failed: %s', error)
      return 'unavailable'
    } finally {
      if (run) {
        releaseTool(run)
        runs.delete(run.agent.session)
      }
      running.delete(sessionId)
    }
  }

  const offRoute = ctx.connection.fetch.register({
    path: SUMMARY_PATH, methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      const body = await request.text()
      if (body.length > 1024) return new Response(null, { status: 413 })
      let input: { sessionId?: unknown; retryOnly?: unknown } | undefined
      try { input = JSON.parse(body) } catch { /* invalid JSON */ }
      const sessionId = input?.sessionId
      if (typeof sessionId !== 'string' || !sessionId || /\s/u.test(sessionId)) return new Response(null, { status: 400 })
      return Response.json({ outcome: await summarize(sessionId as Agent['id'], request.signal, input?.retryOnly === true) }, {
        headers: { 'cache-control': 'no-store' },
      })
    },
  })

  return () => {
    closed = true
    for (const run of runs.values()) releaseTool(run)
    runs.clear()
    pending.clear()
    return Promise.all([offRoute(), offStep(), offTurnEnd()])
  }
}
