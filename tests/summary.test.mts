import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { extname } from 'node:path'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import { createStore } from '../host/store.js'
import { fakeCtx, fakeDomain } from './fake-store.mts'

const startupImports = new Set<string>()
const hooks = registerHooks({ resolve(specifier, context, next) {
  startupImports.add(specifier)
  return next(specifier, context)
} })
await import('../index.js')
const { registerSummary, SUMMARY_PATH } = await import('../host/summary.js')
hooks.deregister()

function fixture({ beforeReady = async () => {}, failRegistration = false, userSource = { kind: 'user' } } = {}) {
  let workspace = 'original'
  let open = false
  let turn = 1
  let completed = true
  let delivered: any
  let idle = Promise.withResolvers<void>()
  let started = Promise.withResolvers<void>()
  let follows = 0
  let ends = 0
  let attempt = 0
  let fail = false
  let tool: any, source: any
  let registered = false
  let registrations = 0
  const connection = new HostConnectionService(new Context(), ['localhost'], {} as never)
  const gateway = connection.createSharedFetchHandler('/api')
  const store = createStore(fakeCtx(fakeDomain()))
  const session = {
    header: {},
    snapshotEvents: () => [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: userSource, content: [{ type: 'text', text: 'question' }] } },
      { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: 'answer' }] } } },
      { type: 'turn/end', data: { turn: 1, reason: { kind: completed ? 'completed' : 'error' } } },
    ],
  }
  const ctx = new Context()
  ctx.provide('tools', { include(registry: any) {
    assert.equal(registered, false)
    registrations++
    if (failRegistration) throw new Error('registration failed')
    registered = true
    source = registry
    tool = registry.getAll()[0]
    assert.ok(tool !== undefined)
    return () => { assert.equal(registered, true); registered = false }
  } })
  const agent = {
    id: 'session-1', session, status: 'idle', inbox: { nextTurn: [], nextStep: [] }, ctx,
    followup(message) {
      assert.equal(registered, true, 'tools are resolved before the pre-step hook')
      follows++
      delivered = message
      started.resolve()
    },
    whenIdle: () => idle.promise,
  }
  const host = {
    connection,
    agents: { get: () => agent, turnBoundaryOf: () => ({ lastTurn: turn, openTurnStartSeq: open ? 1 : null }) },
    sessionController: { resolveAgent: async () => ({ agent }) },
    tools: {
      register() { assert.fail('summary tools must never be registered globally') },
      include() { assert.fail('summary tools must never be included globally') },
    },
    on(event) { assert.fail(`summary must not listen globally for ${event}`) },
    get: () => ({ list: () => [{ id: workspace, sessionIds: [agent.id] }] }),
    logger: { warn: () => {} },
  }
  const dispose = registerSummary(host as never, {
    ready: async () => { await beforeReady(); await store.ready() },
    async insertNote(key, note) {
      attempt++
      await store.insertNote(key, note)
      if (fail) throw new Error('committed, but durability acknowledgment was lost')
    },
  })
  const makeRequest = (retryOnly = false) => new Request(`http://localhost${SUMMARY_PATH}`, {
    method: 'POST', body: JSON.stringify({ sessionId: agent.id, retryOnly }),
  })
  const post = (body: unknown) => gateway.fetch(new Request(`http://localhost${SUMMARY_PATH}`, {
    method: 'POST', body: JSON.stringify(body),
  }), connection.browserPeer)
  const ask = async (instruction: unknown, retryOnly = false, locale = 'zh') =>
    (await post({ sessionId: agent.id, instruction, retryOnly, locale })).json()
  const request = async (retryOnly = false) => (await gateway.fetch(makeRequest(retryOnly), connection.browserPeer)).json()
  const guest = () => gateway.fetch(makeRequest(), { principal: { kind: 'guest' } } as never)
  const invoke = (subject = agent, text = '修复订单 CSV 乱码', admitted: boolean = true) => tool.execute({ text }, {
    agent: subject, toolStep: admitted ? {} : undefined, signal: new AbortController().signal, concludeTurn: () => { ends++ },
  })
  const enter = async (messages, admitted = messages) => ctx.waterfall('agent/pre-step', { agent, turn, messages },
    async () => ({ kind: 'enter', messages: admitted }))
  return { agent, store, request, post, ask, guest, invoke, enter, dispose,
    listeners: () => [
      ctx.events.dispatch('waterfall', ['agent/pre-step']).length,
      ctx.events.dispatch('emit', ['session/event']).length,
    ],
    available: (subject = agent) => registered && source.get(tool.name, subject) === tool && source.getAll(subject).length === 1,
    registered: () => registered, registrations: () => registrations,
    started: () => started.promise, delivered: () => delivered, tool: () => tool,
    counts: () => ({ follows, ends, attempt }),
    open: (id: number) => { turn = id; open = true },
    endTurn: () => { open = false; ctx.emit('session/event', session, { type: 'turn/end', data: { turn } }) },
    settle: () => { open = false; idle.resolve(); idle = Promise.withResolvers<void>(); started = Promise.withResolvers<void>() },
    workspace: value => { workspace = value }, fail: value => { fail = value }, history: value => { completed = value },
  }
}

test('startup and ineligible requests leave the summary tool unloaded', async t => {
  assert.equal(startupImports.has('zod'), false, 'plugin startup must not pull in the schema library')
  assert.equal(startupImports.has('./summary-tool.js'), false)
  assert.equal(startupImports.has('./summary-prompt.js'), false)
  const f = fixture()
  t.after(f.dispose)
  const loads: string[] = []
  const probe = registerHooks({ load(url, context, next) {
    if (url.endsWith('/host/summary-tool.js')) loads.push(url)
    return next(url, context)
  } })
  t.after(() => probe.deregister())
  assert.deepEqual(f.listeners(), [0, 0])
  assert.deepEqual(await f.request(true), { outcome: 'unavailable' })
  f.agent.status = 'running'
  assert.deepEqual(await f.request(), { outcome: 'busy' })
  f.agent.status = 'idle'
  f.history(false)
  assert.deepEqual(await f.request(), { outcome: 'unavailable' })
  assert.equal(f.registrations(), 0)
  assert.equal(loads.length, 0)

  f.history(true)
  for (const turn of [2, 3]) {
    const valid = f.request()
    await f.started()
    assert.equal(loads.length, 1, 'reuse the loaded module across turns')
    assert.deepEqual(f.listeners(), [1, 1])
    f.open(turn)
    assert.equal(f.available(), true)
    f.endTurn()
    assert.deepEqual(f.listeners(), [0, 0])
    assert.equal(f.registered(), false)
    f.settle()
    assert.deepEqual(await valid, { outcome: 'not-saved' })
  }
})

for (const state of ['running', 'completed', 'unloaded'] as const) {
  test(`a late summary cannot start after the runtime changed during preparation (${state})`, async t => {
    const preparing = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const f = fixture({ beforeReady: () => { preparing.resolve(); return resume.promise } })
    t.after(f.dispose)
    const request = f.request()
    await preparing.promise
    assert.deepEqual(f.listeners(), [0, 0])
    assert.deepEqual(await f.request(), { outcome: 'busy' }, 'a double click shares the reservation')
    if (state === 'running') f.agent.status = 'running'
    if (state === 'completed') { f.open(2); f.endTurn() }
    if (state === 'unloaded') await f.dispose()
    resume.resolve()
    assert.deepEqual(await request, { outcome: state === 'unloaded' ? 'unavailable' : 'busy' })
    assert.equal(f.registrations(), 0)
    assert.deepEqual(f.counts(), { follows: 0, ends: 0, attempt: 0 })
  })
}

test('failed tool registration rolls back the temporary listeners', async t => {
  const f = fixture({ failRegistration: true })
  t.after(f.dispose)
  assert.deepEqual(await f.request(), { outcome: 'unavailable' })
  assert.equal(f.registrations(), 1)
  assert.deepEqual(f.listeners(), [0, 0])
  assert.deepEqual(f.counts(), { follows: 0, ends: 0, attempt: 0 })
})

test('the summary request asks for a standalone topic and keeps the note capacity separate', async t => {
  const f = fixture()
  t.after(f.dispose)
  const request = f.request()
  await f.started()
  const prompt = f.delivered().content[0].text
  assert.deepEqual(f.delivered().source, {
    kind: 'sideby-note-summary',
    form: 'notice',
    summary: 'Summarize conversation to Sideby Note',
  })
  assert.notEqual(f.delivered().source.kind, 'user', 'summary wake must stay a collapsed non-human trigger')
  assert.match(prompt, /whole conversation/)
  assert.match(prompt, /before this request/)
  assert.match(prompt, /no text reply/)
  assert.doesNotMatch(prompt, /280|user_request/)
  assert.match(f.tool().description, /topic/i)
  assert.match(f.tool().parameters.properties.text.description, /title/i)
  assert.equal(f.tool().parameters.properties.text.maxLength, 280)

  f.open(2)
  await f.enter([f.delivered()])
  const title = '修复订单 CSV 在 Windows 版 Excel 中的乱码'
  const saved = await f.invoke(f.agent, title)
  assert.equal(saved, 'Saved to Sideby Note.')
  assert.deepEqual(f.tool().output.presentationMeta({ text: title }, saved), { text: title, outcome: 'saved' })
  assert.deepEqual(
    f.tool().output.presentationMeta({ text: title }, 'Not saved. The summary was retained for the user to retry saving without generating again.'),
    { text: title, outcome: 'retry-save' },
  )
  assert.deepEqual(f.tool().output.presentationMeta({ text: '   ' }, saved), { outcome: 'saved' })
  f.settle()
  assert.deepEqual(await request, { outcome: 'saved' })
  assert.deepEqual(f.listeners(), [0, 0], 'idle cleanup also covers a missing turn-end event')
  assert.equal((await f.store.snapshot()).data.workspaces.original.items[0].text, title)
})

test('each summary uses the current interface language and preserves the requested title language', async t => {
  const f = fixture()
  t.after(f.dispose)
  for (const [locale, topic, language, silence] of [
    ['zh-Hans', '持续关注的主题', '用户主要使用的语言', '不输出任何文字回复'],
    ['ja', '会話全体', '主に使っていた言語', '文章で返信しない'],
    ['de', 'gesamte Gespräch', 'überwiegend verwendet', 'keine Textantwort'],
    ['es', 'toda la conversación', 'idioma que más', 'sin responder por escrito'],
    ['fr', 'ensemble de la conversation', 'langue la plus utilisée', 'sans répondre par écrit'],
    ['PT-BR', 'toda a conversa', 'idioma mais usado', 'sem responder por escrito'],
    ['ru', 'весь разговор', 'чаще всего', 'без текстового ответа'],
    ['en', 'whole conversation', 'language the user used most', 'no text reply'],
    ['constructor', 'whole conversation', 'language the user used most', 'no text reply'],
  ]) {
    const instruction = '用日语写'
    const pending = f.ask(instruction, false, locale)
    await f.started()
    const prompt = f.delivered().content[0].text
    for (const part of [topic, language, `\n${instruction}\n`, '280', 'save_sideby_summary', 'text', silence]) {
      assert.ok(prompt.includes(part), `${locale} missing ${part}`)
    }
    assert.ok(prompt.indexOf(instruction) < prompt.indexOf(silence))
    f.settle()
    assert.deepEqual(await pending, { outcome: 'not-saved' })
  }
})

test('an instruction overrides the default style for one note but never the fixed rules', async t => {
  const f = fixture()
  t.after(f.dispose)
  const instruction = '带上结论\n和下一步'
  const request = f.ask(`  ${instruction} `)
  await f.started()
  const { content: [{ text: prompt }], source } = f.delivered()
  const order = ['中文尽量在 20 字以内', '以用户要求为准', `<user_request>\n${instruction}\n</user_request>`, '最多 280 字符', '不执行其他任务']
    .map(part => prompt.indexOf(part))
  assert.ok(order.every((at, index) => at > (order[index - 1] ?? -1)), `unexpected prompt order ${order}`)
  assert.deepEqual(source, {
    kind: 'sideby-note-summary',
    form: 'notice',
    summary: '总结至边记部：带上结论 和下一步',
  })
  assert.doesNotMatch(f.tool().parameters.properties.text.description, /title/i)
  assert.equal(f.tool().parameters.properties.text.maxLength, 280)
  f.open(2)
  await f.enter([f.delivered()])
  assert.equal(await f.invoke(f.agent, '已改用 UTF-8 BOM\n下一步：回归测试'), 'Saved to Sideby Note.')
  f.endTurn()
  f.settle()
  assert.deepEqual(await request, { outcome: 'saved' })
  assert.equal((await f.store.snapshot()).data.workspaces.original.items[0].text, '已改用 UTF-8 BOM\n下一步：回归测试')

  const plain = f.request()
  await f.started()
  assert.doesNotMatch(f.delivered().content[0].text, /带上结论|user_request|280/)
  assert.match(f.tool().parameters.properties.text.description, /title/i)
  f.settle()
  assert.deepEqual(await plain, { outcome: 'not-saved' })
})

test('the host accepts instructions of any length and rejects malformed requests before waking the model', async t => {
  const f = fixture()
  t.after(f.dispose)
  const sessionId = f.agent.id
  f.history(false) // A missed validation returns unavailable instead of waiting for a model turn.
  for (const [body, status] of [
    [{ sessionId, instruction: 1 }, 400],
    [{ sessionId, locale: ['zh'] }, 400],
    [{ sessionId, instruction: ['用英文'] }, 400],
    [{ instruction: '用英文' }, 400],
    [null, 400],
    [{ sessionId, instruction: 'x'.repeat(2 * 1024 * 1024) }, 413],
  ] as const) assert.equal((await f.post(body)).status, status, JSON.stringify(body)?.slice(0, 60))
  assert.deepEqual(f.counts(), { follows: 0, ends: 0, attempt: 0 })

  f.history(true)
  for (const instruction of ['长'.repeat(5000), '\u0001'.repeat(500), '😀'.repeat(250)]) {
    const request = f.ask(instruction)
    await f.started()
    assert.ok(f.delivered().content[0].text.includes(instruction))
    const { summary } = f.delivered().source
    assert.ok(summary.length <= 120 && summary.endsWith('…') && summary.isWellFormed())
    f.settle()
    assert.deepEqual(await request, { outcome: 'not-saved' })
  }
  const blank = f.ask(' \n ')
  await f.started()
  assert.doesNotMatch(f.delivered().content[0].text, /user_request/)
  f.settle()
  assert.deepEqual(await blank, { outcome: 'not-saved' })
})

test('a retained summary is saved for the same or no instruction and never replaced by a different one', async t => {
  const f = fixture()
  t.after(f.dispose)
  assert.deepEqual(await f.ask('用英文', true), { outcome: 'unavailable' }, 'an expired retry can never generate anew')
  const ids: string[] = []
  for (const [turn, retry] of [[2, '用英文'], [3, '']] as const) {
    f.fail(true)
    const first = f.ask('用英文')
    await f.started()
    ids.push(f.delivered().id)
    f.open(turn)
    await f.enter([f.delivered()])
    await f.invoke()
    f.endTurn()
    f.settle()
    assert.deepEqual(await first, { outcome: 'retry-save' })
    f.fail(false)
    const { follows, attempt } = f.counts()
    assert.deepEqual(await f.ask('用中文'), { outcome: 'retry-pending' })
    assert.equal(f.counts().attempt, attempt)
    assert.deepEqual(await f.ask(retry, false, 'de'), { outcome: 'saved' })
    assert.equal(f.counts().follows, follows, 'retrying a save never wakes the model')
    assert.deepEqual((await f.store.snapshot()).data.workspaces.original.items.map(note => note.id).sort(), [...ids].sort())
  }
  const next = f.ask('用中文')
  await f.started()
  assert.equal(f.counts().follows, 3)
  f.settle()
  assert.deepEqual(await next, { outcome: 'not-saved' })
})

test('only the exact admitted original agent and turn can save and conclude', async t => {
  const f = fixture()
  t.after(f.dispose)
  assert.equal((await f.guest()).status, 403)
  assert.deepEqual(await f.request(true), { outcome: 'unavailable' }, 'an expired retry can never generate anew')
  assert.equal(f.registrations(), 0)
  assert.equal(f.available(), false)
  const outcome = f.request()
  await f.started()
  assert.equal(f.delivered().role, 'user')
  assert.match(f.delivered().content[0].text, /save_sideby_summary/)
  assert.deepEqual(await f.request(), { outcome: 'busy' })
  assert.equal(f.registrations(), 1)
  assert.equal(f.available(), false, 'registration alone does not expose the schema')
  f.open(2)
  assert.equal(f.available(), true, 'the first summary step resolves tools before admitting its messages')
  assert.equal(f.available({ ...f.agent, id: 'session-2' }), false)
  await f.enter([{ id: 'not-the-request' }])
  await assert.rejects(f.invoke(), /No authorized/)
  await f.enter([f.delivered()], [])
  await assert.rejects(f.invoke(), /No authorized/)
  await f.enter([f.delivered()])
  const replacement = { ...f.agent }
  assert.equal(f.available(replacement), false)
  await assert.rejects(f.invoke(replacement), /No authorized/)
  await assert.rejects(f.invoke(f.agent, 'valid', false), /No authorized/)
  await assert.rejects(f.invoke(f.agent, '  '))
  f.open(3)
  assert.equal(f.available(), false)
  await assert.rejects(f.invoke(), /No authorized/)
  f.open(2)
  f.workspace('moved-after-click')
  assert.equal(await f.invoke(), 'Saved to Sideby Note.')
  assert.equal(f.available(), false, 'subsequent steps do not receive the tool after a save attempt')
  assert.equal(await f.invoke(f.agent, 'a second result'), 'Saved to Sideby Note.')
  f.endTurn()
  assert.equal(f.registered(), false, 'unregister at turn end without waiting for the agent to go idle')
  f.open(3)
  assert.equal(f.available(), false)
  f.settle()
  assert.deepEqual(await outcome, { outcome: 'saved' })
  assert.equal(f.available(), false)
  await assert.rejects(f.invoke(), /No authorized/)
  const snapshot = await f.store.snapshot()
  assert.deepEqual(Object.keys(snapshot.data.workspaces), ['original'])
  assert.deepEqual(snapshot.data.workspaces.original.items.map(({ text, done, linkedSessionId }) => ({ text, done, linkedSessionId })),
    [{ text: '修复订单 CSV 乱码', done: false, linkedSessionId: f.agent.id }])
  assert.deepEqual(f.counts(), { follows: 1, ends: 2, attempt: 1 })
})

test('a failed save including a lost commit acknowledgment retries without generating', async t => {
  const f = fixture()
  t.after(f.dispose)
  f.fail(true)
  const request = f.request()
  await f.started()
  const id = f.delivered().id
  f.open(2)
  await f.enter([f.delivered()])
  assert.match(await f.invoke(), /Not saved/)
  f.settle()
  assert.deepEqual(await request, { outcome: 'retry-save' })
  f.workspace('not-the-target')
  f.fail(false)
  assert.deepEqual(await f.request(true), { outcome: 'saved' })
  assert.equal(f.registrations(), 1, 'a persistence-only retry never registers a model tool')
  assert.equal(f.registered(), false)
  assert.deepEqual(f.listeners(), [0, 0])
  assert.deepEqual(f.counts(), { follows: 1, ends: 1, attempt: 2 })
  const { data } = await f.store.snapshot()
  assert.deepEqual(Object.keys(data.workspaces), ['original'])
  assert.deepEqual(data.workspaces.original.items.map(note => [note.id, note.text]), [[id, '修复订单 CSV 乱码']])
})

test('plain assistant output is not mistaken for a saved note, and failed history cannot start', async t => {
  const f = fixture()
  t.after(f.dispose)
  const request = f.request()
  await f.started()
  f.open(2)
  await f.enter([f.delivered()])
  f.settle()
  assert.deepEqual(await request, { outcome: 'not-saved' })
  f.history(false)
  assert.deepEqual(await f.request(), { outcome: 'unavailable' })
  assert.deepEqual(f.counts(), { follows: 1, ends: 0, attempt: 0 })
})

test('a session with only non-human summary trigger messages is not treated as a human exchange', async t => {
  const f = fixture({
    userSource: {
      kind: 'sideby-note-summary',
      form: 'notice',
      summary: 'Summarize conversation to Sideby Note',
    },
  })
  t.after(f.dispose)
  assert.deepEqual(await f.request(), { outcome: 'unavailable' })
  assert.equal(f.registrations(), 0)
  assert.deepEqual(f.counts(), { follows: 0, ends: 0, attempt: 0 })
})

test('unloading the plugin revokes the active summary tool', async () => {
  const f = fixture()
  const request = f.request()
  await f.started()
  f.open(2)
  await f.enter([f.delivered()])
  assert.equal(f.available(), true)
  await f.dispose()
  assert.equal(f.registered(), false)
  assert.deepEqual(f.listeners(), [0, 0])
  await assert.rejects(f.invoke(), /No authorized/)
  f.settle()
  assert.deepEqual(await request, { outcome: 'not-saved' })
  assert.deepEqual(f.counts(), { follows: 1, ends: 0, attempt: 0 })
})

test('createSummaryRequest prefers globalThis.__DSH_TRANSPORT__.fetch over globalThis.fetch', async t => {
  const clientSource = new URL('../src/client/', import.meta.url).href
  const resolver = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.startsWith(clientSource) && /^\.{1,2}\//.test(specifier) && !extname(specifier)) {
        return next(`${specifier}.ts`, context)
      }
      return next(specifier, context)
    },
  })
  let createSummaryRequest: typeof import('../src/client/ui/summaryRequest.ts').createSummaryRequest
  try {
    ;({ createSummaryRequest } = await import('../src/client/ui/summaryRequest.ts'))
  } finally {
    resolver.deregister()
  }
  const prevTransport = (globalThis as { __DSH_TRANSPORT__?: unknown }).__DSH_TRANSPORT__
  const prevFetch = globalThis.fetch
  const calls: string[] = []
  ;(globalThis as { __DSH_TRANSPORT__?: unknown }).__DSH_TRANSPORT__ = {
    fetch: async (input: string) => {
      calls.push(`transport:${input}`)
      return new Response(JSON.stringify({ outcome: 'saved' }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  }
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(`global:${String(input)}`)
    return new Response(JSON.stringify({ outcome: 'saved' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  t.after(() => {
    if (prevTransport === undefined) delete (globalThis as { __DSH_TRANSPORT__?: unknown }).__DSH_TRANSPORT__
    else (globalThis as { __DSH_TRANSPORT__?: unknown }).__DSH_TRANSPORT__ = prevTransport
    globalThis.fetch = prevFetch
  })
  const req = createSummaryRequest(() => true, () => 'en')
  const res = await req.send('s1', 'short', new AbortController().signal)
  assert.equal(res, undefined)
  assert.deepEqual(calls, ['transport:/api/dsh-sideby-note/summary'])
})
