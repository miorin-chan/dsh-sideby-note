/**
 * Owner-only host endpoint that produces a concise plain-text note summary for
 * one ordinary session without writing to the note store or the session log.
 *
 * Mounted on `ctx.connection.fetch` below `/api`, so DSH enforces Host/Origin
 * trust, browser authentication, and owner-only principal checks before this
 * handler runs.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionFetchRoute, HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import { MAX_TEXT } from './normalize.js'

/** Exact fetch route below `/api`; keep in sync with the browser half. */
export const SUMMARIZE_PATH = '/api/dsh-sideby-note/summarize'

/** Bounded JSON request body ceiling (`{ sessionId, locale? }`). */
const BODY_LIMIT = 16 * 1024
/** Total character budget for the conversation excerpt passed to the model. */
export const MAX_EXCERPT_CHARS = 12_000
/** Single-message character ceiling inside the bounded excerpt. */
export const MAX_MESSAGE_CHARS = 2_000
/** Default one-shot LLM timeout. */
const DEFAULT_TIMEOUT_MS = 55_000

const SESSION_ID_INVALID_RE = /[\s\p{Cc}]/u

export interface SessionModelChoice {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

export interface ConversationExcerptEntry {
  readonly role: 'user' | 'assistant'
  readonly text: string
}

export interface SummarizeRouteOptions {
  /** Override request timeout in tests. */
  readonly timeoutMs?: number
}

interface InspectableSession {
  readonly header: { readonly origin?: string }
  snapshotEvents(): readonly unknown[]
  deriveMessages(): readonly unknown[]
}

interface SessionQueryLike {
  inspectSession<T>(sessionId: string, read: (session: InspectableSession) => T, signal?: AbortSignal): Promise<T>
}

interface PreparedLlmCallLike {
  readonly config: {
    readonly provider: string
    readonly model: string
    readonly reasoningEffort?: string
    readonly temperature?: number
    readonly maxTokens?: number
    readonly stop?: readonly string[]
  }
  readonly stream: (options: Record<string, unknown>) => AsyncIterable<unknown>
}

interface LlmRuntimeLike {
  readonly prepareCall?: (
    config: { readonly provider: string; readonly model: string; readonly reasoningEffort?: string },
    signal?: AbortSignal,
  ) => Promise<PreparedLlmCallLike>
  readonly stream?: (options: Record<string, unknown>) => AsyncIterable<unknown>
}

interface AgentRegistryLike {
  readonly get?: (sessionId: string) => {
    readonly status?: string
    readonly running?: boolean
    readonly inbox?: { readonly nextTurn: readonly unknown[]; readonly nextStep: readonly unknown[] }
    readonly model?: { current(): SessionModelChoice | undefined }
  } | undefined
}

class SummarizeError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'SummarizeError'
    this.status = status
    this.code = code
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Clamp a note summary to the real `MAX_TEXT` UTF-16 code-unit cap used by
 * `host/normalize.ts`, `host/store-spec.ts`, and `src/client/domain/items.ts`,
 * without splitting a trailing UTF-16 surrogate pair.
 */
export function clampSummaryText(raw: string, maxLength: number = MAX_TEXT): string {
  const normalized = raw.replace(/\r\n?/gu, '\n').replace(/\n{3,}/gu, '\n\n').trim()
  if (!normalized || maxLength <= 0) return ''
  if (normalized.length <= maxLength) return normalized
  let end = maxLength
  const last = normalized.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return normalized.slice(0, Math.max(0, end)).trimEnd()
}

function extractVisibleTextBlocks(content: unknown): string {
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (!isRecord(block)) continue
    if (block.type !== 'text') continue
    if (typeof block.text !== 'string') continue
    if (block.text.trim().length === 0) continue
    parts.push(block.text.trim())
  }
  return parts.join('\n').trim()
}

/**
 * Make the excerpt from the active, projected message surface. The raw log is
 * used only to associate message identities with successfully closed turns.
 */
export function extractCommittedConversation(messages: readonly unknown[], events: readonly unknown[]): ConversationExcerptEntry[] {
  const visible = new Map<string, ConversationExcerptEntry>()
  for (const message of messages) {
    if (!isRecord(message) || typeof message.id !== 'string') continue
    const role = message.role
    if (role !== 'assistant' && (role !== 'user' || !isRecord(message.source) || message.source.kind !== 'user')) continue
    const text = extractVisibleTextBlocks(message.content)
    if (text) visible.set(message.id, { role, text })
  }

  let turn: { number: number; ids: string[]; sawHuman: boolean; sawReply: boolean } | undefined
  const accepted = new Set<string>()
  for (const event of events) {
    if (!isRecord(event) || !isRecord(event.data)) continue
    const data = event.data
    if (event.type === 'turn/start' && typeof data.turn === 'number') {
      turn = { number: data.turn, ids: [], sawHuman: false, sawReply: false }
      continue
    }
    if (event.type === 'session/end-seed') {
      turn = undefined
      continue
    }
    if (!turn) continue
    if (event.type === 'turn/end' && data.turn === turn.number) {
      if (isRecord(data.reason) && data.reason.kind === 'completed' && turn.sawReply) {
        for (const id of turn.ids) accepted.add(id)
      }
      turn = undefined
      continue
    }
    if (event.type === 'user/message' && typeof data.id === 'string' && visible.get(data.id)?.role === 'user') {
      turn.ids.push(data.id)
      turn.sawHuman = true
    } else if (event.type === 'assistant/message' && data.turn === turn.number && data.interrupted !== true
      && isRecord(data.message) && typeof data.message.id === 'string' && visible.get(data.message.id)?.role === 'assistant') {
      if (turn.sawHuman) {
        turn.ids.push(data.message.id)
        turn.sawReply = true
      }
    }
  }
  return [...visible].flatMap(([id, entry]) => accepted.has(id) ? [entry] : [])
}

function truncateExcerptMessage(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  if (maxChars <= 16) return clampSummaryText(text, maxChars)
  const headChars = Math.floor((maxChars - 5) * 0.65)
  const tailChars = Math.max(0, maxChars - 5 - headChars)
  const head = clampSummaryText(text, headChars)
  let tailStart = Math.max(head.length, text.length - tailChars)
  if (tailStart < text.length) {
    const code = text.charCodeAt(tailStart)
    if (code >= 0xdc00 && code <= 0xdfff) tailStart += 1
  }
  const tail = text.slice(tailStart).trimStart()
  return `${head}\n...\n${tail}`.trim()
}

/**
 * Build a bounded chronological excerpt that keeps the opening real user turn
 * (for original context) plus as many recent turns as fit within `maxChars`.
 */
export function buildBoundedExcerpt(
  entries: readonly ConversationExcerptEntry[],
  maxChars: number = MAX_EXCERPT_CHARS,
): string {
  if (entries.length === 0) return ''
  const firstUserIndex = entries.findIndex(entry => entry.role === 'user')
  const marker = '[... earlier messages omitted ...]'
  const formatLine = (entry: ConversationExcerptEntry, limit: number) =>
    `${entry.role === 'user' ? 'User' : 'Assistant'}: ${truncateExcerptMessage(entry.text, limit)}`

  const perMessageLimit = Math.min(MAX_MESSAGE_CHARS, Math.max(120, Math.floor(maxChars / 2)))
  const selectedIndices: number[] = []
  let used = 0

  // Reserve budget for the opening real user message so recent turns cannot crowd out the original topic.
  const firstLine = firstUserIndex >= 0 ? formatLine(entries[firstUserIndex], Math.min(perMessageLimit, Math.floor(maxChars * 0.25))) : ''
  const reservedForFirst = firstLine ? firstLine.length + marker.length + 4 : 0
  const tailBudget = Math.max(Math.floor(maxChars * 0.5), maxChars - reservedForFirst)

  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (index === firstUserIndex && selectedIndices.length > 0 && used + firstLine.length + 2 > maxChars) {
      break
    }
    const line = formatLine(entries[index], perMessageLimit)
    const cost = line.length + (selectedIndices.length > 0 ? 2 : 0)
    if (selectedIndices.length > 0 && used + cost > tailBudget) {
      if (index === firstUserIndex) break
      continue
    }
    if (selectedIndices.length === 0 && cost > maxChars) {
      selectedIndices.push(index)
      used = Math.min(cost, maxChars)
      break
    }
    selectedIndices.push(index)
    used += cost
  }

  selectedIndices.reverse()
  const included = new Set(selectedIndices)
  const parts: string[] = []

  if (firstUserIndex >= 0 && !included.has(firstUserIndex) && firstLine) {
    const remaining = maxChars - used - marker.length - 4
    if (remaining >= 40) {
      parts.push(clampSummaryText(firstLine, remaining))
      parts.push(marker)
    }
  }

  let previousIndex = firstUserIndex >= 0 && !included.has(firstUserIndex) && parts.length > 0
    ? firstUserIndex
    : -1
  for (const index of selectedIndices) {
    if (previousIndex >= 0 && index > previousIndex + 1 && parts[parts.length - 1] !== marker) {
      parts.push(marker)
    }
    const remaining = maxChars - parts.join('\n\n').length - (parts.length > 0 ? 2 : 0)
    if (remaining <= 0) break
    const line = formatLine(entries[index], Math.min(perMessageLimit, remaining))
    parts.push(line.length <= remaining ? line : clampSummaryText(line, remaining))
    previousIndex = index
  }

  const joined = parts.join('\n\n')
  return joined.length <= maxChars ? joined : clampSummaryText(joined, maxChars)
}

function parseModelSelection(value: unknown): SessionModelChoice | null {
  if (!isRecord(value)) return null
  const provider = nonEmptyString(value.provider)
  const model = nonEmptyString(value.model)
  if (!provider || !model) return null
  const reasoningEffort = nonEmptyString(value.reasoningEffort)
  return reasoningEffort === undefined ? { provider, model } : { provider, model, reasoningEffort }
}

function sameModelSelection(left: SessionModelChoice | null, right: SessionModelChoice | null): boolean {
  return left === right || (
    left !== null
    && right !== null
    && left.provider === right.provider
    && left.model === right.model
    && left.reasoningEffort === right.reasoningEffort
  )
}

/**
 * Resolve this session's model route strictly from its own current selection or
 * most recent model usage. Never falls back to another provider.
 */
export function resolveSessionModel(events: readonly unknown[]): SessionModelChoice | null {
  let pending: SessionModelChoice | null = null
  let lastUsed: SessionModelChoice | null = null
  let lastAssistant: SessionModelChoice | null = null

  for (const rawEvent of events) {
    if (!isRecord(rawEvent)) continue
    const data = rawEvent.data
    if (!isRecord(data)) continue

    if (rawEvent.type === 'model/selection') {
      const candidate = parseModelSelection(data)
      if (candidate) pending = candidate
      continue
    }

    if (rawEvent.type === 'request/header' && isRecord(data.header) && isRecord(data.header.config)) {
      const config = data.header.config
      const defaults = isRecord(data.header.adapterDefaults) ? data.header.adapterDefaults : undefined
      const provider = nonEmptyString(config.provider)
      const model = nonEmptyString(config.model)
      if (provider && model) {
        const effort = defaults?.reasoningEffort === true ? undefined : nonEmptyString(config.reasoningEffort)
        lastUsed = effort === undefined ? { provider, model } : { provider, model, reasoningEffort: effort }
        if (sameModelSelection(pending, lastUsed)) pending = null
      }
      continue
    }

    if (rawEvent.type === 'assistant/message' && isRecord(data.message) && isRecord(data.message.source)) {
      const source = data.message.source
      if (source.kind === 'model') {
        const candidate = parseModelSelection(source)
        if (candidate) lastAssistant = { provider: candidate.provider, model: candidate.model }
      }
    }
  }

  return pending ?? lastUsed ?? lastAssistant
}

function foldInboxCountFromEvents(events: readonly unknown[]): number {
  const queues: Record<'next-turn' | 'next-step', unknown[]> = { 'next-turn': [], 'next-step': [] }
  for (const rawEvent of events) {
    if (!isRecord(rawEvent) || rawEvent.type !== 'agent/inbox/spliced' || !isRecord(rawEvent.data)) continue
    const target = rawEvent.data.target
    if (target !== 'next-turn' && target !== 'next-step') continue
    const start = typeof rawEvent.data.start === 'number' && Number.isInteger(rawEvent.data.start) && rawEvent.data.start >= 0
      ? rawEvent.data.start
      : queues[target].length
    const removedCount = typeof rawEvent.data.removedCount === 'number' && Number.isInteger(rawEvent.data.removedCount) && rawEvent.data.removedCount >= 0
      ? rawEvent.data.removedCount
      : 0
    const inserted = Array.isArray(rawEvent.data.inserted) ? rawEvent.data.inserted : []
    queues[target].splice(start, removedCount, ...inserted)
  }
  return queues['next-turn'].length + queues['next-step'].length
}

function hasOpenTurnInEvents(events: readonly unknown[]): boolean {
  let openTurn = false
  for (const rawEvent of events) {
    if (!isRecord(rawEvent)) continue
    if (rawEvent.type === 'session/end-seed') {
      openTurn = false
    } else if (rawEvent.type === 'turn/start') {
      openTurn = true
    } else if (rawEvent.type === 'turn/end') {
      openTurn = false
    }
  }
  return openTurn
}

function readLiveAgent(ctx: Context, sessionId: string) {
  const agents = ctx.get('agents') as AgentRegistryLike | undefined
  return agents?.get?.(sessionId)
}

/** Re-check whether the target session is currently running or has queued work. */
function isSessionBusy(sessionId: string, events: readonly unknown[], ctx: Context): boolean {
  const live = readLiveAgent(ctx, sessionId)
  return live?.status === 'running' || live?.running === true
    || (live?.inbox?.nextTurn.length ?? 0) > 0 || (live?.inbox?.nextStep.length ?? 0) > 0
    || hasOpenTurnInEvents(events) || foldInboxCountFromEvents(events) > 0
}

async function readRequestJson(request: Request, limit: number): Promise<unknown> {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (contentType !== 'application/json') {
    throw new SummarizeError(400, 'SUMMARIZE_BAD_REQUEST', 'content-type must be application/json')
  }
  const lengthHeader = request.headers.get('content-length')
  if (lengthHeader !== null && Number(lengthHeader) > limit) {
    throw new SummarizeError(413, 'SUMMARIZE_TOO_LARGE', 'request body too large')
  }
  const buffer = new Uint8Array(await request.arrayBuffer())
  if (buffer.byteLength > limit) {
    throw new SummarizeError(413, 'SUMMARIZE_TOO_LARGE', 'request body too large')
  }
  if (buffer.byteLength === 0) return {}
  try {
    return JSON.parse(new TextDecoder().decode(buffer))
  } catch {
    throw new SummarizeError(400, 'SUMMARIZE_BAD_REQUEST', 'invalid JSON body')
  }
}

function buildPrompts(excerpt: string, locale?: string): { readonly system: string; readonly user: string } {
  const languageHint = locale
    ? `Write in the language of the conversation (if unclear, use locale "${locale}").`
    : 'Write in the language of the conversation.'
  const system = [
    'You summarize a chat session into a single concise Sideby Note reminder.',
    'Capture the key conclusion, decision, or concrete follow-up from the conversation.',
    `Return plain text only (no markdown headings, no code fences, no surrounding quotes, no preamble) within ${MAX_TEXT} characters.`,
    languageHint,
  ].join(' ')
  const user = `Summarize the following conversation into one short note (at most ${MAX_TEXT} characters):\n\n${excerpt}`
  return { system, user }
}

async function runOneShotSummary(
  llm: LlmRuntimeLike,
  choice: SessionModelChoice,
  excerpt: string,
  locale: string | undefined,
  signal: AbortSignal,
): Promise<string> {
  const { system, user } = buildPrompts(excerpt, locale)
  const messages = [{ role: 'user', content: [{ type: 'text', text: user }] }]

  let stream: AsyncIterable<unknown>
  if (typeof llm.prepareCall === 'function') {
    const prepared = await llm.prepareCall(
      choice.reasoningEffort === undefined
        ? { provider: choice.provider, model: choice.model }
        : { provider: choice.provider, model: choice.model, reasoningEffort: choice.reasoningEffort },
      signal,
    )
    stream = prepared.stream({
      ...prepared.config,
      system,
      messages,
      signal,
    })
  } else if (typeof llm.stream === 'function') {
    stream = llm.stream({
      provider: choice.provider,
      model: choice.model,
      ...(choice.reasoningEffort === undefined ? {} : { reasoningEffort: choice.reasoningEffort }),
      system,
      messages,
      signal,
    })
  } else {
    throw new SummarizeError(503, 'SUMMARIZE_UNAVAILABLE', 'LLM service is unavailable')
  }

  const order: number[] = []
  const seen = new Set<number>()
  const deltas = new Map<number, string>()
  const ended = new Map<number, string>()
  let finishKind: string | undefined
  let finishMessage: string | undefined

  const recordIndex = (index: number) => {
    if (!seen.has(index)) {
      seen.add(index)
      order.push(index)
    }
  }

  for await (const chunk of stream) {
    if (signal.aborted) {
      throw new SummarizeError(499, 'SUMMARIZE_ABORTED', 'summary request was aborted')
    }
    if (!isRecord(chunk)) continue
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
      const index = typeof chunk.index === 'number' ? chunk.index : 0
      recordIndex(index)
      deltas.set(index, `${deltas.get(index) ?? ''}${chunk.text}`)
      continue
    }
    if (chunk.type === 'block-end' && isRecord(chunk.block) && chunk.block.type === 'text' && typeof chunk.block.text === 'string') {
      const index = typeof chunk.index === 'number' ? chunk.index : 0
      recordIndex(index)
      ended.set(index, chunk.block.text)
      continue
    }
    if (chunk.type === 'finish' && isRecord(chunk.reason) && typeof chunk.reason.kind === 'string') {
      finishKind = chunk.reason.kind
      if (isRecord(chunk.reason.failure) && typeof chunk.reason.failure.message === 'string') {
        finishMessage = chunk.reason.failure.message
      }
    }
  }

  if (signal.aborted) {
    throw new SummarizeError(499, 'SUMMARIZE_ABORTED', 'summary request was aborted')
  }
  if (finishKind === 'aborted') {
    throw new SummarizeError(499, 'SUMMARIZE_ABORTED', finishMessage || 'summary generation was aborted')
  }
  if (finishKind === 'error') {
    throw new SummarizeError(502, 'SUMMARIZE_LLM_ERROR', finishMessage || 'summary generation failed')
  }
  if (finishKind !== 'stop') {
    throw new SummarizeError(502, 'SUMMARIZE_INCOMPLETE', 'summary generation ended without completing')
  }

  const assembled = order
    .map(index => ended.get(index) ?? deltas.get(index) ?? '')
    .filter(part => part.trim().length > 0)
    .join('\n')
  const summary = clampSummaryText(assembled, MAX_TEXT)
  if (!summary) {
    throw new SummarizeError(502, 'SUMMARIZE_EMPTY_OUTPUT', 'model returned an empty summary')
  }
  return summary
}

function mapFailure(error: unknown, signal: AbortSignal): SummarizeError {
  if (error instanceof SummarizeError) return error
  if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
    return new SummarizeError(499, 'SUMMARIZE_ABORTED', 'summary request was aborted')
  }
  if (isRecord(error) && typeof error.code === 'string') {
    if (error.code === 'SESSION_QUERY_SESSION_NOT_FOUND') {
      return new SummarizeError(404, 'SUMMARIZE_SESSION_NOT_FOUND', 'session not found')
    }
    if (error.code === 'SESSION_QUERY_ABORTED') {
      return new SummarizeError(499, 'SUMMARIZE_ABORTED', 'summary request was aborted')
    }
    if (error.code === 'NO_ADAPTER') {
      return new SummarizeError(503, 'SUMMARIZE_MODEL_UNAVAILABLE', 'session model provider is unavailable')
    }
  }
  const message = error instanceof Error && error.message ? error.message : 'summary generation failed'
  return new SummarizeError(502, 'SUMMARIZE_LLM_ERROR', message)
}

/** Register the owner-only session-summary endpoint on `ctx.connection.fetch`. */
export function registerSummarizeRoute(
  ctx: Context,
  options: SummarizeRouteOptions = {},
): (() => Promise<void> | void) | undefined {
  const connection = (
    typeof ctx?.get === 'function'
      ? ctx.get('connection')
      : (ctx as unknown as { connection?: unknown })?.connection
  ) as Partial<HostConnectionHandle> | undefined
  if (typeof connection?.fetch?.register !== 'function') return undefined

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const inFlightSessions = new Set<string>()

  const route: ConnectionFetchRoute = {
    path: SUMMARIZE_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request: Request): Promise<Response> {
      if (request.method !== 'POST') {
        return jsonResponse(405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'use POST' })
      }

      const controller = new AbortController()
      const onRequestAbort = () => controller.abort(request.signal.reason)
      if (request.signal.aborted) {
        controller.abort(request.signal.reason)
      } else {
        request.signal.addEventListener('abort', onRequestAbort, { once: true })
      }
      const timer = setTimeout(() => controller.abort(new Error('summarize timeout')), timeoutMs)

      let activeSessionId: string | undefined
      try {
        const body = await readRequestJson(request, BODY_LIMIT)
        if (!isRecord(body)) {
          throw new SummarizeError(400, 'SUMMARIZE_BAD_REQUEST', 'request body must be an object')
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        if (!sessionId || SESSION_ID_INVALID_RE.test(sessionId)) {
          throw new SummarizeError(400, 'SUMMARIZE_BAD_REQUEST', 'sessionId must be a non-empty identifier')
        }
        const locale = typeof body.locale === 'string' && body.locale.trim() && body.locale.length <= 32
          ? body.locale.trim()
          : undefined

        const sessionQuery = (typeof ctx.get === 'function' ? ctx.get('sessionQuery') : undefined) as SessionQueryLike | undefined
        const llm = (typeof ctx.get === 'function' ? ctx.get('llm') : undefined) as LlmRuntimeLike | undefined
        if (
          typeof sessionQuery?.inspectSession !== 'function'
          || (!llm || (typeof llm.prepareCall !== 'function' && typeof llm.stream !== 'function'))
        ) {
          throw new SummarizeError(503, 'SUMMARIZE_UNAVAILABLE', 'session summary services are unavailable')
        }

        if (inFlightSessions.has(sessionId)) {
          throw new SummarizeError(409, 'SUMMARIZE_IN_PROGRESS', 'a summary is already in progress for this session')
        }
        inFlightSessions.add(sessionId)
        activeSessionId = sessionId

        const { excerpt, modelChoice } = await sessionQuery.inspectSession(sessionId, session => {
          if (session.header.origin === 'subagent') {
            throw new SummarizeError(400, 'SUMMARIZE_UNSUPPORTED_SESSION', 'subagent sessions cannot be summarized')
          }
          const events = session.snapshotEvents()
          if (isSessionBusy(sessionId, events, ctx)) {
            throw new SummarizeError(409, 'SUMMARIZE_SESSION_BUSY', 'session is busy')
          }
          const excerpt = buildBoundedExcerpt(extractCommittedConversation(session.deriveMessages(), events))
          if (!excerpt) {
            throw new SummarizeError(400, 'SUMMARIZE_EMPTY_HISTORY', 'session needs at least one completed user and assistant exchange')
          }
          const modelChoice = readLiveAgent(ctx, sessionId)?.model?.current() ?? resolveSessionModel(events)
          if (!modelChoice) {
            throw new SummarizeError(503, 'SUMMARIZE_NO_MODEL', 'session has no model selection to reuse')
          }
          return { excerpt, modelChoice }
        }, controller.signal)

        const summary = await runOneShotSummary(llm, modelChoice, excerpt, locale, controller.signal)
        return jsonResponse(200, { ok: true, summary })
      } catch (error) {
        const failure = mapFailure(error, controller.signal)
        return jsonResponse(failure.status, {
          ok: false,
          code: failure.code,
          message: failure.message,
        })
      } finally {
        clearTimeout(timer)
        request.signal.removeEventListener('abort', onRequestAbort)
        if (activeSessionId !== undefined) inFlightSessions.delete(activeSessionId)
      }
    },
  }

  return connection.fetch.register(route)
}
