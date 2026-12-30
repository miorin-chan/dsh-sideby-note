import type { Context } from '@deepseek-ai/cordis'
import { JSON_BODY_LIMIT } from './http.js'
import type { Note } from './store-spec.js'
import type { Store } from './store.js'
import type { SaveOutcome, SummaryTurn } from './summary-tool.js'
import { workspaceForSession, workspaceMembership } from './workspace-migration.js'

export const SUMMARY_PATH = '/api/dsh-sideby-note/summary'
type Agent = NonNullable<ReturnType<Context['agents']['get']>>
type Outcome = SaveOutcome | 'not-saved' | 'unavailable' | 'busy' | 'retry-pending'

interface SummaryRequest {
  readonly sessionId: Agent['id']
  readonly retryOnly: boolean
  readonly locale: string
  readonly instruction: string
}

interface PendingNote {
  readonly workspaceId: string
  readonly instruction: string
  readonly note: Note & { readonly linkedSessionId: Agent['id'] }
}

function parseRequest(body: string): SummaryRequest | undefined {
  let input: { sessionId?: unknown; retryOnly?: unknown; instruction?: unknown; locale?: unknown } | null
  try { input = JSON.parse(body) } catch { return undefined }
  const sessionId = input?.sessionId
  if (typeof sessionId !== 'string' || !sessionId || /\s/u.test(sessionId)) return undefined
  const instruction = input?.instruction ?? ''
  const { locale = 'en' } = input ?? {}
  if (typeof instruction !== 'string' || typeof locale !== 'string') return undefined
  return { sessionId: sessionId as Agent['id'], retryOnly: input?.retryOnly === true, instruction: instruction.trim(), locale }
}

function busy(agent: Agent): boolean {
  return agent.status !== 'idle' || agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.length > 0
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

export function registerSummary(
  ctx: Pick<Context, 'agents' | 'connection' | 'get' | 'logger' | 'sessionController'>,
  store: Pick<Store, 'ready' | 'insertNote'>,
) {
  // Reserve the session before the first await, including for a save-only retry.
  const running = new Map<Agent['id'], SummaryTurn | undefined>()
  const pending = new Map<Agent['id'], PendingNote>()
  let closed = false

  async function save(entry: PendingNote): Promise<SaveOutcome> {
    try {
      await store.insertNote(entry.workspaceId, entry.note)
      pending.delete(entry.note.linkedSessionId)
      return 'saved'
    } catch {
      return 'retry-save'
    }
  }

  async function summarize({ sessionId, retryOnly, instruction, locale }: SummaryRequest, signal: AbortSignal): Promise<Outcome> {
    if (closed || signal.aborted) return 'unavailable'
    if (running.has(sessionId)) return 'busy'
    running.set(sessionId, undefined)
    try {
      const retry = pending.get(sessionId)
      // The same instruction retries the save. A different one may neither
      // replace the retained summary nor be dropped silently.
      if (retry) return !instruction || instruction === retry.instruction ? await save(retry) : 'retry-pending'
      if (retryOnly) return 'unavailable'
      const membership = workspaceMembership(ctx.get('workspaceRegistry'))
      if (!membership) return 'unavailable'
      const workspaceId = workspaceForSession(membership, sessionId)
      const resolved = await ctx.sessionController.resolveAgent(sessionId)
      if (closed || signal.aborted || !('agent' in resolved)) return 'unavailable'
      const { agent } = resolved
      if (busy(agent)) return 'busy'
      if (agent.session.header.origin === 'subagent' || !hasExchange(agent.session)) return 'unavailable'

      const lastTurn = ctx.agents.turnBoundaryOf(agent.session).lastTurn
      const [{ prepareSummaryTurn }] = await Promise.all([import('./summary-tool.js'), store.ready()])
      // The user may have sent another message or replaced the session while loading.
      if (closed || signal.aborted || ctx.agents.get(sessionId) !== agent) return 'unavailable'
      if (busy(agent) || ctx.agents.turnBoundaryOf(agent.session).lastTurn !== lastTurn) return 'busy'

      const run = prepareSummaryTurn(ctx, agent, lastTurn + 1, instruction, locale, (id, text) => {
        const time = Date.now()
        const note = { id, text, done: false, createdAt: time, updatedAt: time, linkedSessionId: agent.id }
        const entry = { workspaceId, instruction, note }
        pending.set(agent.id, entry)
        return save(entry)
      })
      running.set(sessionId, run)
      return await run.start()
    } catch (error) {
      ctx.logger.warn('Sideby Note summary failed: %s', error)
      return 'unavailable'
    } finally {
      const run = running.get(sessionId)
      running.delete(sessionId)
      await run?.dispose()
    }
  }

  const offRoute = ctx.connection.fetch.register({
    path: SUMMARY_PATH, methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      const body = await request.text()
      if (body.length > JSON_BODY_LIMIT) return new Response(null, { status: 413 })
      const input = parseRequest(body)
      if (!input) return new Response(null, { status: 400 })
      return Response.json({ outcome: await summarize(input, request.signal) }, {
        headers: { 'cache-control': 'no-store' },
      })
    },
  })

  return () => {
    closed = true
    const releases = Array.from(running.values(), run => run?.dispose())
    running.clear()
    pending.clear()
    return Promise.all([offRoute(), ...releases])
  }
}
