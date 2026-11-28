import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { extname } from 'node:path'
import test, { type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'

const require = createRequire(import.meta.url)
const esbuild = require('esbuild') as typeof import('esbuild')

// Load browser source modules (including TSX) purely in memory without rebuilding artifacts.
const clientSource = new URL('../src/client/', import.meta.url).href
const resolver = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(clientSource)) {
      if (specifier === '@deepseek-ai/dsh-client-ui-primitives') {
        return next('data:text/javascript,export {}', context)
      }
      if (/^\.{1,2}\//.test(specifier) && !extname(specifier)) {
        const base = new URL(specifier, context.parentURL)
        const tsx = new URL(`${base.href}.tsx`)
        if (existsSync(fileURLToPath(tsx))) return next(tsx.href, context)
        return next(`${base.href}.ts`, context)
      }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.startsWith(clientSource) && url.endsWith('.tsx')) {
      const source = readFileSync(fileURLToPath(url), 'utf8')
      const transformed = esbuild.transformSync(source, {
        loader: 'tsx',
        jsx: 'automatic',
        format: 'esm',
        target: 'es2022',
      })
      return { format: 'module', source: transformed.code, shortCircuit: true }
    }
    return next(url, context)
  },
})

const { HOST_SUMMARIZE_PATH, MAX_TEXT } = await import('../src/client/constants.ts')
const { zh } = await import('../src/client/i18n/zh.ts')
const { bindWorkspace } = await import('../src/client/scope.ts')
const { hydrateHost, setStorageMode } = await import('../src/client/storage/state.ts')
const { readWorkspaceRecord } = await import('../src/client/storage/workspace.ts')
const { SendDraftToNotes } = await import('../src/client/ui/SendDraftToNotes.tsx')
resolver.deregister()

const say = (key: keyof typeof zh, vars?: Record<string, number>) => {
  let text: string = zh[key]
  if (vars) {
    for (const [k, v] of Object.entries(vars)) text = text.replace(`{${k}}`, String(v))
  }
  return text
}

function createSubscribable<T>(initial: T) {
  let current = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => current,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next: T) {
      current = next
      for (const listener of listeners) listener()
    },
  }
}

const idleSession = (sessionId: string, overrides: Record<string, unknown> = {}) => ({
  sessionId,
  pendingSubmissions: [],
  running: false,
  subagent: null,
  removed: false,
  openState: 'open',
  openError: null,
  hasMore: false,
  historyWasPartial: false,
  loadingOlder: false,
  historyLoadStatus: 'idle',
  promptError: null,
  blank: false,
  lastAgentError: null,
  promptAttempted: false,
  awaitingFirstTurn: false,
  ...overrides,
})

function chatSnapshot(
  nodes: readonly Record<string, unknown>[],
  options: { partial?: unknown; reason?: string; secondTurn?: boolean } = {},
) {
  const turn = (number: number, start: number, end: number, kind: string) => ({
    turn: number,
    start: { seq: start, data: { turn: number } },
    end: { seq: end, data: { turn: number, reason: { kind } } },
    status: 'closed',
    steps: [],
  })
  const turns = new Map([[1, turn(1, 0, 3, options.reason ?? 'completed')]])
  if (options.secondTurn) turns.set(2, turn(2, 4, 7, 'completed'))
  return {
    order: nodes.map(node => String(node.seq)),
    nodes: { values: () => [] }, // DSH .nodes is a ChatNodeStore, not the legacy record array.
    legacy: { nodes, partial: options.partial ?? null, turnEnds: new Map([...turns].map(([n, t]) => [n, t.end.seq])) },
    timeline: { turns, turnOrder: [...turns.keys()] },
  }
}

const completedChat = (userText = '先排查构建缓存', assistantText = '已定位根因，待补测试') => chatSnapshot([
  { kind: 'user', seq: 1, time: 1, source: { kind: 'user' }, content: [{ type: 'text', text: userText }] },
  { kind: 'assistant', seq: 2, time: 2, turn: 1, step: 1, blocks: [{ kind: 'text', text: assistantText }] },
])

async function mountComposer(t: TestContext, options: {
  sessionId?: string
  workspaceId?: string
  initialSession?: Record<string, unknown>
  initialChat?: unknown
  useConversationOnly?: boolean
  initialInput?: Record<string, unknown>
  initialInbox?: Record<string, unknown>
  initialTurnBoundary?: Record<string, unknown>
  fetchImpl?: typeof fetch
} = {}) {
  const sessionId = options.sessionId ?? 'session-1'
  const workspaceId = options.workspaceId ?? 'ws-1'
  const dom = new JSDOM(
    `<!doctype html><html><body><div data-conversation-session="${sessionId}"><div data-composer-input contenteditable="true"></div></div><div id="mount"></div></body></html>`,
    { url: 'https://example.test/' },
  )
  const { window } = dom
  const originals = Object.getOwnPropertyDescriptors(globalThis)
  const globals = {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    Event: window.Event,
    BroadcastChannel: undefined,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: options.fetchImpl ?? (async () => new Response(JSON.stringify({ ok: false, code: 'NOT_MOCKED' }), { status: 404 })),
  }
  for (const [k, v] of Object.entries(globals)) {
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v })
  }

  const React = await import('react')
  const ReactDOMClient = await import('react-dom/client')
  const { act } = React

  setStorageMode('local')
  hydrateHost(null)
  bindWorkspace(sessionId, { workspaceId: workspaceId as never, title: '工作区 A', sessionIds: [sessionId] }, true, [
    { workspaceId: workspaceId as never, title: '工作区 A', sessionIds: [sessionId] },
  ])

  const inputStore = createSubscribable({
    draft: '',
    draftRev: 0,
    attachmentIds: [] as string[],
    occurrences: [] as unknown[],
    phase: 'plain',
    queue: [] as unknown[],
    ...options.initialInput,
  })
  const sessionStore = createSubscribable(idleSession(sessionId, options.initialSession))
  const chatStore = createSubscribable(options.initialChat ?? completedChat())
  const inboxStore = createSubscribable(options.initialInbox ?? { 'next-turn': [], 'next-step': [] })
  const turnStore = createSubscribable(options.initialTurnBoundary ?? { openTurnStartSeq: null })

  const toasts: Array<{ text: string; tone: 'success' | null }> = []
  let setDraftCalls = 0
  let persistDraftCalls = 0

  const inputHandle = {
    state: inputStore,
    focus: () => {},
  }
  const scopes = new Map<string, typeof inputHandle>([[sessionId, inputHandle]])

  let activeSessionId = sessionId
  const root = ReactDOMClient.createRoot(window.document.getElementById('mount')!)

  const renderSlot = async (nextSessionId = activeSessionId) => {
    activeSessionId = nextSessionId
    const useInput = (select: (state: any) => any) => React.useSyncExternalStore(inputStore.subscribe, () => select(inputStore.getSnapshot()))
    const useSession = (select?: (state: any) => any) => React.useSyncExternalStore(
      sessionStore.subscribe,
      () => (select ? select(sessionStore.getSnapshot()) : sessionStore.getSnapshot()),
    )
    const useChat = options.useConversationOnly
      ? undefined
      : (select?: (state: any) => any) => React.useSyncExternalStore(
          chatStore.subscribe,
          () => (select ? select(chatStore.getSnapshot()) : chatStore.getSnapshot()),
        )
    const useConversation = options.useConversationOnly
      ? (select?: (state: any) => any) => React.useSyncExternalStore(
          chatStore.subscribe,
          () => {
            const conv = { views: { get: (target: string) => (target === 'chat' ? chatStore.getSnapshot() : undefined) } }
            return select ? select(conv) : conv
          },
        )
      : undefined
    const useProjection = (key: string) => {
      const store = key === 'inbox' ? inboxStore : turnStore
      return React.useSyncExternalStore(store.subscribe, store.getSnapshot)
    }
    await act(async () => {
      root.render(React.createElement(SendDraftToNotes as any, {
        sessionId: nextSessionId,
        useInput,
        useSession,
        useChat,
        useConversation,
        useProjection,
        inputActions: {
          setDraft(next: string) {
            setDraftCalls += 1
            inputStore.set({ ...inputStore.getSnapshot(), draft: next, draftRev: inputStore.getSnapshot().draftRev + 1 })
          },
          persistDraft() {
            persistDraftCalls += 1
          },
        },
        getComposerInput: (id: string) => scopes.get(id),
        getLocaleId: () => 'zh',
        say,
        showToast: (text: string, tone: 'success' | null) => { toasts.push({ text, tone }) },
      }))
    })
  }

  await renderSlot(sessionId)

  t.after(async () => {
    await act(async () => { root.unmount() })
    window.close()
    for (const k of Object.keys(globals)) {
      if (originals[k]) Object.defineProperty(globalThis, k, originals[k])
      else Reflect.deleteProperty(globalThis, k)
    }
  })

  const button = () => window.document.querySelector<HTMLButtonElement>('button.dsh-an-sendDraft')!
  return {
    window,
    act,
    button,
    inputStore,
    sessionStore,
    chatStore,
    inboxStore,
    turnStore,
    scopes,
    toasts,
    renderSlot,
    get setDraftCalls() { return setDraftCalls },
    get persistDraftCalls() { return persistDraftCalls },
  }
}

test('button gating shows 总结至边记部 only when ordinary session is idle, has a real round, and composer is completely empty', async t => {
  const ui = await mountComposer(t)
  const checkMode = (expectedMode: 'summarize' | 'draft', expectedLabel: string, expectedDisabled: boolean, note: string) => {
    const btn = ui.button()
    assert.equal(btn.dataset.composerMode, expectedMode, `${note}: mode`)
    assert.equal(btn.getAttribute('aria-label'), expectedLabel, `${note}: label`)
    assert.equal(btn.disabled, expectedDisabled, `${note}: disabled`)
  }

  checkMode('summarize', '总结至边记部', false, 'eligible idle session with empty composer')

  // Whitespace is NOT completely empty; falls back to original disabled Send to Sideby Note rule.
  await ui.act(async () => { ui.inputStore.set({ ...ui.inputStore.getSnapshot(), draft: ' ' }) })
  checkMode('draft', '发至边记部', true, 'single space is not completely empty')

  // Non-empty text draft enables manual send.
  await ui.act(async () => { ui.inputStore.set({ ...ui.inputStore.getSnapshot(), draft: '手写草稿' }) })
  checkMode('draft', '发至边记部', false, 'non-empty text draft')

  // Restore empty -> back to summarize.
  await ui.act(async () => { ui.inputStore.set({ ...ui.inputStore.getSnapshot(), draft: '' }) })
  checkMode('summarize', '总结至边记部', false, 'restored empty')

  // Reference chip / quote / attachment / non-plain phase / queue block summarize.
  await ui.act(async () => { ui.inputStore.set({ ...ui.inputStore.getSnapshot(), occurrences: [{ occurrenceId: 1 }] }) })
  checkMode('draft', '发至边记部', true, 'reference occurrence blocks summarize')

  await ui.act(async () => { ui.inputStore.set({ ...ui.inputStore.getSnapshot(), occurrences: [], quotes: [{ text: 'q' }] } as any) })
  checkMode('draft', '发至边记部', true, 'quote blocks summarize')

  await ui.act(async () => { ui.inputStore.set({ ...ui.inputStore.getSnapshot(), quotes: [], attachmentIds: ['att-1'] } as any) })
  checkMode('draft', '发至边记部', false, 'attachment keeps manual draft behavior')

  await ui.act(async () => { ui.inputStore.set({ ...ui.inputStore.getSnapshot(), attachmentIds: [], phase: 'claimed' }) })
  checkMode('draft', '发至边记部', true, 'non-plain phase blocks summarize')

  await ui.act(async () => { ui.inputStore.set({ ...ui.inputStore.getSnapshot(), phase: 'plain', queue: [{ id: 'q1' }] }) })
  checkMode('draft', '发至边记部', true, 'input queue blocks summarize')

  await ui.act(async () => { ui.inputStore.set({ ...ui.inputStore.getSnapshot(), queue: [] }) })
  checkMode('summarize', '总结至边记部', false, 'queue cleared')

  // IME composition blocks summarize until compositionend.
  const editor = ui.window.document.querySelector('[data-composer-input]')!
  await ui.act(async () => { editor.dispatchEvent(new ui.window.Event('compositionstart', { bubbles: true })) })
  checkMode('draft', '发至边记部', true, 'IME composing blocks summarize')
  await ui.act(async () => { editor.dispatchEvent(new ui.window.Event('compositionend', { bubbles: true })) })
  checkMode('summarize', '总结至边记部', false, 'IME ended restores summarize')

  // Inbox projection queued messages and open turn block summarize.
  await ui.act(async () => { ui.inboxStore.set({ 'next-turn': [{ id: 'm1' }], 'next-step': [] }) })
  checkMode('draft', '发至边记部', true, 'inbox next-turn blocks summarize')
  await ui.act(async () => { ui.inboxStore.set({ 'next-turn': [], 'next-step': [] }) })

  await ui.act(async () => { ui.turnStore.set({ openTurnStartSeq: 4 }) })
  checkMode('draft', '发至边记部', true, 'openTurnStartSeq blocks summarize')
  await ui.act(async () => { ui.turnStore.set({ openTurnStartSeq: null }) })

  // Session states: running, history loading, subagent, blank, pendingSubmissions.
  for (const [label, patch] of [
    ['running', { running: true }],
    ['loadingOlder', { loadingOlder: true }],
    ['historyLoadStatus loading', { historyLoadStatus: 'loading' }],
    ['subagent', { subagent: { address: { id: 'sub' } } }],
    ['blank', { blank: true }],
    ['openState loading', { openState: 'loading' }],
    ['pendingSubmissions', { pendingSubmissions: [{ requestId: 'r1' }] }],
  ] as const) {
    await ui.act(async () => { ui.sessionStore.set(idleSession('session-1', patch)) })
    checkMode('draft', '发至边记部', true, label)
  }
  await ui.act(async () => { ui.sessionStore.set(idleSession('session-1')) })
  checkMode('summarize', '总结至边记部', false, 'idle ordinary session restored')

  const complete = completedChat()
  for (const [label, chat] of [
    ['streaming partial', chatSnapshot(complete.legacy.nodes, { partial: { turn: 2, step: 1 } })],
    ['empty chat', chatSnapshot([])],
    ['user only', chatSnapshot(complete.legacy.nodes.slice(0, 1))],
    ['assistant reasoning only', chatSnapshot([
      complete.legacy.nodes[0],
      { kind: 'assistant', seq: 2, turn: 1, blocks: [{ kind: 'reasoning', text: 'thought' }] },
    ])],
    ['synthetic context user', chatSnapshot([
      { kind: 'context', seq: 1, content: [{ type: 'text', text: 'system' }] },
      complete.legacy.nodes[1],
    ])],
    ['failed turn with visible answer', chatSnapshot(complete.legacy.nodes, { reason: 'error' })],
    ['aborted turn with visible answer', chatSnapshot(complete.legacy.nodes, { reason: 'aborted' })],
  ] as const) {
    await ui.act(async () => { ui.chatStore.set(chat as any) })
    checkMode('draft', '发至边记部', true, label)
  }
})

test('manual draft flow has no regression and never invokes summarize endpoint', async t => {
  let summarizeCalls = 0
  const ui = await mountComposer(t, {
    useConversationOnly: true,
    fetchImpl: async url => {
      if (String(url) === HOST_SUMMARIZE_PATH) summarizeCalls += 1
      return new Response(JSON.stringify({ ok: true, summary: 'unused' }), { status: 200 })
    },
  })

  assert.equal(ui.button().getAttribute('aria-label'), '总结至边记部', 'Conversation snapshot view reaches the same gate')
  await ui.act(async () => { ui.inputStore.set({ ...ui.inputStore.getSnapshot(), draft: '手写待办', draftRev: 1 }) })
  assert.equal(ui.button().getAttribute('aria-label'), '发至边记部')
  await ui.act(async () => { ui.button().click() })

  assert.equal(summarizeCalls, 0)
  const items = readWorkspaceRecord('ws-1').items
  assert.equal(items.length, 1)
  assert.equal(items[0].text, '手写待办')
  assert.equal(items[0].linkedSessionId, 'session-1')
  assert.equal(ui.inputStore.getSnapshot().draft, '')
  assert.equal(ui.setDraftCalls, 1)
  assert.equal(ui.persistDraftCalls, 1)
})

test('double-click concurrency guard and session-switch freeze prevent duplicate LLM calls and cross-session writes', async t => {
  const gate = Promise.withResolvers<Response>()
  const summarizeRequests: Array<{ sessionId: string; locale?: string }> = []
  const ui = await mountComposer(t, {
    fetchImpl: async (url, init) => {
      if (String(url) === HOST_SUMMARIZE_PATH) {
        summarizeRequests.push(JSON.parse(String(init?.body)))
        return await gate.promise
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 })
    },
  })

  // Double-click rapidly: must fire only one LLM request.
  await ui.act(async () => {
    ui.button().click()
    ui.button().click()
  })
  assert.equal(summarizeRequests.length, 1)
  assert.deepEqual(summarizeRequests[0], { sessionId: 'session-1', locale: 'zh' })
  assert.equal(ui.button().getAttribute('aria-busy'), 'true')

  // Switch to session-2 in ws-2 and type a draft while session-1 summary is still in flight.
  bindWorkspace('session-2', { workspaceId: 'ws-2' as never, title: '工作区 B', sessionIds: ['session-2'] }, true, [
    { workspaceId: 'ws-1' as never, title: '工作区 A', sessionIds: ['session-1'] },
    { workspaceId: 'ws-2' as never, title: '工作区 B', sessionIds: ['session-2'] },
  ])
  await ui.act(async () => {
    ui.sessionStore.set(idleSession('session-2'))
    ui.inputStore.set({ ...ui.inputStore.getSnapshot(), draft: '会话二草稿', draftRev: 2 })
  })
  await ui.renderSlot('session-2')
  assert.equal(ui.button().getAttribute('aria-label'), '发至边记部')

  // Switch back to session-1 briefly with empty composer: still busy and blocks a second call.
  await ui.act(async () => {
    ui.inputStore.set({ ...ui.inputStore.getSnapshot(), draft: '', draftRev: 3 })
    ui.sessionStore.set(idleSession('session-1'))
  })
  await ui.renderSlot('session-1')
  assert.equal(ui.button().getAttribute('aria-busy'), 'true')
  await ui.act(async () => { ui.button().click() })
  assert.equal(summarizeRequests.length, 1)

  // Switch back to session-2 before resolving so the completion settles while another session is active.
  await ui.act(async () => {
    ui.inputStore.set({ ...ui.inputStore.getSnapshot(), draft: '会话二草稿', draftRev: 4 })
    ui.sessionStore.set(idleSession('session-2'))
  })
  await ui.renderSlot('session-2')

  const overLongSummary = '总'.repeat(MAX_TEXT + 25)
  await ui.act(async () => {
    gate.resolve(new Response(JSON.stringify({ ok: true, summary: overLongSummary }), { status: 200 }))
    await Promise.resolve()
  })

  const ws1Items = readWorkspaceRecord('ws-1').items
  const ws2Items = readWorkspaceRecord('ws-2').items
  assert.equal(ws1Items.length, 1, 'summary must land in frozen ws-1')
  assert.equal(ws1Items[0].text.length, MAX_TEXT, 'clamped to MAX_TEXT')
  assert.equal(ws1Items[0].linkedSessionId, 'session-1', 'bound to frozen original session')
  assert.equal(ws1Items[0].done, false)
  assert.equal(ws2Items.length, 0, 'must not cross-write into ws-2')
  assert.equal(ui.inputStore.getSnapshot().draft, '会话二草稿', 'composer draft must remain untouched')
  assert.equal(ui.setDraftCalls, 0)
  assert.equal(ui.persistDraftCalls, 0)
  assert.equal(ui.toasts.at(-1)?.text, '已总结至边记部')
})

test('model failure writes nothing; save failure retries with the same summary and note id without calling the model again', async t => {
  let summarizeCalls = 0
  let storeWrites = 0
  let failStoreWrite = true
  const capturedIds: string[] = []
  const hostItems: any[] = []

  const ui = await mountComposer(t, {
    fetchImpl: async (url, init) => {
      const target = String(url)
      if (target === HOST_SUMMARIZE_PATH) {
        summarizeCalls += 1
        if (summarizeCalls === 1) {
          return new Response(JSON.stringify({ ok: false, code: 'SUMMARIZE_LLM_ERROR', message: 'upstream failed' }), { status: 502 })
        }
        return new Response(JSON.stringify({ ok: true, summary: '已确定接口契约，下一步补单测' }), { status: 200 })
      }
      if (target === '/dsh-sideby-note/store') {
        const body = JSON.parse(String(init?.body))
        storeWrites += 1
        if (body.op === 'list.patch' && Array.isArray(body.upserts) && body.upserts[0]?.id) {
          capturedIds.push(body.upserts[0].id)
        }
        if (failStoreWrite) {
          return new Response(JSON.stringify({ ok: false, code: 'STORE_FAILED', message: 'disk busy' }), { status: 400 })
        }
        if (body.op === 'list.patch') {
          for (const item of body.upserts ?? []) {
            if (!hostItems.some(existing => existing.id === item.id)) hostItems.unshift(item)
          }
        }
        return new Response(JSON.stringify({ ok: true, rev: storeWrites, record: { workspaceId: 'ws-1', updatedAt: Date.now(), items: hostItems, seededSessionIds: [] } }), { status: 200 })
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 })
    },
  })

  // Switch to host storage mode so we can fail and recover store writes deterministically.
  setStorageMode('host')
  hydrateHost({ sessions: {}, workspaces: {}, prefs: { version: 1 } })

  // 1) Model failure: writes nothing to store, shows summarize failure toast.
  await ui.act(async () => { ui.button().click() })
  assert.equal(summarizeCalls, 1)
  assert.equal(storeWrites, 0)
  assert.equal(ui.toasts.at(-1)?.text, '总结失败，请重试')

  // 2) Model succeeds, store save fails: caches summary + note id for retry.
  await ui.act(async () => { ui.button().click() })
  assert.equal(summarizeCalls, 2)
  assert.equal(storeWrites, 1)
  assert.equal(capturedIds.length, 1)
  assert.equal(hostItems.length, 0)
  assert.equal(ui.toasts.at(-1)?.text, '保存失败，请重试')

  // 3) Retry click: MUST NOT call the model again, reuses exact same note id + text.
  failStoreWrite = false
  await ui.act(async () => { ui.button().click() })
  assert.equal(summarizeCalls, 2, 'retry after save failure must not call the model again')
  assert.equal(storeWrites, 2)
  assert.equal(capturedIds.length, 2)
  assert.equal(capturedIds[1], capturedIds[0], 'retry must reuse the exact same note id')
  assert.equal(hostItems.length, 1)
  assert.equal(hostItems[0].id, capturedIds[0])
  assert.equal(hostItems[0].text, '已确定接口契约，下一步补单测')
  assert.equal(hostItems[0].linkedSessionId, 'session-1')
  assert.equal(ui.toasts.at(-1)?.text, '已总结至边记部')

  // 4) After a new conversation round lands, clicking summarizes fresh rather than replaying stale retries.
  await ui.act(async () => {
    ui.chatStore.set(chatSnapshot([
      ...completedChat().legacy.nodes,
      { kind: 'user', seq: 5, time: 5, source: { kind: 'user' }, content: [{ type: 'text', text: '再补充一轮' }] },
      { kind: 'assistant', seq: 6, time: 6, turn: 2, step: 1, blocks: [{ kind: 'text', text: '已补充' }] },
    ], { secondTurn: true }))
  })
  await ui.act(async () => { ui.button().click() })
  assert.equal(summarizeCalls, 3, 'new conversation round triggers a fresh model summary')
  assert.equal(hostItems.length, 2)
})


test('lost store responses after commit never regenerate or duplicate the summary note', async t => {
  let summaryCalls = 0
  const writes: string[] = []
  const durable = new Map<string, { id: string; text: string }>()
  let loseReply = true
  const ui = await mountComposer(t, {
    fetchImpl: async (url, init) => {
      if (String(url) === HOST_SUMMARIZE_PATH) {
        summaryCalls += 1
        return Response.json({ ok: true, summary: '已提交，但回包丢失' })
      }
      assert.equal(String(url), '/dsh-sideby-note/store')
      const { upserts } = JSON.parse(String(init?.body))
      assert.equal(upserts.length, 1)
      const note = upserts[0]
      writes.push(note.id)
      durable.set(note.id, note)
      if (loseReply) throw new TypeError('connection lost after durable commit')
      return Response.json({ ok: true, rev: writes.length, record: {
        workspaceId: 'ws-1', updatedAt: Date.now(), items: [...durable.values()], seededSessionIds: [],
      } })
    },
  })
  setStorageMode('host')
  hydrateHost({ sessions: {}, workspaces: {}, prefs: { version: 1 } })

  await ui.act(async () => {
    ui.button().click()
    // Wait for both internal transport attempts and the resulting failure notice.
    for (let checks = 0; checks < 100 && ui.toasts.length === 0; checks++) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  })
  assert.equal(ui.toasts.at(-1)?.text, '保存失败，请重试')
  assert.equal(summaryCalls, 1)
  assert.equal(writes.length, 2)
  assert.equal(durable.size, 1, 'the host already committed the note before losing both replies')
  assert.equal(readWorkspaceRecord('ws-1').items.length, 0, 'the browser did not see the committed record')

  loseReply = false
  await ui.act(async () => { ui.button().click() })
  assert.equal(summaryCalls, 1)
  assert.equal(writes.length, 3)
  assert.equal(new Set(writes).size, 1, 'automatic and manual retries use the original stable note ID')
  assert.equal(durable.size, 1)
  assert.equal(readWorkspaceRecord('ws-1').items[0]?.text, '已提交，但回包丢失')
  assert.equal(ui.toasts.at(-1)?.text, '已总结至边记部')
})
