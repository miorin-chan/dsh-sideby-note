import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import {
  buildBoundedExcerpt,
  clampSummaryText,
  extractCommittedConversation,
  MAX_EXCERPT_CHARS,
  registerSummarizeRoute,
  resolveSessionModel,
  SUMMARIZE_PATH,
} from '../host/summarize-route.ts'
import { MAX_TEXT } from '../host/normalize.ts'

function jsonRequest(body: unknown, options: { method?: string; contentType?: string; signal?: AbortSignal; rawBody?: string } = {}) {
  const method = options.method ?? 'POST'
  const headers = new Headers()
  if (options.contentType !== '') {
    headers.set('content-type', options.contentType ?? 'application/json')
  }
  const init: RequestInit = {
    method,
    headers,
    signal: options.signal,
  }
  if (method !== 'GET' && method !== 'HEAD') {
    init.body = options.rawBody ?? JSON.stringify(body)
  }
  return new Request(`http://127.0.0.1:53272${SUMMARIZE_PATH}`, init)
}

function userEvent(seq: number, text: string, source: Record<string, unknown> = { kind: 'user' }, extraBlocks: unknown[] = []) {
  return {
    type: 'user/message',
    seq,
    time: seq * 1000,
    data: {
      id: `m-u-${seq}`,
      role: 'user',
      source,
      content: [...(text ? [{ type: 'text', text }] : []), ...extraBlocks],
    },
  }
}

function assistantEvent(
  seq: number,
  blocks: unknown[],
  source: Record<string, unknown> = { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' },
  turn = 1,
) {
  return {
    type: 'assistant/message',
    seq,
    time: seq * 1000,
    data: {
      turn,
      step: 1,
      message: {
        id: `m-a-${seq}`,
        role: 'assistant',
        source,
        content: blocks,
      },
      stream: [],
    },
  }
}

function headerEvent(seq: number, provider: string, model: string, reasoningEffort?: string, adapterDefaults?: Record<string, unknown>) {
  return {
    type: 'request/header',
    seq,
    time: seq * 1000,
    data: {
      reason: 'initial',
      header: {
        config: {
          provider,
          model,
          ...(reasoningEffort ? { reasoningEffort } : {}),
        },
        ...(adapterDefaults ? { adapterDefaults } : {}),
      },
    },
  }
}

function completedRound<T>(events: readonly T[], start = 0, end = events.length + 1, turn = 1) {
  return [
    { type: 'turn/start', seq: start, data: { turn } },
    ...events,
    { type: 'turn/end', seq: end, data: { turn, reason: { kind: 'completed' } } },
  ]
}

function projectedMessages(events: readonly any[]): unknown[] {
  return events.flatMap(event => event.type === 'user/message' ? [event.data]
    : event.type === 'assistant/message' ? [event.data.message] : [])
}

function makeHarness(options: {
  observations?: Record<string, { header?: Record<string, unknown>; events: unknown[]; messages?: unknown[] }>
  agents?: Record<string, { status?: string; inbox?: { nextTurn: unknown[]; nextStep: unknown[] }; model?: { current(): unknown } }>
  llm?: Record<string, unknown>
  sessionQueryMissing?: boolean
  llmMissing?: boolean
  timeoutMs?: number
} = {}) {
  const registeredRoutes = new Map<string, { path: string; methods: readonly string[]; requestBody: string; fetch: (req: Request) => Promise<Response> }>()
  const queriedSessions: string[] = []
  let disposedCount = 0
  let activeObservations = 0

  const sessionQuery = options.sessionQueryMissing
    ? undefined
    : {
        async inspectSession(sessionId: string, read: (session: unknown) => unknown) {
          queriedSessions.push(sessionId)
          const entry = options.observations?.[sessionId]
          if (!entry) throw Object.assign(new Error('not found'), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' })
          activeObservations += 1
          try {
            return read({
              header: entry.header ?? { id: sessionId },
              snapshotEvents: () => entry.events,
              deriveMessages: () => entry.messages ?? projectedMessages(entry.events),
            })
          } finally {
            activeObservations -= 1
            disposedCount += 1
          }
        },
      }

  const prepareCalls: unknown[] = []
  const streamCalls: Record<string, unknown>[] = []
  const defaultLlm = {
    async prepareCall(config: Record<string, unknown>, _signal?: AbortSignal) {
      assert.equal(activeObservations, 0, 'observation lease must be disposed before starting model I/O')
      prepareCalls.push(config)
      return {
        config: Object.freeze({ ...config }),
        async *stream(opts: Record<string, unknown>) {
          streamCalls.push(opts)
          yield { type: 'reasoning-delta', index: 0, text: 'internal chain of thought' }
          yield { type: 'text-delta', index: 1, text: '已确认缓存失效根因，下一步补回归测试' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }

  const connection = {
    fetch: {
      register(route: { path: string; methods: readonly string[]; requestBody: string; fetch: (req: Request) => Promise<Response> }) {
        registeredRoutes.set(route.path, route)
        return async () => { registeredRoutes.delete(route.path) }
      },
    },
  }

  const agents = {
    get: (sessionId: string) => options.agents?.[sessionId],
  }

  const services: Record<string, unknown> = {
    connection,
    sessionQuery,
    llm: options.llmMissing ? undefined : (options.llm ?? defaultLlm),
    agents,
  }

  const ctx = {
    get: (name: string) => services[name],
  } as unknown as Parameters<typeof registerSummarizeRoute>[0]

  const dispose = registerSummarizeRoute(ctx, { timeoutMs: options.timeoutMs })
  const route = registeredRoutes.get(SUMMARIZE_PATH)
  assert.ok(route, 'summarize route must register on ctx.connection.fetch')

  return {
    route,
    dispose,
    queriedSessions,
    prepareCalls,
    streamCalls,
    get disposedCount() { return disposedCount },
    get activeObservations() { return activeObservations },
  }
}

test('owner-only enforcement via DSH HostConnectionService rejects non-owner peers with 403', async t => {
  const rootCtx = new Context()
  t.after(async () => { await rootCtx.fiber?.dispose() })

  const connection = new HostConnectionService(rootCtx, [], {} as never)
  let queried = 0
  let llmCalled = 0
  const pluginCtx = {
    effect: rootCtx.effect.bind(rootCtx),
    get(name: string) {
      if (name === 'connection') return connection
      if (name === 'sessionQuery') {
        return {
          async inspectSession() {
            queried += 1
            throw new Error('should not query for non-owner')
          },
        }
      }
      if (name === 'llm') {
        return {
          async prepareCall() {
            llmCalled += 1
            throw new Error('should not call llm for non-owner')
          },
        }
      }
      return undefined
    },
  } as unknown as Parameters<typeof registerSummarizeRoute>[0]

  const dispose = registerSummarizeRoute(pluginCtx)
  assert.ok(typeof dispose === 'function')
  const shared = connection.createSharedFetchHandler('/api')

  const nonOwnerPeer = { principal: { kind: 'api', id: 'token-1' } } as never
  const denied = await shared.fetch(jsonRequest({ sessionId: 'session-1' }), nonOwnerPeer)
  assert.equal(denied.status, 403)
  assert.equal(queried, 0)
  assert.equal(llmCalled, 0)

  const ownerRes = await shared.fetch(jsonRequest({ sessionId: ' ' }), connection.browserPeer)
  assert.equal(ownerRes.status, 400)
  assert.equal((await ownerRes.json()).code, 'SUMMARIZE_BAD_REQUEST')
  await dispose?.()
})

test('summarizes an ordinary idle session with one-shot read-only call and no tools or session log writes', async () => {
  const events = [
    { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } },
    headerEvent(1, 'deepseek', 'deepseek-chat', 'high', { reasoningEffort: true }),
    userEvent(2, '请帮我查一下打包缓存为什么失效', { kind: 'user' }, [
      { type: 'image', attachment: { id: 'img-1' } },
      { type: 'file', attachment: { id: 'file-1', name: 'secret.txt' } },
    ]),
    userEvent(3, 'injected skill text that must be ignored', { kind: 'skill' }),
    { type: 'tool/call', seq: 4, time: 4, data: { turn: 1, step: 1, callId: 'c1', name: 'read_file', arguments: '{"secret":"tool"}' } },
    { type: 'tool/result', seq: 5, time: 5, data: { turn: 1, step: 1, message: { content: [{ type: 'text', text: 'raw tool output' }] } } },
    assistantEvent(6, [
      { type: 'reasoning', text: 'private reasoning must not leak' },
      { type: 'tool-call', id: 'c1', name: 'read_file', arguments: '{}' },
      { type: 'text', text: '根因是 esbuild 插件路径键未归一化，已定位到构建脚本第 33 行。' },
    ]),
    { type: 'turn/end', seq: 7, time: 7, data: { turn: 1, reason: { kind: 'completed' } } },
  ]
  const removed = completedRound([
    userEvent(10, 'compaction removed this prompt'),
    assistantEvent(11, [{ type: 'text', text: 'compaction removed this answer' }], undefined, 2),
  ], 9, 12, 2)
  const failed = [
    { type: 'turn/start', seq: 13, data: { turn: 3 } },
    userEvent(14, 'failed round prompt'),
    assistantEvent(15, [{ type: 'text', text: 'failed round text' }], undefined, 3),
    { type: 'turn/end', seq: 16, data: { turn: 3, reason: { kind: 'error' } } },
  ]
  const harness = makeHarness({
    agents: {
      'session-1': { model: { current: () => ({ provider: 'openai', model: 'gpt-4.1', reasoningEffort: 'medium' }) } },
    },
    observations: {
      'session-1': {
        events: [...events, ...removed, ...failed],
        messages: projectedMessages([...events, ...failed]),
      },
      'session-other': { events: [userEvent(0, 'other session secret')] },
    },
  })

  const res = await harness.route.fetch(jsonRequest({ sessionId: 'session-1', locale: 'zh' }))
  assert.equal(res.status, 200)
  const payload = await res.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.summary, '已确认缓存失效根因，下一步补回归测试')
  assert.deepEqual(harness.queriedSessions, ['session-1'], 'must only query the requested session')
  assert.equal(harness.disposedCount, 1)
  assert.equal(harness.activeObservations, 0)
  assert.deepEqual(harness.prepareCalls, [{ provider: 'openai', model: 'gpt-4.1', reasoningEffort: 'medium' }], 'prefers current session selection over lastUsed')
  assert.equal(harness.streamCalls.length, 1)
  const call = harness.streamCalls[0]
  assert.equal(call.tools, undefined, 'one-shot summary must not pass tools')
  assert.equal(call.toolHistory, undefined)
  assert.equal(call.sessionId, undefined, 'must not attach to session replay/log')
  const promptText = JSON.stringify(call.messages)
  assert.match(promptText, /请帮我查一下打包缓存为什么失效/)
  assert.match(promptText, /根因是 esbuild 插件路径键未归一化/)
  assert.doesNotMatch(promptText, /injected skill text|raw tool output|private reasoning|secret\.txt|other session secret|compaction removed|failed round/)
})

test('rejects subagent, busy, queued, missing-history, and non-visible-chat sessions', async () => {
  const validRound = [
    { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } },
    headerEvent(1, 'deepseek', 'deepseek-chat'),
    userEvent(2, '你好'),
    assistantEvent(3, [{ type: 'text', text: '你好，有什么可以帮你？' }]),
    { type: 'turn/end', seq: 4, time: 5, data: { turn: 1, reason: { kind: 'completed' } } },
  ]
  const harness = makeHarness({
    agents: {
      'running-agent': { status: 'running' },
      'queued-inbox': { inbox: { nextTurn: [{ id: 'q1' }], nextStep: [] } },
    },
    observations: {
      'subagent-1': { header: { id: 'subagent-1', origin: 'subagent' }, events: validRound },
      'running-agent': { events: validRound },
      'open-turn': { events: validRound.slice(0, 4) },
      'queued-inbox': { events: validRound },
      'failed-only': { events: [...validRound.slice(0, -1), { type: 'turn/end', data: { turn: 1, reason: { kind: 'error' } } }] },
      'aborted-only': { events: [...validRound.slice(0, -1), { type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted' } } }] },
      'fully-compacted': { events: validRound, messages: [] },
      'empty-log': { events: [] },
      'user-only': { events: [headerEvent(0, 'deepseek', 'deepseek-chat'), userEvent(1, 'hello')] },
      'synthetic-only': {
        events: [
          headerEvent(0, 'deepseek', 'deepseek-chat'),
          userEvent(1, 'compacted summary', { kind: 'compaction' }),
          assistantEvent(2, [{ type: 'text', text: 'ok' }]),
        ],
      },
      'reasoning-tool-only': {
        events: [
          headerEvent(0, 'deepseek', 'deepseek-chat'),
          userEvent(1, 'run check'),
          assistantEvent(2, [
            { type: 'reasoning', text: 'thinking...' },
            { type: 'tool-call', id: 'c1', name: 'bash', arguments: '{}' },
          ]),
        ],
      },
      'attachment-only-user': {
        events: [
          headerEvent(0, 'deepseek', 'deepseek-chat'),
          userEvent(1, '', { kind: 'user' }, [{ type: 'image', attachment: { id: 'img-1' } }]),
          assistantEvent(2, [{ type: 'text', text: '看到图片了' }]),
        ],
      },
      'no-model': {
        events: completedRound([
          userEvent(1, 'hi'),
          assistantEvent(2, [{ type: 'text', text: 'hello' }], { kind: 'other' }),
        ]),
      },
    },
  })

  const cases: Array<[string, number, string]> = [
    ['missing-session', 404, 'SUMMARIZE_SESSION_NOT_FOUND'],
    ['subagent-1', 400, 'SUMMARIZE_UNSUPPORTED_SESSION'],
    ['running-agent', 409, 'SUMMARIZE_SESSION_BUSY'],
    ['open-turn', 409, 'SUMMARIZE_SESSION_BUSY'],
    ['queued-inbox', 409, 'SUMMARIZE_SESSION_BUSY'],
    ['failed-only', 400, 'SUMMARIZE_EMPTY_HISTORY'],
    ['aborted-only', 400, 'SUMMARIZE_EMPTY_HISTORY'],
    ['fully-compacted', 400, 'SUMMARIZE_EMPTY_HISTORY'],
    ['empty-log', 400, 'SUMMARIZE_EMPTY_HISTORY'],
    ['user-only', 400, 'SUMMARIZE_EMPTY_HISTORY'],
    ['synthetic-only', 400, 'SUMMARIZE_EMPTY_HISTORY'],
    ['reasoning-tool-only', 400, 'SUMMARIZE_EMPTY_HISTORY'],
    ['attachment-only-user', 400, 'SUMMARIZE_EMPTY_HISTORY'],
    ['no-model', 503, 'SUMMARIZE_NO_MODEL'],
  ]

  for (const [sessionId, expectedStatus, expectedCode] of cases) {
    const res = await harness.route.fetch(jsonRequest({ sessionId }))
    assert.equal(res.status, expectedStatus, `${sessionId} status`)
    const body = await res.json()
    assert.equal(body.ok, false)
    assert.equal(body.code, expectedCode, `${sessionId} code`)
  }
  assert.equal(harness.prepareCalls.length, 0, 'rejected requests must never invoke LLM')
})

test('never silently switches provider when session provider adapter is unavailable', async () => {
  const attemptedProviders: string[] = []
  const harness = makeHarness({
    observations: {
      'session-1': {
        events: completedRound([
          headerEvent(0, 'removed-provider', 'custom-model'),
          userEvent(1, 'hello'),
          assistantEvent(2, [{ type: 'text', text: 'world' }]),
        ]),
      },
    },
    llm: {
      async prepareCall(config: { provider: string }) {
        attemptedProviders.push(config.provider)
        throw Object.assign(new Error('adapter missing'), { code: 'NO_ADAPTER' })
      },
    },
  })

  const res = await harness.route.fetch(jsonRequest({ sessionId: 'session-1' }))
  assert.equal(res.status, 503)
  assert.equal((await res.json()).code, 'SUMMARIZE_MODEL_UNAVAILABLE')
  assert.deepEqual(attemptedProviders, ['removed-provider'])
})

test('rejects error, aborted, incomplete, and empty model outputs, and clamps to real MAX_TEXT without splitting surrogates', async () => {
  const validEvents = completedRound([
    headerEvent(0, 'deepseek', 'deepseek-chat'),
    userEvent(1, 'hello'),
    assistantEvent(2, [{ type: 'text', text: 'world' }]),
  ])

  const outcomes: Array<[string, unknown[], number, string]> = [
    ['error finish', [{ type: 'text-delta', index: 0, text: 'partial' }, { type: 'finish', reason: { kind: 'error', failure: { message: 'boom', code: 'UPSTREAM' } } }], 502, 'SUMMARIZE_LLM_ERROR'],
    ['aborted finish', [{ type: 'text-delta', index: 0, text: 'partial' }, { type: 'finish', reason: { kind: 'aborted', failure: { message: 'cancelled', code: 'ABORTED' } } }], 499, 'SUMMARIZE_ABORTED'],
    ['max-tokens incomplete', [{ type: 'text-delta', index: 0, text: 'cut off' }, { type: 'finish', reason: { kind: 'max-tokens' } }], 502, 'SUMMARIZE_INCOMPLETE'],
    ['missing finish chunk', [{ type: 'text-delta', index: 0, text: 'dangling' }], 502, 'SUMMARIZE_INCOMPLETE'],
    ['empty text', [{ type: 'reasoning-delta', index: 0, text: 'only thinking' }, { type: 'text-delta', index: 1, text: '   \n ' }, { type: 'finish', reason: { kind: 'stop' } }], 502, 'SUMMARIZE_EMPTY_OUTPUT'],
  ]

  for (const [label, chunks, status, code] of outcomes) {
    const harness = makeHarness({
      observations: { 's1': { events: validEvents } },
      llm: {
        async prepareCall(config: Record<string, unknown>) {
          return {
            config,
            async *stream() {
              for (const chunk of chunks) yield chunk
            },
          }
        },
      },
    })
    const res = await harness.route.fetch(jsonRequest({ sessionId: 's1' }))
    assert.equal(res.status, status, label)
    assert.equal((await res.json()).code, code, label)
  }

  // Surrogate pair boundary: 279 BMP chars + 1 emoji (2 UTF-16 code units = 281 total)
  const overSurrogate = `${'字'.repeat(MAX_TEXT - 1)}😀`
  const clamped = clampSummaryText(overSurrogate, MAX_TEXT)
  assert.equal(clamped.length, MAX_TEXT - 1)
  assert.equal(clamped, '字'.repeat(MAX_TEXT - 1))
  assert.equal(clampSummaryText('a'.repeat(MAX_TEXT + 50), MAX_TEXT).length, MAX_TEXT)
})

test('blocks concurrent host summarize calls for the same session through inspectSession', async () => {
  const gate = Promise.withResolvers<void>()
  let calls = 0
  const validEvents = completedRound([
    headerEvent(0, 'deepseek', 'deepseek-chat'),
    userEvent(1, 'question'),
    assistantEvent(2, [{ type: 'text', text: 'answer' }]),
  ])
  const harness = makeHarness({
    observations: { 's1': { events: validEvents } },
    llm: {
      async prepareCall(config: Record<string, unknown>) {
        calls += 1
        return {
          config,
          async *stream() {
            await gate.promise
            yield { type: 'text-delta', index: 0, text: '单次总结结果' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  })

  const first = harness.route.fetch(jsonRequest({ sessionId: 's1' }))
  await new Promise(resolve => setTimeout(resolve, 10))
  const second = await harness.route.fetch(jsonRequest({ sessionId: 's1' }))
  assert.equal(second.status, 409)
  assert.equal((await second.json()).code, 'SUMMARIZE_IN_PROGRESS')

  gate.resolve()
  const firstRes = await first
  assert.equal(firstRes.status, 200)
  assert.equal((await firstRes.json()).summary, '单次总结结果')
  assert.equal(calls, 1)
})

test('excerpt bounding preserves opening user message plus recent turns within budget', () => {
  const events = Array.from({ length: 20 }, (_, i) => completedRound([
    userEvent(i * 4 + 1, `Turn ${i} user: ${'u'.repeat(800)}`),
    assistantEvent(i * 4 + 2, [{ type: 'text', text: `Turn ${i} assistant: ${'a'.repeat(800)}` }], undefined, i + 1),
  ], i * 4, i * 4 + 3, i + 1)).flat()
  const excerpt = buildBoundedExcerpt(extractCommittedConversation(projectedMessages(events), events), MAX_EXCERPT_CHARS)
  assert.ok(excerpt.length <= MAX_EXCERPT_CHARS)
  assert.match(excerpt, /Turn 0 user:/)
  assert.match(excerpt, /Turn 19 assistant:/)
  assert.match(excerpt, /\[\.\.\. earlier messages omitted \.\.\.\]/)

  const model = resolveSessionModel([
    headerEvent(0, 'deepseek', 'deepseek-chat', 'high', { reasoningEffort: true }),
    { type: 'model/selection', seq: 1, time: 2, data: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' } },
  ])
  assert.deepEqual(model, { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' })
})

test('validates HTTP method, content-type, body size, missing services, and client abort', async () => {
  const harness = makeHarness({
    observations: {
      's1': {
        events: completedRound([
          headerEvent(0, 'deepseek', 'deepseek-chat'),
          userEvent(1, 'hi'),
          assistantEvent(2, [{ type: 'text', text: 'hello' }]),
        ]),
      },
    },
  })

  assert.equal((await harness.route.fetch(jsonRequest(undefined, { method: 'GET' }))).status, 405)
  assert.equal((await harness.route.fetch(jsonRequest({ sessionId: 's1' }, { contentType: 'text/plain' }))).status, 400)
  assert.equal((await harness.route.fetch(jsonRequest(undefined, { rawBody: '{bad json' }))).status, 400)
  assert.equal((await harness.route.fetch(jsonRequest({ sessionId: 'x'.repeat(20_000) }))).status, 413)

  const unavailable = makeHarness({ llmMissing: true })
  const unavailRes = await unavailable.route.fetch(jsonRequest({ sessionId: 's1' }))
  assert.equal(unavailRes.status, 503)
  assert.equal((await unavailRes.json()).code, 'SUMMARIZE_UNAVAILABLE')

  const abortController = new AbortController()
  const abortable = makeHarness({
    observations: {
      's1': {
        events: completedRound([
          headerEvent(0, 'deepseek', 'deepseek-chat'),
          userEvent(1, 'hi'),
          assistantEvent(2, [{ type: 'text', text: 'hello' }]),
        ]),
      },
    },
    llm: {
      async prepareCall(config: Record<string, unknown>) {
        return {
          config,
          async *stream({ signal }: { signal: AbortSignal }) {
            yield { type: 'text-delta', index: 0, text: 'halfway' }
            abortController.abort(new Error('client cancelled'))
            if (signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
          },
        }
      },
    },
  })
  const abortRes = await abortable.route.fetch(jsonRequest({ sessionId: 's1' }, { signal: abortController.signal }))
  assert.equal(abortRes.status, 499)
  assert.equal((await abortRes.json()).code, 'SUMMARIZE_ABORTED')
})
