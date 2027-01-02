/**
 * Browser-half integration for the host switch: the built bundle boots against
 * a fake `/dsh-sideby-note/store` endpoint backed by the real host store code.
 *
 * These cover the three states that matter: migrate-and-switch, refuse-to-switch
 * (stay on localStorage), and already-switched-but-unavailable (error state,
 * no writes anywhere).
 */
import { menuPrimitives, pressRowButton } from './testkit/menu.mts'
import { imageMenu } from './testkit/image-menu.mts'
import { slashMenu } from './testkit/slash.mts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createTestContext, installDomEnvironment, loadClientBundle } from '@miorin/dsh-plugin-test-kit'
import * as ReactJSXRuntime from 'react/jsx-runtime'
import { Context, Service } from '@deepseek-ai/cordis'
import { bootBundle, mirrorWindowGlobals } from './testkit/bundle.mts'
import { createStore } from '../host/store.js'
import { fakeCtx, fakeDomain } from './fake-store.mts'

const BUNDLE_URL = new URL('../client/client.js', import.meta.url)

const STORE_PATH = '/dsh-sideby-note/store'
const SESSION_KEY = 'dsh.sideby-note'
const WORKSPACE_KEY = 'dsh.sideby-note.workspaces'
const UNASSIGNED = 'sideby-note:unassigned'
const browserNotes = window => JSON.parse(window.localStorage.getItem(WORKSPACE_KEY)).workspaces[UNASSIGNED].items
const MODE_KEY = 'dsh.sideby-note.storage-mode'

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

/** Boot the built bundle in a fresh jsdom realm. */
async function setup(options = {}) {
  const env = installDomEnvironment({
    html: '<!doctype html><html><body><div class="_headerUtilities"></div></body></html>',
    url: 'https://example.test/',
    fromUrl: import.meta.url,
  })
  const { dom, window } = env
  const restoreGlobals = mirrorWindowGlobals(window)
  let cleanupRoots = () => {}
  const closeWindow = window.close.bind(window)
  window.close = () => {
    window.close = closeWindow
    cleanupRoots()
    restoreGlobals()
    env.restore()
  }

  const prefix = options.upgrading ? 'dsh.aside-note' : SESSION_KEY
  window.localStorage.setItem(`${prefix}.hide-header-entry`, 'false')
  if (options.legacyNote) {
    window.localStorage.setItem(prefix, JSON.stringify({
      version: 1,
      sessions: {
        'session-1': {
          sessionId: 'session-1',
          updatedAt: 1,
          items: [{ id: 'seed', text: '旧便笺', done: false, createdAt: 1, updatedAt: 1 }],
        },
      },
    }))
  }
  if (options.legacyMetadata) {
    window.localStorage.setItem(`${prefix}.forwarded`, JSON.stringify({ version: 1, sessions: { 'session-1': { seed: true } } }))
    window.localStorage.setItem(`${prefix}.send-shortcut`, 'ctrl-enter')
    window.localStorage.setItem(`${prefix}.forward-prefix`, '')
  }
  if (options.markedHost) window.localStorage.setItem(`${prefix}.storage-mode`, 'host')

  const domain = fakeDomain()
  const store = createStore(fakeCtx(domain, { list: () => [] }))
  const calls = []
  const attachments = new Map()
  const composerScopes = new Map()
  const previewUrls = []
  const createdBlobs = new Map()
  const requests = []
  window.XMLHttpRequest = class {
    upload = {}
    aborted = false
    open(method, url) { this.method = method; this.url = url }
    setRequestHeader(name, value) { assert.equal(`${name}: ${value}`, 'Content-Type: application/octet-stream') }
    send(file) {
      this.file = file
      requests.push(this)
      calls.push({ url: this.url, method: this.method })
      if (!options.holdUploads) this.finish(options.uploadDown ? 502 : 200)
    }
    progress(loaded) { this.upload.onprogress?.({ lengthComputable: true, loaded, total: this.file.size }) }
    finish(status = 200) {
      if (this.aborted) return
      this.status = status
      const id = String(attachments.size + 1).padStart(64, '0')
      if (status === 200) attachments.set(id, this.file)
      this.responseText = JSON.stringify({ ok: status === 200, id })
      this.onload?.()
    }
    abort() { this.aborted = true; this.onabort?.() }
  }
  window.URL.createObjectURL = blob => {
    const url = `blob:https://example.test/preview-${previewUrls.push(blob.type)}`
    createdBlobs.set(url, blob)
    return url
  }
  const revokedPreviews = []
  window.URL.revokeObjectURL = url => revokedPreviews.push(url)
  if (options.hostSeed) {
    for (const [sessionId, items] of Object.entries(options.hostSeed.sessions || {})) {
      await domain.table('sessions').put(sessionId, { sessionId, updatedAt: 1, items })
    }
  }
  window.fetch = async (input, init = {}) => {
    const url = String(input)
    const method = init.method || 'GET'
    calls.push({ url, method })
    if (url === '/api/dsh-sideby-note/summary') return options.summarize?.(JSON.parse(init.body), init) ?? json(404, {})
    if (url === STORE_PATH) {
      if (options.storeDown) {
        return json(503, {
          ok: false,
          code: options.storeCode || 'STORE_UNAVAILABLE',
          message: options.storeCode === 'STORE_OPEN_FAILED' ? 'sideby_note.json cannot be opened' : 'storage is not mounted',
        })
      }
      if (method === 'GET') {
        await options.storeReady
        const snapshot = await store.snapshot()
        return json(200, { ok: true, ...snapshot })
      }
      const op = JSON.parse(init.body)
      const refusal = await options.beforeStoreWrite?.(op)
      if (refusal) return refusal
      if (op.op === 'prefs.set') {
        const rejection = await options.beforeSetPrefs?.(op.patch.scopeMode)
        if (rejection) return rejection
      }
      const result = await store.apply(op)
      return json(200, { ok: true, ...result })
    }
    if (url.startsWith('/dsh-sideby-note/attachments?')) {
      const id = new window.URL(url, window.location.href).searchParams.get('id')
      if (await options.rejectAttachmentRead?.(id, init.signal)) return json(404, {})
      const blob = attachments.get(id)
      return { ok: Boolean(blob), blob: async () => blob }
    }
    return json(404, {})
  }

  const React = await import('react')
  const ReactDOM = await import('react-dom')
  const ReactDOMClient = await import('react-dom/client')
  const { act } = React
  const primitives = {
    ...menuPrimitives(React),
    DraggableImage: options.draggableImage === false ? undefined : ({ fileDrag, src, name, ...rest }) => React.createElement('img', {
      ...rest,
      src,
      draggable: true,
      'data-test-draggable-image': name,
      'data-test-has-file-drag': fileDrag ? 'true' : 'false',
    }),
    ImageLightbox: ({ src, alt, labels, onClose }) => ReactDOM.createPortal(
      React.createElement('div', {
        role: 'dialog', 'aria-modal': 'true', 'aria-label': labels.dialog,
        onKeyDown: event => { if (event.key === 'Escape') onClose() },
      }, React.createElement('img', { src, alt }), React.createElement('button', { onClick: onClose }, labels.close)),
      window.document.body,
    ),
    FileTypeIcon: ({ path }) => React.createElement('svg', { 'data-file-type-path': path }),
    IconListPenOutlineRegular: () => React.createElement('svg', { 'data-test-icon': 'insert' }),
    IconSparkleRegular: () => React.createElement('svg', { 'data-test-icon': 'sparkle' }),
    IconCloseFillRegular: () => React.createElement('svg'),
    IconChevronLeftOutlineRegular: () => React.createElement('svg'),
    IconChevronRightOutlineRegular: () => React.createElement('svg'),
    fileExtension: name => name.split('.').at(-1),
    fileSizeText: bytes => `${bytes} B`,
    Toast: ({ text }) => React.createElement('span', { 'data-test-toast': '' }, text),
  }
  const loaded = loadClientBundle(BUNDLE_URL, {
    expectedId: '@miorin/dsh-sideby-note',
    react: React,
    jsxRuntime: ReactJSXRuntime,
    modules: {
      'react-dom': ReactDOM,
      'react-dom/client': ReactDOMClient,
    },
    primitives,
  })
  function NativeGallery({ images }) {
    const [{ preview }] = images
    const [open, setOpen] = React.useState(false)
    const thumbnail = React.useRef(null)
    const label = `预览 ${preview.name}`
    return React.createElement(React.Fragment, null,
      React.createElement('button', {
        type: 'button', ref: thumbnail, 'aria-label': label, 'data-test-native-gallery': '',
        onClick: () => setOpen(true),
      }, React.createElement('img', { src: preview.url, alt: preview.name })),
      open && React.createElement(primitives.ImageLightbox, {
        src: preview.url, alt: preview.name, labels: { dialog: label, close: '关闭预览' },
        onClose: () => { setOpen(false); thumbnail.current.focus() },
      }),
    )
  }
  const renderFactorySlot = options.nativeGallery ? (name, input) => {
    assert.equal(name, 'conversation.images.content')
    assert.equal(input.compact, true)
    assert.equal(input.images.length, 1)
    assert.match(input.images[0].preview.url, /^blob:/)
    return React.createElement(NativeGallery, input)
  } : undefined
  const exported = loaded.plugin

  const registered = []
  const slotDisposers = new Map()
  const ctx = createTestContext({
    activeLocale: 'zh',
    services: {
      sessions: { scope: sessionId => composerScopes.get(sessionId) },
      ...(options.fileDrag ? { fileDrag: options.fileDrag } : {}),
    },
  })
  const slash = options.commands ? slashMenu(window, React, ReactJSXRuntime, ctx.locale, composerScopes) : undefined
  const menu = options.imageMenu && imageMenu(
    window,
    React,
    ReactJSXRuntime,
    options.imageMenu === 'desktop',
    { ...options.imageMenuOptions, locale: ctx.locale },
  )
  const rawSlots = Object.getPrototypeOf(ctx.slots)
  const rawRegister = rawSlots.register.bind(rawSlots)
  const rawInject = rawSlots.inject.bind(rawSlots)
  rawSlots.inject = (name, factory) => {
    const off = rawInject(name, factory)
    slotDisposers.set(name, off)
    return off
  }
  rawSlots.register = (meta, component) => {
    registered.push({ meta, component })
    return rawRegister(meta, component)
  }
  if (slash) {
    ctx.setService('inputTriggers', slash.inputTriggers)
  }
  if (menu) {
    ctx.setService('remote', menu.ctx.remote)
    ctx.setService('contextMenus', menu.ctx.contextMenus)
    if (menu.ctx.fileActions) ctx.setService('fileActions', menu.ctx.fileActions)
  }

  await act(async () => { exported.apply(ctx) })
  // Let the boot probe, migration and ready notification settle.
  await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 60)) })

  const settle = async (ms = 40) => {
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, ms)) })
  }
  const disposeCommands = () => {
    ctx.removeService('inputTriggers')
  }

  const roots = loaded.createRootManager({ reactDomClient: ReactDOMClient })
  cleanupRoots = () => roots.unmountAll()

  const openPanel = async (props = {}) => {
    const capture = registered.find(entry => entry.meta.name === 'conversation.composer.dock').component
    const FrameOverlay = registered.find(entry => entry.meta.name === 'shell.overlay').component
    const utilitiesEntry = registered.find(entry => entry.meta.name === 'conversation.session.header.utilities')?.component
    const utilitiesHost = window.document.querySelector('._headerUtilities')
    const slotProps = { sessionId: 'session-1', ...props }
    const mounted = await roots.mountAsync(React.createElement(React.Fragment, null,
      React.createElement(capture, slotProps),
      utilitiesEntry && utilitiesHost
        ? ReactDOM.createPortal(React.createElement(utilitiesEntry, slotProps), utilitiesHost)
        : null,
      React.createElement(FrameOverlay, { renderFactorySlot }),
    ))
    await settle()
    const button = window.document.querySelector('._headerUtilities > .dsh-an-headerBtn')
    return { button, reactRoot: mounted.root, settle }
  }

  const openMain = async (props = {}) => {
    const MainPage = registered.find(entry => entry.meta.name === 'main').component
    const mounted = await roots.mountAsync(React.createElement(MainPage, { renderFactorySlot, ...props }))
    await settle()
    return { main: mounted.container.querySelector('.dsh-an-mainStage'), reactRoot: mounted.root }
  }

  const addNote = async text => {
    const popover = window.document.querySelector('.dsh-an-popover')
    const field = popover.querySelector('.dsh-an-input')
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    await act(async () => {
      setter.call(field, text)
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await act(async () => { popover.querySelector('.dsh-an-addBtn').click() })
    await settle(40)
    return popover
  }

  return { window, locale: ctx.locale, dom, domain, store, calls, attachments, requests, composerScopes, previewUrls, createdBlobs, revokedPreviews, openPanel, openMain, addNote, settle, act, disposeCommands, React, slash, menu, registered, slotDisposers }
}


test('升级后只把旧浏览器便笺导入空宿主，后续编辑不回写旧键', async t => {
  const ctx = await setup({ upgrading: true, legacyNote: true, legacyMetadata: true })
  t.after(() => ctx.window.close())
  const storage = ctx.window.localStorage
  const old = storage.getItem('dsh.aside-note')
  assert.equal(storage.getItem(MODE_KEY), 'host')
  assert.equal(storage.getItem('dsh.aside-note.storage-mode'), null)
  assert.equal((await ctx.store.snapshot()).data.prefs.sendShortcut, 'ctrl-enter')
  const { button } = await ctx.openPanel()
  await ctx.act(async () => { button.click() })
  await ctx.addNote('升级后新增')
  const notes = (await ctx.store.snapshot()).data.workspaces[UNASSIGNED].items
  assert.deepEqual(notes.map(item => item.text), ['升级后新增', '旧便笺'])
  assert.equal(storage.getItem('dsh.aside-note'), old)
})

test('升级前已切到宿主，断网时不恢复本地旧便笺', async t => {
  const ctx = await setup({ upgrading: true, legacyNote: true, markedHost: true, storeDown: true })
  t.after(() => ctx.window.close())
  await ctx.settle(400)
  assert.equal(ctx.window.localStorage.getItem(MODE_KEY), 'host')
  const { button } = await ctx.openPanel()
  await ctx.act(async () => { button.click() })
  const panel = ctx.window.document.querySelector('.dsh-an-popover')
  assert.doesNotMatch(panel.textContent, /旧便笺/)
  assert.equal(panel.querySelector('.dsh-an-addBtn').disabled, true)
  assert.equal(ctx.calls.some(call => call.method === 'POST'), false)
})

test('首次启动把浏览器便笺迁移到宿主并写模式标记', async t => {
  const ctx = await setup({ legacyNote: true, legacyMetadata: true })
  t.after(() => ctx.window.close())

  assert.equal(ctx.window.localStorage.getItem(MODE_KEY), 'host', 'a successful switch writes the one-way marker')
  assert.ok(ctx.calls.some(call => call.method === 'POST'), 'the empty host receives the migrated snapshot')
  let snapshot = await ctx.store.snapshot()
  assert.equal(snapshot.data.workspaces[UNASSIGNED].items[0].text, '旧便笺')
  assert.deepEqual(snapshot.data.sessions, {}, 'the imported host session row is moved into the unassigned workspace')
  assert.deepEqual(snapshot.data.forwarded, { 'session-1': { seed: true } })
  assert.equal(snapshot.data.prefs.sendShortcut, 'ctrl-enter')
  assert.equal(snapshot.data.prefs.forwardPrefix, '', 'an explicitly empty upstream prefix survives migration')

  const { button } = await ctx.openPanel()
  assert.equal(button.querySelector('.dsh-an-headerCount').textContent, '1', 'the badge reads the migrated note')
  await ctx.act(async () => { button.click() })
  const popover = await ctx.addNote('宿主新条目')

  snapshot = await ctx.store.snapshot()
  assert.deepEqual(snapshot.data.workspaces[UNASSIGNED].items.map(item => item.text), ['宿主新条目', '旧便笺'])
  assert.deepEqual(snapshot.data.sessions, {}, 'standalone writes leave the legacy host table empty')
  const legacy = JSON.parse(ctx.window.localStorage.getItem(SESSION_KEY))
  assert.equal(legacy.sessions['session-1'].items.length, 1, 'host mode never writes the legacy browser store')
  assert.ok((popover.querySelector('.dsh-an-popFoot, details.dsh-an-footerDetails, summary.dsh-an-storageToggle')) == null)
  const migratedRow = [...popover.querySelectorAll('.dsh-an-row')]
    .find(row => row.querySelector('.dsh-an-text').textContent === '旧便笺')
  assert.ok(migratedRow.querySelector('.dsh-an-insert'), 'compatibility marks do not disable the fork insert action')
  assert.ok(migratedRow.querySelector('[data-forwarded]') == null)
})

test('Cordis 输入触发服务挂载、卸载和重载时两条边记部指令同步注册与清理', async t => {
  const root = new Context()
  const sources = new Map()
  class Triggers extends Service {
    constructor(ctx: Context) { super(ctx, 'inputTriggers') }
    registerSource(source) {
      return this.ctx.effect(() => {
        assert.equal(sources.has(source.name), false)
        sources.set(source.name, source)
        return () => { sources.delete(source.name) }
      })
    }
  }
  const app = await bootBundle(t, { cordisRoot: root })
  for (let i = 0; i < 2; i++) {
    const service = root.plugin(Triggers)
    await service
    assert.deepEqual([...sources.keys()], ['sideby-note'])
    const items = await sources.get('sideby-note').candidates({ sessionId: 's1' }, { query: '', position: 'leading' })
    assert.deepEqual(items.map(item => item.name), ['sideby-note', 'summarize-note'])
    await service.dispose()
    assert.equal(sources.size, 0)
  }
  await app.dispose()
})

async function commandSession(t, options = {}) {
  const ctx = await setup({ ...options, commands: true })
  const { act, React, slash, window } = ctx
  const { state, edit, controller } = slash
  const sessionId = 'session-1'
  const { reactRoot } = await ctx.openPanel({
    sessionId,
    useWorkspaces: select => select({ phase: 'ready', items: [{ workspaceId: 'ws-1', title: '工作区', sessionIds: [sessionId] }] }),
    useInput: select => React.useSyncExternalStore(state.subscribe, () => select(state.getSnapshot())),
    useSession: select => select({ openState: 'open', blank: !!options.blank,
      inbox: { hasUnsettled: !!options.unsettled }, running: options.running }),
    useConversation: select => select({ views: new Map([['chat', {
      navigation: { items: () => options.blank ? [] : [{ turn: 1, prompt: '问题', response: '回答' }] },
      timeline: { turns: new Map([[1, { end: { data: { reason: { kind: 'completed' } } } }]]) },
    }]]) }),
  })
  t.after(async () => {
    controller.dispose()
    await act(async () => reactRoot.unmount())
    window.close()
  })
  const type = async (draft, attachments = [], occurrences = []) => {
    await act(async () => {
      edit(draft, attachments, occurrences)
      await new Promise(resolve => window.setTimeout(resolve, 0))
    })
  }
  const choose = async (key, expected = 'sideby-note') => {
    await act(async () => {
      slash.pick(key, expected)
      await new Promise(resolve => window.setTimeout(resolve, 0))
    })
  }
  const submit = async () => {
    let outcome
    await act(async () => {
      outcome = await slash.submit()
      await new Promise(resolve => window.setTimeout(resolve, 0))
    })
    return outcome
  }
  const notes = async () => (await ctx.store.snapshot()).data.workspaces['ws-1']?.items ?? []
  const toast = () => window.document.querySelector('[data-test-toast]')?.textContent
  const lastNotice = () => slash.notices.at(-1)?.text
  return { ...ctx, type, choose, submit, notes, toast, lastNotice, snapshot: state.getSnapshot }
}

test('空白会话在会话列表尚无摘要时用 /sideby-note 也只绑定工作区', async t => {
  const { type, submit, notes } = await commandSession(t, { blank: true })
  await type('/sideby-note 稍后继续')
  assert.deepEqual(await submit(), { kind: 'success' })
  const items = await notes()
  assert.equal(items.length, 1)
  assert.equal(items[0].linkedSessionId, undefined)
})

test('斜杠菜单仅在行首显示，使用共享图标与说明，并按标题和命令名排序搜索', async t => {
  const { type, slash } = await commandSession(t)
  await type('/')
  assert.deepEqual(Array.from(slash.rows(), row => row.name), ['sideby-note', 'summarize-note'])
  const [note, summary] = slash.rows()
  assert.equal(note.label, '记至边记部')
  assert.equal(note.description, '把已输入文本存为待续便笺')
  assert.equal(note.hint, '输入待续便笺内容')
  assert.equal(summary.label, '总结至边记部')
  assert.equal(summary.description, '让模型把会话主题记为便笺，可在指令后补充要求')
  assert.equal(summary.hint, '可选：输入总结要求')
  assert.equal(note.icon({ size: 16 }).props['data-test-icon'], 'insert')
  assert.equal(summary.icon({ size: 16 }).props['data-test-icon'], 'sparkle')

  // Inline slash after content must never expose either leading command.
  await type('带上结论 /')
  assert.deepEqual(slash.rows(), [])
  await type('带上结论 /sideby-note')
  assert.deepEqual(slash.rows(), [])

  for (const [query, expected] of [
    ['/side', ['sideby-note']],
    ['/su', ['summarize-note']],
    ['/边记', ['sideby-note', 'summarize-note']],
    ['/总结', ['summarize-note']],
    ['/note', ['sideby-note', 'summarize-note']],
    ['/summarize', ['summarize-note']],
  ] as const) {
    await type(query)
    assert.deepEqual(Array.from(slash.rows(), row => row.name), expected, `query ${query}`)
  }
  await type('/si')
  assert.equal(slash.rows()[0]?.name, 'sideby-note', 'prefix match /si ranks sideby-note first')
  await type('/模型')
  assert.equal(slash.rows().some(row => row.name === 'sideby-note' || row.name === 'summarize-note'), false)
})

test('菜单选择、空格与草稿恢复只认领命令芯片不提前执行，Esc 保留原输入', async t => {
  const { type, choose, submit, snapshot, slash, notes, calls, lastNotice } = await commandSession(t)
  await type('/sideby')
  await choose('escape')
  assert.equal(slash.controller.menu.getSnapshot().open, false)
  assert.equal(snapshot().draft, '/sideby')
  assert.deepEqual(await notes(), [])

  for (const [index, key] of (['tab', 'enter', 'click'] as const).entries()) {
    await type('')
    await type('/sideby')
    await choose(key)
    assert.equal(snapshot().phase, 'claimed')
    assert.equal(snapshot().draft, '/sideby-note ')
    assert.equal(snapshot().claim.hint, '输入待续便笺内容')
    assert.equal((await notes()).length, index)
    await type(`/sideby-note 检查 /api\n订单 ${key}`)
    assert.deepEqual(await submit(), { kind: 'success' })
    assert.equal(snapshot().draft, '')
  }
  assert.deepEqual((await notes()).map(note => note.text), ['click', 'enter', 'tab'].map(key => `检查 /api\n订单 ${key}`))
  assert.equal(calls.some(call => call.url.endsWith('/summary')), false)

  // Space enters claimed mode without saving; empty submit explains usage and keeps the claim.
  await type('/sideby-note')
  assert.equal(slash.space(), true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(snapshot().phase, 'claimed')
  assert.equal(snapshot().draft, '/sideby-note ')
  assert.equal((await submit()).kind, 'error')
  assert.match(lastNotice(), /\/sideby-note/)
  assert.equal(snapshot().phase, 'claimed')

  // Persisted draft restore resolves claims via matchClaim without executing side effects.
  const restored = await slash.restoreClaim('/sideby-note')
  assert.equal(restored?.token, '/sideby-note ')
  assert.equal(await slash.restoreClaim('/sideby-notes'), undefined)
  assert.equal((await notes()).length, 3)
})

test('直输 /sideby-note 拒绝附件与未知前缀，超出 budget 先提示，失败保留正文且重试只写一条', async t => {
  let storeResponse
  let writes = 0
  const { type, submit, snapshot, notes, lastNotice, act } = await commandSession(t, { beforeStoreWrite: op => {
    if (op.op === 'list.patch') {
      writes++
      return storeResponse
    }
  } })
  await type('/sideby-notes 普通文字')
  assert.equal(await submit(), 'fallback-chat')

  await type('/sideby-note 带附件的提示词', ['attachment-1'])
  assert.equal((await submit()).kind, 'error')
  assert.match(lastNotice(), /附件/)
  assert.deepEqual(snapshot().attachmentIds, ['attachment-1'])
  assert.equal(writes, 0)

  const limit = '稿'.repeat(280)
  await type(`/sideby-note ${limit}多`)
  assert.equal((await submit()).kind, 'error')
  assert.match(lastNotice(), /有点长/)
  assert.equal(snapshot().draft, `/sideby-note ${limit}多`)
  assert.equal(writes, 0)

  await type(`/sideby-note ${limit}`)
  storeResponse = json(400, { ok: false, code: 'STORE_FAILED' })
  assert.equal((await submit()).kind, 'error')
  assert.deepEqual(await notes(), [])
  assert.equal(snapshot().draft, `/sideby-note ${limit}`)
  assert.match(lastNotice(), /保存失败.*\/sideby-note/)

  const accepted = Promise.withResolvers()
  storeResponse = accepted.promise
  const first = submit()
  const second = submit()
  await act(async () => { accepted.resolve(undefined) })
  assert.deepEqual(await first, { kind: 'success' })
  assert.equal((await second).kind, 'error')
  assert.deepEqual((await notes()).map(({ text, done, linkedSessionId }) => ({ text, done, linkedSessionId })),
    [{ text: limit, done: false, linkedSessionId: undefined }])
  assert.equal(writes, 2)
  assert.equal(snapshot().draft, '')
})

test('命令作用域释放时中止总结请求并忽略迟到的结果', async t => {
  const result = Promise.withResolvers()
  let signal
  const { type, submit, act, disposeCommands, toast, lastNotice, settle } = await commandSession(t, {
    summarize: (_request, init) => {
      signal = init.signal
      return result.promise
    },
  })
  await type('/summarize-note')
  const pending = submit()
  await settle(5)
  assert.ok(signal && !signal.aborted)
  disposeCommands()
  assert.equal(signal.aborted, true)
  await act(async () => result.resolve(json(200, { outcome: 'saved' })))
  await pending
  await settle(20)
  assert.equal(toast(), undefined)
  assert.equal(lastNotice(), '')
})

test('命令作用域释放后迟到的保存结果不提示也不清空草稿', async t => {
  const accepted = Promise.withResolvers()
  const { type, submit, snapshot, toast, lastNotice, act, disposeCommands, settle } = await commandSession(t, {
    beforeStoreWrite: op => op.op === 'list.patch' ? accepted.promise : undefined,
  })
  await type('/sideby-note 稍后继续')
  const pending = submit()
  await settle(5)
  disposeCommands()
  await act(async () => accepted.resolve(undefined))
  await pending
  await settle(20)
  assert.equal(snapshot().draft, '/sideby-note 稍后继续')
  assert.equal(toast(), undefined)
  assert.equal(lastNotice(), '')
})

// Both commands must pass the same budget and retry invariants.
for (const { name, han, options } of [
  { name: 'sideby-note', han: 280, options: run => ({ beforeStoreWrite: async op => {
    if (op.op !== 'list.patch') return undefined
    return await run() ? undefined : json(400, { ok: false, code: 'STORE_FAILED' })
  } }) },
  { name: 'summarize-note', han: 500, options: run => ({ summarize: async () =>
    json(200, { outcome: await run() ? 'saved' : 'not-saved' }) }) },
]) {
  const open = async (t, run = async () => true) => {
    let runs = 0
    const session = await commandSession(t, options(() => { runs++; return run() }))
    return { ...session, runs: () => runs }
  }

  test(`共用指令流程 /${name}：超出 budget 先提示，草稿未改动再回车执行，编辑后撤回确认，失败重试不重问`, async t => {
    let succeed = true
    const { type, submit, snapshot, settle, toast, lastNotice, runs } = await open(t, async () => succeed)
    for (const exact of ['长'.repeat(han), 'n'.repeat(han * 2)]) {
      await type(`/${name} ${exact}`)
      assert.deepEqual(await submit(), { kind: 'success' })
      await settle(10)
      assert.equal(snapshot().draft, '')
      assert.match(toast(), /已发至边记部/)
    }
    assert.equal(runs(), 2)
    const over = '长'.repeat(han + 1)

    await type(`/${name} ${over}`)
    assert.equal((await submit()).kind, 'error')
    assert.match(lastNotice(), /有点长/)
    assert.equal(snapshot().draft, `/${name} ${over}`)
    assert.equal(runs(), 2)
    assert.deepEqual(await submit(), { kind: 'success' })
    assert.equal(runs(), 3)
    assert.equal(snapshot().draft, '')

    // Editing withdraws the pending confirmation, even if the same text is retyped.
    await type(`/${name} ${over}`)
    assert.equal((await submit()).kind, 'error')
    await type(`/${name} ${over}改`)
    await type(`/${name} ${over}`)
    assert.equal((await submit()).kind, 'error')
    assert.match(lastNotice(), /有点长/)
    assert.equal(runs(), 3)

    // After a failed execution, retrying the same payload skips the length question.
    succeed = false
    await type(`/${name} ${over}多`)
    assert.equal((await submit()).kind, 'error')
    assert.match(lastNotice(), /有点长/)
    assert.equal((await submit()).kind, 'error')
    assert.equal(runs(), 4)
    assert.equal(snapshot().draft, `/${name} ${over}多`)
    succeed = true
    await type(`/${name} ${over}多`)
    assert.deepEqual(await submit(), { kind: 'success' })
    assert.equal(runs(), 5)
  })
}

test('/summarize-note 把指令后的文字作为要求，没有文字时直接总结，失败重试不重复生成', async t => {
  const requests = []
  const outcomes = ['saved', 'saved', 'retry-save', 'retry-pending', 'busy', 'retry-save', 'saved', 'unavailable']
  const { type, submit, snapshot, toast, lastNotice, settle, notes } = await commandSession(t, { summarize: request => {
    requests.push(request)
    return json(200, { outcome: outcomes[requests.length - 1] })
  } })
  const send = async (line, expectedOk, message) => {
    await type(line)
    const result = await submit()
    await settle(10)
    assert.equal(result.kind, expectedOk ? 'success' : 'error')
    assert.match(expectedOk ? toast() : lastNotice(), message)
    const { sessionId, locale, ...request } = requests.at(-1)
    assert.equal(locale, 'zh')
    assert.equal(sessionId, 'session-1')
    return request
  }
  assert.deepEqual(await send('/summarize-note', true, /已发至边记部/), { instruction: '', retryOnly: false })
  assert.deepEqual(await send('/summarize-note 带上结论\n和下一步', true, /已发至边记部/), { instruction: '带上结论\n和下一步', retryOnly: false })
  assert.equal(snapshot().draft, '')
  assert.deepEqual(await send('/summarize-note 用英文', false, /只会重试保存/), { instruction: '用英文', retryOnly: false })
  assert.equal(snapshot().draft, '/summarize-note 用英文', '要求留在输入框，再次提交即可重试')
  assert.deepEqual(await send('/summarize-note 用中文', false, /上次总结还没保存/), { instruction: '用中文', retryOnly: false })
  assert.deepEqual(await send('/summarize-note 用英文', false, /当前无法总结/), { instruction: '用英文', retryOnly: true })
  assert.deepEqual(await send('/summarize-note', false, /只会重试保存/), { instruction: '', retryOnly: true })
  assert.deepEqual(await send('/summarize-note 用英文', true, /已发至边记部/), { instruction: '用英文', retryOnly: true })
  assert.deepEqual(await send('/summarize-note 用英文', false, /当前无法总结/), { instruction: '用英文', retryOnly: false })
  assert.deepEqual(await notes(), [], '要求本身不存为便笺')
})

for (const [name, respond] of [
  ['请求被拒绝', () => json(500, {})],
  ['网络中断', () => { throw new Error('offline') }],
] as const) {
  test(`带要求的总结${name}时提示并保留要求`, async t => {
    const { type, submit, snapshot, lastNotice, settle } = await commandSession(t, { summarize: async () => respond() })
    await type('/summarize-note 用英文')
    assert.equal((await submit()).kind, 'error')
    await settle(10)
    assert.match(lastNotice(), /当前无法总结/)
    assert.equal(snapshot().draft, '/summarize-note 用英文')
  })
}

for (const [reason, blocked] of [
  ['生成中', { running: true }], ['没有问答', { blank: true }],
  ['有待处理消息', { unsettled: true }], ['有附件', { attachments: ['attachment-1'] }],
] as const) {
  test(`/summarize-note 在${reason}时提示原因，也不回落到普通发送`, async t => {
    const { type, submit, snapshot, lastNotice, calls } = await commandSession(t, blocked)
    await type('/summarize-note 用英文', blocked.attachments)
    assert.equal((await submit()).kind, 'error')
    assert.match(lastNotice(), /当前无法总结/)
    assert.equal(snapshot().draft, '/summarize-note 用英文')
    assert.deepEqual(snapshot().attachmentIds, blocked.attachments ?? [])
    assert.equal(calls.some(call => call.url.endsWith('/summary')), false)
  })
}

const REPLY_ACTIONS = 'conversation.chat.assistant-actions'

/** Mount the action rows of two replies, followed by a turn that ended without reply text. */
async function replySession(t, options = {}) {
  const session = await commandSession(t, options)
  const { React, act, window, registered } = session
  const entry = registered.find(({ meta }) => meta.name === REPLY_ACTIONS)
  const tail = messageId => ({ data: new Map([['turn-tail', { closing: messageId ? { finalNode: { messageId } } : null }]]) })
  const chat = { timeline: { turnOrder: [1, 2, 3], turns: new Map([[1, tail('reply-1')], [2, tail('reply-2')], [3, tail()]]) } }
  const props = {
    ...entry.meta.inject('session-1'),
    sessionId: 'session-1',
    useChat: select => select(chat),
    useSessions: select => select({ byId: options.missing ? {} : { 'session-1': { origin: options.origin } } }),
    useWorkspaces: select => select({ archivedSessionIds: options.archived ? ['session-1'] : [] }),
    useSession: select => select({ openState: 'open', inbox: { hasUnsettled: !!options.unsettled }, running: options.running }),
    useConversation: select => select({ views: new Map([['chat', {
      navigation: { items: () => [{ turn: 1, prompt: '问题', response: '回答' }] },
      timeline: { turns: new Map([[1, { end: { data: { reason: { kind: 'completed' } } } }]]) },
    }]]) }),
  }
  const container = window.document.createElement('div')
  window.document.body.append(container)
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(container)
  await act(async () => root.render(['reply-1', 'reply-2'].map(messageId =>
    React.createElement('div', { key: messageId, 'data-reply': messageId }, React.createElement(entry.component, { ...props, messageId })))))
  const button = (reply = 'reply-2') => container.querySelector(`[data-reply="${reply}"] button`)
  const click = async () => {
    await act(async () => { button().click() })
    await session.settle(20)
  }
  return { ...session, order: entry.meta.order, button, click, unmount: () => act(async () => root.unmount()) }
}

test('最后一条回复的按钮按默认写法总结，进行中不重复执行，也不动输入框的草稿和附件', async t => {
  const result = Promise.withResolvers()
  const requests = []
  const { type, button, click, act, settle, toast, snapshot, order, unmount } = await replySession(t, { summarize: request => {
    requests.push(request)
    return result.promise
  } })
  assert.ok(order > 20 && order < 30, '排在朗读和翻译之后、新开会话的按钮之前')
  assert.ok(!button('reply-1'), '较早的回复不带按钮')
  assert.equal(button().getAttribute('aria-label'), '总结至边记部')
  await type('下一条消息', ['attachment-1'])
  await click()
  assert.ok(button().hasAttribute('data-action-ongoing'))
  await click()
  assert.deepEqual(requests, [{ sessionId: 'session-1', locale: 'zh', instruction: '', retryOnly: false }])
  await act(async () => result.resolve(json(200, { outcome: 'saved' })))
  await settle(20)
  assert.match(toast(), /已发至边记部/)
  assert.equal(button().hasAttribute('data-action-ongoing'), false)
  assert.equal(snapshot().draft, '下一条消息')
  assert.deepEqual(snapshot().attachmentIds, ['attachment-1'])
  await unmount()
})

test('/summarize-note 生成但未保存的摘要可由回复按钮重试保存', async t => {
  const requests = []
  const { act, locale, type, submit, click, lastNotice, settle, toast, unmount } = await replySession(t, { summarize: request => {
    requests.push(request)
    return json(200, { outcome: requests.length === 1 ? 'retry-save' : 'saved' })
  } })
  await type('/summarize-note 用英文')
  assert.equal((await submit()).kind, 'error')
  await settle(20)
  assert.match(lastNotice(), /只会重试保存/)
  await act(async () => { locale.setLocale('en') })
  await click()
  assert.deepEqual(requests[1], { sessionId: 'session-1', locale: 'en', instruction: '', retryOnly: true })
  assert.match(toast(), /Sent to Sideby Note/)
  await unmount()
})

test('会话忙碌时回复按钮说明原因，点击不发起总结', async t => {
  const { button, click, calls, window, unmount } = await replySession(t, { running: true })
  assert.equal(button().getAttribute('aria-disabled'), 'true')
  assert.match(window.document.getElementById(button().getAttribute('aria-describedby')).textContent, /当前无法总结/)
  await click()
  assert.equal(calls.some(call => call.url.endsWith('/summary')), false)
  await unmount()
})

for (const [name, options] of [
  ['子代理会话', { origin: 'subagent' }],
  ['已归档会话', { archived: true }],
  ['不在会话列表中的预览', { missing: true }],
] as const) {
  test(`${name}的回复不显示总结按钮`, async t => {
    const { button, unmount } = await replySession(t, options)
    assert.ok(!button())
    await unmount()
  })
}

test('卸载回复按钮时中止总结请求，迟到的结果不提示', async t => {
  const result = Promise.withResolvers()
  let signal
  const { click, act, settle, toast, slotDisposers, unmount } = await replySession(t, { summarize: (_request, init) => {
    signal = init.signal
    return result.promise
  } })
  await click()
  assert.equal(signal.aborted, false)
  slotDisposers.get(REPLY_ACTIONS)()
  assert.equal(signal.aborted, true)
  await act(async () => result.resolve(json(200, { outcome: 'saved' })))
  await settle(20)
  assert.equal(toast(), undefined)
  await unmount()
})

test('save_sideby_summary 通过 tool.call.toolview 渲染本地化边记部工具行并覆盖各状态', async t => {
  const app = await bootBundle(t, { locale: 'zh' })
  const entry = app.registered.find(item => item.meta.name === 'tool.call.toolview' && item.meta.key === 'save_sideby_summary')
  assert.ok(entry, 'tool.call.toolview entry for save_sideby_summary must be registered')
  assert.equal(entry.meta.locale, 'dsh-sideby-note')

  const host = app.document.createElement('div')
  app.document.body.appendChild(host)
  const root = app.ReactDOMClient.createRoot(host)
  const unmount = () => app.act(async () => { root.unmount() })
  try {

  let inspected = 0
  const useDisclosure = () => {
    const [expanded, setExpanded] = app.React.useState(false)
    return { expanded, toggle: () => setExpanded(value => !value) }
  }

  // 1. preparing 阶段：显示运行态且不可展开
  await app.act(async () => {
    root.render(app.React.createElement(entry.component, {
      phase: 'preparing',
      callId: 'c-1',
      toolName: 'save_sideby_summary',
      block: { callId: 'c-1', name: 'save_sideby_summary', phase: 'preparing', time: 1, args: { text: () => undefined } },
      useDisclosure,
    }))
  })
  assert.equal(host.querySelector('[data-tool="save_sideby_summary"]')?.getAttribute('data-state'), 'preparing')
  assert.equal(host.querySelector('[data-test-disclosure-title]')?.textContent, '保存至边记部')
  assert.equal(host.querySelector('[data-test-disclosure-row]')?.hasAttribute('disabled'), true)
  assert.doesNotMatch(host.textContent ?? '', /save_sideby_summary/)

  // 2. start 阶段：流式显示摘要正文
  await app.act(async () => {
    root.render(app.React.createElement(entry.component, {
      phase: 'start',
      callId: 'c-2',
      toolName: 'save_sideby_summary',
      block: {
        callId: 'c-2',
        name: 'save_sideby_summary',
        phase: 'start',
        argsRaw: '{"text":"修复订单 CSV 乱码"}',
        args: { text: key => key === 'text' ? '修复订单 CSV 乱码' : undefined },
        time: 2,
        subCalls: [],
      },
      useDisclosure,
    }))
  })
  assert.equal(host.querySelector('[data-tool="save_sideby_summary"]')?.getAttribute('data-state'), 'running')
  assert.equal(host.querySelector('.dsh-an-toolSummary')?.textContent, '修复订单 CSV 乱码')

  // 3. result 成功（带 presentationMeta）：折叠显示标题，展开显示便笺正文、保存结果与查看按钮
  await app.act(async () => {
    root.render(app.React.createElement(entry.component, {
      phase: 'result',
      callId: 'c-3',
      toolName: 'save_sideby_summary',
      block: {
        kind: 'tool-result',
        callId: 'c-3',
        call: { name: 'save_sideby_summary', argsRaw: '{"text":"修复订单 CSV 乱码"}' },
        content: [{ type: 'text', text: 'Saved to Sideby Note.' }],
        meta: { text: '修复订单 CSV 乱码', outcome: 'saved' },
        isError: false,
        subCalls: [],
      },
      useDisclosure,
      inspect: () => { inspected++ },
    }))
  })
  assert.equal(host.querySelector('[data-tool="save_sideby_summary"]')?.getAttribute('data-state'), 'ok')
  assert.equal(host.querySelector('.dsh-an-toolSummary')?.textContent, '修复订单 CSV 乱码')
  assert.ok(host.querySelector('.dsh-an-toolCard') == null, 'expanded card stays closed until clicked')
  await app.act(async () => {
    host.querySelector('[data-test-disclosure-row]').click()
  })
  assert.match(host.querySelector('.dsh-an-toolCard')?.textContent ?? '', /便笺.*修复订单 CSV 乱码/)
  assert.match(host.querySelector('.dsh-an-toolCard')?.textContent ?? '', /结果.*已保存到边记部/)
  await app.act(async () => {
    host.querySelector('[data-test-inspect]').click()
  })
  assert.equal(inspected, 1)

  // 4. result 待重试保存（无 meta 的历史记录也兼容）
  await app.act(async () => {
    root.render(app.React.createElement(entry.component, {
      phase: 'result',
      callId: 'c-4',
      toolName: 'save_sideby_summary',
      block: {
        kind: 'tool-result',
        callId: 'c-4',
        call: { name: 'save_sideby_summary', argsRaw: '{"text":"排查导入超时"}' },
        content: [{ type: 'text', text: 'Not saved. The summary was retained for the user to retry saving without generating again.' }],
        isError: false,
        subCalls: [],
      },
      useDisclosure,
    }))
  })
  assert.equal(host.querySelector('[data-tool="save_sideby_summary"]')?.getAttribute('data-state'), 'retry')
  assert.equal(host.querySelector('.dsh-an-toolSummary')?.textContent, '未保存，可重试 · 排查导入超时')
  assert.match(host.querySelector('.dsh-an-toolCard')?.textContent ?? '', /再次总结只会重试保存/)

  // 5. result 失败与停止（带英文槽位翻译 t 验证语言切换）
  await app.act(async () => {
    root.render(app.React.createElement(entry.component, {
      phase: 'result',
      callId: 'c-5',
      toolName: 'save_sideby_summary',
      block: {
        kind: 'tool-result',
        callId: 'c-5',
        call: { name: 'save_sideby_summary', argsRaw: '{"text":"ignored"}' },
        content: [{ type: 'text', text: 'No authorized Sideby Note summary for this turn.' }],
        isError: true,
        subCalls: [],
      },
      useDisclosure,
      t: key => ({
        'tool.summary.title': 'Save to Sideby Note',
        'tool.summary.failed': 'Failed',
        'tool.summary.note': 'Note',
        'tool.summary.result': 'Result',
      }[key] ?? key),
    }))
  })
  assert.equal(host.querySelector('[data-tool="save_sideby_summary"]')?.getAttribute('data-state'), 'error')
  assert.equal(host.querySelector('[data-test-disclosure-title]')?.textContent, 'Save to Sideby Note')
  assert.equal(host.querySelector('.dsh-an-toolSummary')?.textContent, 'No authorized Sideby Note summary for this turn.')

  await app.act(async () => {
    root.render(app.React.createElement(entry.component, {
      phase: 'result',
      callId: 'c-6',
      toolName: 'save_sideby_summary',
      block: {
        kind: 'tool-result',
        callId: 'c-6',
        call: { name: 'save_sideby_summary', argsRaw: '{"text":"中断摘要"}' },
        content: [],
        isError: true,
        error: { name: 'AbortError', code: 'interrupted' },
        subCalls: [],
      },
      useDisclosure,
    }))
  })
  assert.equal(host.querySelector('[data-tool="save_sideby_summary"]')?.getAttribute('data-state'), 'stopped')
  assert.equal(host.querySelector('.dsh-an-toolSummary')?.textContent, '已停止')
  } finally {
    await unmount()
  }
})

test('连续切换范围时旧保存响应不覆盖最新选择', async t => {
  const globalWrite = Promise.withResolvers()
  const workspaceWrite = Promise.withResolvers()
  const rejectedWrite = Promise.withResolvers()
  const staleRejectedWrite = Promise.withResolvers()
  const latestWrite = Promise.withResolvers()
  const writes = [globalWrite, workspaceWrite, rejectedWrite, staleRejectedWrite, latestWrite]
  const queue = [...writes]
  const ctx = await setup({ beforeSetPrefs: () => queue.shift()?.promise })
  t.after(async () => {
    await ctx.act(async () => { for (const write of writes) write.resolve() })
    ctx.window.close()
  })

  const { button } = await ctx.openPanel({
    useWorkspaces: select => select({ phase: 'ready', items: [{
      workspaceId: 'ws-1', title: '工作区 A', sessionIds: ['session-1'],
    }] }),
  })
  await ctx.act(async () => { button.click() })
  const scopeButton = mode => ctx.window.document.querySelector(`[data-scope-mode="${mode}"]`)
  const selectedScope = () => ctx.window.document.querySelector('[data-scope-mode][aria-pressed="true"]').dataset.scopeMode
  await ctx.act(async () => { scopeButton('global').click() })
  assert.equal(selectedScope(), 'global')
  await ctx.act(async () => { scopeButton('workspace').click() })
  assert.equal(selectedScope(), 'workspace')

  await ctx.act(async () => { globalWrite.resolve() })
  assert.equal((await ctx.store.snapshot()).data.prefs.sidebyNoteScopeMode, 'global', 'the first click was saved first')
  assert.equal(selectedScope(), 'workspace', 'the first response cannot undo the second click')

  await ctx.act(async () => { workspaceWrite.resolve() })
  assert.equal((await ctx.store.snapshot()).data.prefs.sidebyNoteScopeMode, 'workspace')
  assert.equal(selectedScope(), 'workspace')

  await ctx.act(async () => { scopeButton('global').click() })
  assert.equal(selectedScope(), 'global')
  await ctx.act(async () => { rejectedWrite.resolve(json(400, { code: 'STORE_BAD_REQUEST' })) })
  assert.equal(selectedScope(), 'workspace', 'a rejected latest selection restores the saved scope')
  assert.equal((await ctx.store.snapshot()).data.prefs.sidebyNoteScopeMode, 'workspace')

  await ctx.act(async () => { scopeButton('global').click() })
  await ctx.act(async () => { scopeButton('workspace').click() })
  await ctx.act(async () => { staleRejectedWrite.resolve(json(403, {})) })
  assert.equal(selectedScope(), 'workspace')
  assert.ok(!ctx.window.document.querySelector('.dsh-an-reconnect'), 'a superseded failure does not interrupt switching')
  await ctx.act(async () => { latestWrite.resolve() })
  assert.equal(selectedScope(), 'workspace')
  assert.equal((await ctx.store.snapshot()).data.prefs.sidebyNoteScopeMode, 'workspace')
})

test('宿主不可用时不切换并保留浏览器写入', async t => {
  const ctx = await setup({ legacyNote: true, storeDown: true })
  t.after(() => ctx.window.close())
  // The probe retries once with a 250 ms pause before refusing the switch.
  await ctx.settle(400)

  assert.equal(ctx.window.localStorage.getItem(MODE_KEY), null, 'no marker is written when the host refuses')
  const { button } = await ctx.openPanel()
  assert.equal(button.querySelector('.dsh-an-headerCount').textContent, '1')
  await ctx.act(async () => { button.click() })
  await ctx.addNote('仍然本地')

  assert.deepEqual(browserNotes(ctx.window).map(item => item.text), ['仍然本地', '旧便笺'])
  assert.deepEqual(JSON.parse(ctx.window.localStorage.getItem(SESSION_KEY)).sessions, {})
  const snapshot = await ctx.store.snapshot()
  assert.deepEqual(snapshot.data.workspaces, {}, 'no host write happened before the switch')
})

test('已切换后宿主不可用进入错误态且不改写浏览器', async t => {
  const hostNote = { id: 'host-1', text: '宿主便笺', done: false, createdAt: 2, updatedAt: 2 }
  const options = {
    legacyNote: true,
    markedHost: true,
    storeDown: true,
    storeCode: 'STORE_OPEN_FAILED',
    hostSeed: { sessions: { 'session-1': [hostNote] } },
  }
  const ctx = await setup(options)
  t.after(() => ctx.window.close())
  await ctx.settle(400)

  const { button } = await ctx.openPanel()
  assert.ok(button.querySelector('.dsh-an-headerCount') == null, 'legacy notes are not shown once the host is authoritative')
  await ctx.act(async () => { button.click() })
  const popover = ctx.window.document.querySelector('.dsh-an-popover')
  const status = popover.querySelector('.dsh-an-storageStatus')
  assert.match(status.textContent, /便笺存储暂不可用/)
  assert.match(status.textContent, /STORE_OPEN_FAILED/)
  assert.ok((popover.querySelector('.dsh-an-popFoot, details.dsh-an-footerDetails')) == null)
  assert.doesNotMatch(popover.textContent, /旧便笺/)
  const reconnect = status.querySelector('button.dsh-an-reconnect')
  assert.ok(reconnect, 'reconnection is available directly in the panel')

  const field = popover.querySelector('.dsh-an-input')
  assert.ok(status.compareDocumentPosition(field) & ctx.window.Node.DOCUMENT_POSITION_FOLLOWING,
    'the failure appears above the note composer')
  const setter = Object.getOwnPropertyDescriptor(ctx.window.HTMLTextAreaElement.prototype, 'value').set
  await ctx.act(async () => {
    setter.call(field, '不应写入')
    field.dispatchEvent(new ctx.window.Event('input', { bubbles: true }))
  })
  await ctx.act(async () => { popover.querySelector('.dsh-an-addBtn').click() })
  await ctx.settle(40)

  const legacy = ctx.window.localStorage.getItem(SESSION_KEY)
  assert.deepEqual(JSON.parse(legacy).sessions['session-1'].items.map(item => item.text), ['旧便笺'])
  assert.equal(ctx.calls.some(call => call.url === STORE_PATH && call.method === 'POST'), false)

  options.storeDown = false
  const count = ctx.calls.length
  await ctx.act(async () => { reconnect.click() })
  await ctx.settle()
  assert.ok(ctx.calls.slice(count).some(call => call.url === STORE_PATH && call.method === 'GET'))
  assert.ok((popover.querySelector('.dsh-an-storageStatus, .dsh-an-reconnect')) == null)
  assert.ok((popover.querySelector('.dsh-an-popFoot, details.dsh-an-footerDetails')) == null)
  assert.deepEqual([...popover.querySelectorAll('.dsh-an-text')].map(row => row.textContent), ['宿主便笺'])
  assert.equal(field.value, '不应写入', 'the failed draft stays available after reconnection')
  assert.equal(ctx.window.localStorage.getItem(MODE_KEY), 'host')

  await ctx.act(async () => { popover.querySelector('.dsh-an-addBtn').click() })
  await ctx.settle()
  const snapshot = await ctx.store.snapshot()
  assert.deepEqual(snapshot.data.workspaces[UNASSIGNED].items.map(item => item.text), ['不应写入', '宿主便笺'])
  assert.deepEqual(snapshot.data.sessions, {})
  assert.equal(ctx.window.localStorage.getItem(SESSION_KEY), legacy)
})

test('已连接宿主写入失败后可重新连接', async t => {
  const options = { markedHost: true, legacyNote: true }
  const ctx = await setup(options)
  t.after(() => ctx.window.close())
  const { button } = await ctx.openPanel()
  await ctx.act(async () => { button.click() })
  const popover = ctx.window.document.querySelector('.dsh-an-popover')
  assert.ok(popover.querySelector('.dsh-an-storageStatus') == null)
  const legacy = ctx.window.localStorage.getItem(SESSION_KEY)

  options.storeDown = true
  const beforeWrite = ctx.calls.length
  await ctx.addNote('连接中断期间的草稿')
  // A 503 gets one retry before the store reports the failed write.
  await ctx.settle(350)
  assert.ok(ctx.calls.slice(beforeWrite).some(call => call.url === STORE_PATH && call.method === 'POST'))
  const status = popover.querySelector('.dsh-an-storageStatus')
  assert.match(status.textContent, /STORE_UNAVAILABLE/)
  const input = popover.querySelector('.dsh-an-input')
  assert.equal(input.value, '连接中断期间的草稿')
  assert.deepEqual((await ctx.store.snapshot()).data.workspaces, {})
  assert.equal(ctx.window.localStorage.getItem(SESSION_KEY), legacy)

  options.storeDown = false
  const count = ctx.calls.length
  const reconnect = status.querySelector('button.dsh-an-reconnect')
  reconnect.focus()
  await ctx.act(async () => { reconnect.click() })
  await ctx.settle()
  assert.ok(ctx.calls.slice(count).some(call => call.url === STORE_PATH && call.method === 'GET'))
  assert.ok(popover.querySelector('.dsh-an-storageStatus') == null)
  assert.ok(ctx.window.document.activeElement === input, 'reconnection returns focus to the preserved draft')
  assert.equal(input.value, '连接中断期间的草稿')

  await ctx.act(async () => { popover.querySelector('.dsh-an-addBtn').click() })
  await ctx.settle()
  const saved = (await ctx.store.snapshot()).data.workspaces[UNASSIGNED].items
  assert.deepEqual(saved.map(item => item.text), ['连接中断期间的草稿'])
  assert.equal(ctx.window.localStorage.getItem(SESSION_KEY), legacy)
})

test('宿主已有数据时不迁移并保留本地旧副本', async t => {
  const hostNote = { id: 'host-1', text: '宿主便笺', done: false, createdAt: 2, updatedAt: 2 }
  const ctx = await setup({ legacyNote: true, hostSeed: { sessions: { 'session-1': [hostNote] } } })
  t.after(() => ctx.window.close())

  assert.equal(ctx.window.localStorage.getItem(MODE_KEY), 'host')
  assert.equal(ctx.calls.filter(call => call.method === 'POST').length, 0, 'a non-empty host is never migrated into')
  const snapshot = await ctx.store.snapshot()
  assert.deepEqual(snapshot.data.workspaces[UNASSIGNED].items.map(item => item.text), ['宿主便笺'])

  const { button } = await ctx.openPanel()
  assert.equal(button.querySelector('.dsh-an-headerCount').textContent, '1')
  await ctx.act(async () => { button.click() })
  const popover = ctx.window.document.querySelector('.dsh-an-popover')
  assert.match(popover.textContent, /宿主便笺/)
  const legacy = JSON.parse(ctx.window.localStorage.getItem(SESSION_KEY))
  assert.equal(legacy.sessions['session-1'].items[0].text, '旧便笺', 'the browser copy stays as a recovery source')
})

test('宿主文件打不开时不切换并提示', async t => {
  const ctx = await setup({ legacyNote: true, storeDown: true, storeCode: 'STORE_OPEN_FAILED' })
  t.after(() => ctx.window.close())
  await ctx.settle(400)

  assert.equal(ctx.window.localStorage.getItem(MODE_KEY), null, 'an unreadable host file is not a switch')
  const { button } = await ctx.openPanel()
  assert.equal(button.querySelector('.dsh-an-headerCount').textContent, '1')
  await ctx.act(async () => { button.click() })
  await ctx.addNote('仍然本地')

  assert.deepEqual(browserNotes(ctx.window).map(item => item.text), ['仍然本地', '旧便笺'])
  assert.deepEqual(JSON.parse(ctx.window.localStorage.getItem(SESSION_KEY)).sessions, {})
  const snapshot = await ctx.store.snapshot()
  assert.deepEqual(snapshot.data.workspaces, {}, 'no host write happened')
})

test('面板正常连接宿主时不显示页脚存储按钮且不请求路径接口', async t => {
  const ctx = await setup({ legacyNote: true })
  t.after(() => ctx.window.close())

  const { button } = await ctx.openPanel()
  await ctx.act(async () => { button.click() })
  const popover = ctx.window.document.querySelector('.dsh-an-popover')
  assert.ok((popover.querySelector('.dsh-an-popFoot, details.dsh-an-footerDetails, summary.dsh-an-storageToggle')) == null)
  assert.ok(ctx.calls.every(call => call.url === STORE_PATH))
})

test('宿主文件已被占用时停止写入', async t => {
  const ctx = await setup({ legacyNote: true, storeDown: true, storeCode: 'STORE_IN_USE' })
  t.after(() => ctx.window.close())
  await ctx.settle(400)

  assert.equal(ctx.window.localStorage.getItem(MODE_KEY), null)
  const legacy = ctx.window.localStorage.getItem(SESSION_KEY)
  const { button } = await ctx.openPanel()
  assert.ok(button.querySelector('.dsh-an-headerCount') == null)
  await ctx.act(async () => { button.click() })
  const popover = ctx.window.document.querySelector('.dsh-an-popover')
  const status = () => popover.querySelector('.dsh-an-storageStatus')
  assert.match(status().textContent, /存储正被占用/)
  assert.match(status().textContent, /STORE_IN_USE/)
  assert.doesNotMatch(popover.textContent, /旧便笺/)
  await ctx.addNote('不得改写浏览器便笺')

  const count = ctx.calls.length
  await ctx.act(async () => { status().querySelector('button.dsh-an-reconnect').click() })
  await ctx.settle(400)
  assert.ok(ctx.calls.slice(count).some(call => call.url === STORE_PATH && call.method === 'GET'))
  assert.match(status().textContent, /STORE_IN_USE/, 'the status stays visible if reconnection fails')
  assert.equal(popover.querySelector('.dsh-an-addBtn').disabled, true)
  assert.ok((popover.querySelector('.dsh-an-empty, .dsh-an-row')) == null)
  assert.equal(ctx.window.localStorage.getItem(SESSION_KEY), legacy)
  assert.equal(ctx.window.localStorage.getItem(MODE_KEY), null)
  assert.equal(ctx.calls.some(call => call.url === STORE_PATH && call.method === 'POST'), false)
})

function transferFiles(window, target, eventType, files, types = ['Files']) {
  const event = new window.Event(eventType, { bubbles: true, cancelable: true })
  const transfer = { types, files, getData: () => '' }
  Object.defineProperty(event, eventType === 'paste' ? 'clipboardData' : 'dataTransfer', { value: transfer })
  target.dispatchEvent(event)
  assert.equal(event.defaultPrevented, true)
}

function mountChatComposer({ window, composerScopes }, sessionId = 'session-1', draft = '', existingFiles = []) {
  // jsdom has no ClipboardEvent or DataTransfer constructor. The fake host
  // consumes the browser event and publishes ids like the shipped Composer.
  window.ClipboardEvent ??= class extends window.Event {
    constructor(type, init) {
      super(type, init)
      this.clipboardData = init.clipboardData
    }
  }
  window.DataTransfer ??= class {
    files = []
    items = { add: file => this.files.push(file) }
    text = ''
    setData(type, value) { assert.equal(type, 'text/plain'); this.text = value }
    getData(type) { return type === 'text/plain' ? this.text : '' }
  }
  const root = window.document.createElement('div')
  root.dataset.conversationSession = sessionId
  root.innerHTML = '<div data-composer-input contenteditable="true" role="textbox"></div>'
  window.document.body.appendChild(root)
  const editor = root.firstElementChild
  editor.getBoundingClientRect = () => ({ width: 480, height: 50 })
  const chat = { draft, files: [...existingFiles], acceptFiles: true, pastes: 0 }
  const textNode = editor.appendChild(window.document.createTextNode(draft))
  const selection = window.getSelection()
  let start = draft.length
  let end = draft.length
  // The native editor keeps its own selection until selectionchange is delivered.
  window.document.addEventListener('selectionchange', () => {
    if (selection.anchorNode === editor && selection.focusNode === editor) {
      start = end = textNode.length
    } else if (selection.anchorNode === textNode && selection.focusNode === textNode) {
      start = selection.anchorOffset
      end = selection.focusOffset
    }
  })
  chat.select = (anchor, focus) => {
    editor.focus()
    selection.setBaseAndExtent(textNode, anchor, textNode, focus)
    window.document.dispatchEvent(new window.Event('selectionchange'))
  }
  Object.defineProperty(editor, 'innerText', { get: () => chat.draft })
  const state = { getSnapshot: () => ({ draft: chat.draft, attachmentIds: chat.files.map((_, index) => String(index)) }) }
  const sessionInput = { state }
  composerScopes.set(sessionId, { get: name => name === 'conversation' ? { input: { for: () => sessionInput } } : undefined })
  editor.addEventListener('paste', event => {
    chat.pastes += 1
    const { files } = event.clipboardData
    event.preventDefault()
    if (chat.acceptFiles) chat.files.push(...files)
    const text = event.clipboardData.getData('text/plain')
    if (text) {
      const draft = chat.draft.slice(0, start) + text + chat.draft.slice(end)
      window.queueMicrotask(() => {
        chat.draft = draft
        textNode.data = draft
      })
    }
  })
  return chat
}

for (const platform of ['desktop', 'web']) {
  test(`图片右键和键盘菜单只保留一个保存入口，原生会话不受影响 (${platform})`, async t => {
    const ctx = await setup({ nativeGallery: true, imageMenu: platform })
    const { window, menu, act, settle } = ctx
    t.after(async () => { await act(async () => menu.dispose()); window.close() })
    const { button } = await ctx.openPanel()
    await act(async () => button.click())
    const panel = window.document.querySelector('.dsh-an-popover')
    await act(async () => transferFiles(window, panel.querySelector('form'), 'drop', [
      new window.File(['original'], '截图.png', { type: 'image/png' }),
    ]))
    const thumb = panel.querySelector('[data-test-native-gallery]')
    const image = thumb.querySelector('img')
    const rightClick = node => node.dispatchEvent(new window.MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 12, clientY: 24,
    }))
    const desktop = platform === 'desktop'
    const expected = ['复制图片', desktop ? '另存为…' : '下载']
    const labels = () => Array.from(menu.state().items, item => item.label)
    const menus = menu.ctx.contextMenus
    assert.equal(rightClick(panel.querySelector('.dsh-an-imageRemove')), true)
    assert.equal(rightClick(image), false)
    await settle(10)
    assert.deepEqual(labels(), expected)
    assert.equal(menu.state().point.x, 12)
    assert.ok(window.document.activeElement === thumb)
    if (desktop) {
      const popup = window.document.createElement('div')
      popup.setAttribute('role', 'menu')
      window.document.body.append(popup)
      popup.dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
      menu.select(menu.state().items[1].id)
      popup.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 1 }))
      popup.remove()
      await settle(10)
      assert.ok(panel.isConnected, 'choosing Save As keeps the note panel open')
      assert.equal(menu.saves.length, 1)
      assert.equal(menu.saves[0].mode, 'saveAs')
      assert.equal(menu.saves[0].url, image.src)
      assert.equal(menu.saves[0].name, '截图.png')
    } else menus.close()
    const key = new window.KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true })
    assert.equal(thumb.dispatchEvent(key), false)
    await settle(10)
    assert.deepEqual(labels(), expected)
    assert.equal(menu.state().point.x, thumb.getBoundingClientRect().left)
    menus.close()
    await act(async () => panel.querySelector('.dsh-an-addBtn').click())
    const saved = panel.querySelector('.dsh-an-row [data-test-native-gallery]')
    await act(async () => saved.click())
    assert.equal(rightClick(window.document.querySelector('[role="dialog"] img')), false)
    await settle(10)
    assert.deepEqual(labels(), expected)
    menus.close()
    const original = menus.resolve({ kind: 'image', value: { url: image.src, name: '截图.png' } })
    await original.ready
    assert.deepEqual(Array.from(original.source.getSnapshot(), action => action.label),
      desktop ? ['复制图片', '下载', '另存为…'] : expected)
    original.dispose()
  })

  test(`非图片附件与图片回退卡片支持右键与键盘原生菜单，保存保留原扩展名并维持浮窗打开 (${platform})`, async t => {
    const desktop = platform === 'desktop'
    let failReadId: string | undefined
    const ctx = await setup({
      nativeGallery: true,
      imageMenu: platform,
      imageMenuOptions: desktop ? { onSave: async () => ({ status: 'saved', path: '/Users/test/notes.md' }) } : undefined,
      rejectAttachmentRead: id => id === failReadId,
    })
    const { window, menu, act, settle, createdBlobs, attachments } = ctx
    if (desktop) window.document.documentElement.dataset.platform = 'darwin'
    const downloads = []
    if (!desktop) {
      const originalClick = window.HTMLAnchorElement.prototype.click
      window.HTMLAnchorElement.prototype.click = function () {
        if (this.hasAttribute('download')) {
          downloads.push({ download: this.download, href: this.href })
          return
        }
        return originalClick.call(this)
      }
      t.after(() => { window.HTMLAnchorElement.prototype.click = originalClick })
    }
    const { button, reactRoot } = await ctx.openPanel()
    t.after(async () => { await act(async () => reactRoot.unmount()); menu.dispose(); window.close() })
    await act(async () => button.click())
    const panel = window.document.querySelector('.dsh-an-popover')
    await act(async () => transferFiles(window, panel.querySelector('form'), 'drop', [
      new window.File(['# hello'], 'notes.md', { type: 'text/plain' }),
      new window.File(['wave'], '语音.wav', { type: 'audio/wav' }),
      new window.File(['all:'], 'Makefile', { type: 'application/octet-stream' }),
    ]))
    const cardOf = name => panel.querySelector(`.dsh-an-fileCard[aria-label="${name}"]`)
    const rightClick = node => node.dispatchEvent(new window.MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 18, clientY: 26,
    }))
    const expected = [desktop ? '另存为…' : '下载']
    const labels = () => Array.from(menu.state().items, item => item.label)
    const menus = menu.ctx.contextMenus

    // Non-previewable cards get a keyboard focus stop; previewable audio cards rely on their toggle button.
    const mdCard = cardOf('notes.md')
    const wavCard = cardOf('语音.wav')
    const wavButton = wavCard.closest('.dsh-an-attachment').querySelector('.dsh-an-attachmentBody')
    assert.equal(mdCard.getAttribute('tabindex'), '0')
    assert.equal(wavCard.getAttribute('tabindex'), null)
    assert.equal(rightClick(mdCard.querySelector('.dsh-an-fileCardRemove')), true, 'remove button keeps native menu')

    assert.equal(rightClick(mdCard), false)
    await settle(10)
    assert.deepEqual(labels(), expected)
    assert.equal(menu.state().point.x, 18)
    assert.equal(menu.state().point.y, 26)
    assert.ok(window.document.activeElement === mdCard)

    const popup = window.document.createElement('div')
    popup.setAttribute('role', 'menu')
    window.document.body.append(popup)
    popup.dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
    menu.select(menu.state().items[0].id)
    popup.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 1 }))
    popup.remove()
    await settle(20)
    assert.ok(panel.isConnected, 'saving a non-image attachment keeps the note popover open')
    if (desktop) {
      assert.equal(menu.saves.length, 1)
      assert.equal(menu.saves[0].mode, 'saveAs')
      assert.equal(menu.saves[0].name, 'notes.md')
      assert.equal(menu.saves[0].mediaType, undefined)
      assert.match(menu.saves[0].url, /^blob:/)
      const savedBlob = createdBlobs.get(menu.saves[0].url)
      assert.equal(await savedBlob.text(), '# hello')
      assert.equal(menu.notices.at(-1).text, '已保存')
      assert.equal(menu.notices.at(-1).ok, true)
      assert.equal(menu.notices.at(-1).action.label, '在 Finder 显示')
      await menu.notices.at(-1).action.run()
      assert.deepEqual(menu.reveals.map(entry => ({ path: entry.request.path, action: entry.request.action })), [
        { path: '/Users/test/notes.md', action: 'reveal' },
      ])
    } else {
      assert.equal(downloads.length, 1)
      assert.equal(downloads[0].download, 'notes.md')
      assert.equal(await createdBlobs.get(downloads[0].href).text(), '# hello')
      assert.equal(menu.notices.at(-1).text, '已开始下载')
    }

    // Keyboard shortcuts open the menu on both non-previewable cards and previewable audio buttons.
    const shiftF10 = () => new window.KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true })
    const contextKey = () => new window.KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true })
    assert.equal(mdCard.dispatchEvent(shiftF10()), false)
    await settle(10)
    assert.deepEqual(labels(), expected)
    assert.equal(menu.state().point.x, mdCard.getBoundingClientRect().left)
    menus.close()

    assert.equal(wavButton.dispatchEvent(contextKey()), false)
    await settle(10)
    assert.deepEqual(labels(), expected)
    assert.ok(window.document.activeElement === wavButton)
    menus.close()

    // Saved notes preserve the same native file menu, including extensionless files and failed reads.
    await act(async () => panel.querySelector('.dsh-an-addBtn').click())
    const savedMakefile = panel.querySelector('.dsh-an-row .dsh-an-fileCard[aria-label="Makefile"]')
    assert.equal(rightClick(savedMakefile), false)
    await settle(10)
    assert.deepEqual(labels(), expected)
    menu.select(menu.state().items[0].id)
    await settle(20)
    if (desktop) {
      assert.equal(menu.saves.at(-1).name, 'Makefile')
      assert.equal(menu.saves.at(-1).mediaType, undefined)
    } else {
      assert.equal(downloads.at(-1).download, 'Makefile')
    }

    // Failed read during save surfaces DSH's native failure notice without closing the panel or losing the note.
    const [mdId] = [...attachments.keys()]
    failReadId = mdId
    const savedMd = panel.querySelector('.dsh-an-row .dsh-an-fileCard[aria-label="notes.md"]')
    assert.equal(rightClick(savedMd), false)
    await settle(10)
    menu.select(menu.state().items[0].id)
    await settle(20)
    assert.equal(menu.state().notice?.success, false)
    assert.match(menu.state().notice?.text ?? '', /无法保存/)
    assert.ok(panel.isConnected)
    failReadId = undefined

    // An image whose preview fails falls back to a FileCard that still exposes the native file menu.
    await act(async () => transferFiles(window, panel.querySelector('form'), 'drop', [
      new window.File(['raw-bytes'], 'broken.png', { type: 'image/png' }),
    ]))
    const brokenImg = panel.querySelector('form .dsh-an-imageItem img')
    await act(async () => { brokenImg.dispatchEvent(new window.Event('error', { bubbles: false })) })
    const fallbackCard = panel.querySelector('form .dsh-an-imageFallback .dsh-an-fileCard[aria-label="broken.png"]')
    assert.ok(fallbackCard)
    assert.equal(rightClick(fallbackCard), false)
    await settle(10)
    assert.deepEqual(labels(), expected)
    menus.close()
  })
}

test('全部已保存附件支持原生拖出、取消释放、音频防误触及手动排序放行，上传中附件不启用菜单和拖出', async t => {
  const prepared = []
  let startResult = false
  let failPrepare = false
  let reportFailures = 0
  let holdRead: (() => void) | undefined
  const fileDrag = {
    read: () => undefined,
    actions: {
      async prepare(source, signal) {
        if (signal.aborted) throw new Error('aborted')
        if (failPrepare) throw new Error('prepare failed')
        const record = { source, signal, starts: 0, releases: 0, aborted: false }
        signal.addEventListener('abort', () => { record.aborted = true }, { once: true })
        prepared.push(record)
        return {
          start: () => { record.starts += 1; return startResult },
          release: () => { record.releases += 1 },
        }
      },
      reportFailure: () => { reportFailures += 1 },
    },
  }
  let holdNextRead = false
  const ctx = await setup({
    nativeGallery: false,
    imageMenu: 'desktop',
    fileDrag,
    holdUploads: true,
    rejectAttachmentRead: async (_id, signal) => {
      if (!holdNextRead) return false
      holdNextRead = false
      await new Promise((resolve, reject) => {
        holdRead = resolve
        signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
      return false
    },
  })
  const { window, menu, act, settle, requests, addNote } = ctx
  const { button, reactRoot } = await ctx.openPanel()
  t.after(async () => { await act(async () => reactRoot.unmount()); menu.dispose(); window.close() })
  await act(async () => button.click())
  const panel = window.document.querySelector('.dsh-an-popover')
  const pointer = (type, init = {}) => {
    const mapped = type === 'pointerenter' ? 'pointerover' : type === 'pointerleave' ? 'pointerout' : type
    return Object.assign(new window.MouseEvent(mapped, { bubbles: true, cancelable: true, ...init }), {
      pointerType: init.pointerType ?? 'mouse',
      pointerId: init.pointerId ?? 1,
    })
  }
  const drag = (type) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true })
    event.dataTransfer = { items: { clear() {} }, setData() {}, effectAllowed: '' }
    return event
  }

  // While uploading, draft attachments expose neither drag-out nor context menu.
  await act(async () => transferFiles(window, panel.querySelector('form'), 'drop', [
    new window.File(['# hello'], 'notes.md', { type: 'text/plain' }),
    new window.File(['wave'], '语音.wav', { type: 'audio/wav' }),
    new window.File(['all:'], 'Makefile', { type: 'application/octet-stream' }),
    new window.File(['png'], 'fallback.png', { type: 'image/png' }),
  ]))
  const uploadingWrap = panel.querySelector('form .dsh-an-attachment')
  assert.equal(uploadingWrap.getAttribute('draggable'), null)
  assert.equal(uploadingWrap.querySelector('.dsh-an-fileCard').getAttribute('tabindex'), null)
  assert.equal(uploadingWrap.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })), true)

  for (const request of requests) await act(async () => request.finish())
  await settle(20)

  // Fallback image thumbnail wires DraggableImage with the native fileDrag actions.
  const fallbackImg = panel.querySelector('form .dsh-an-imageItem img[data-test-draggable-image="fallback.png"]')
  assert.ok(fallbackImg)
  assert.equal(fallbackImg.getAttribute('data-test-has-file-drag'), 'true')

  const wrapOf = (root, name) => root.querySelector(`.dsh-an-fileCard[aria-label="${name}"]`).closest('.dsh-an-attachment')

  // Desktop native drag: hover prepares with original suffix/bytes; pointerleave releases; dragstart hands off & releases.
  const mdDraft = wrapOf(panel.querySelector('form'), 'notes.md')
  assert.equal(mdDraft.getAttribute('draggable'), 'true')
  await act(async () => { mdDraft.dispatchEvent(pointer('pointerenter')) })
  await settle(20)
  assert.equal(prepared.length, 1)
  assert.equal(prepared[0].source.kind, 'blob')
  assert.equal(prepared[0].source.name, 'notes.md')
  assert.equal(prepared[0].source.outputExtension, 'md')
  assert.equal(await prepared[0].source.blob.text(), '# hello')
  await act(async () => { mdDraft.dispatchEvent(pointer('pointerleave', { buttons: 0 })) })
  assert.equal(prepared[0].releases, 1)

  // Extensionless application/octet-stream suppresses MIME fallback so Makefile is not renamed to Makefile.bin.
  const makefileDraft = wrapOf(panel.querySelector('form'), 'Makefile')
  await act(async () => { makefileDraft.dispatchEvent(pointer('pointerenter')) })
  await settle(20)
  assert.equal(prepared.at(-1).source.name, 'Makefile')
  assert.equal(prepared.at(-1).source.outputExtension, undefined)
  assert.equal(prepared.at(-1).source.mediaType, '')
  assert.equal(prepared.at(-1).source.blob.type, '')
  const nativeStart = drag('dragstart')
  await act(async () => { makefileDraft.dispatchEvent(nativeStart) })
  assert.equal(nativeStart.defaultPrevented, true, 'native Desktop drag prevents default browser drag')
  assert.equal(prepared.at(-1).starts, 1)
  assert.equal(prepared.at(-1).releases, 1)

  // Dragging starting from the remove button is rejected without launching native drag.
  await act(async () => { mdDraft.dispatchEvent(pointer('pointerenter')) })
  await settle(20)
  const beforeRemoveDrag = prepared.at(-1).starts
  const removeDrag = drag('dragstart')
  await act(async () => { mdDraft.querySelector('.dsh-an-fileCardRemove').dispatchEvent(removeDrag) })
  assert.equal(removeDrag.defaultPrevented, true)
  assert.equal(prepared.at(-1).starts, beforeRemoveDrag)

  // Hover-leave aborts an in-flight host read before fileDrag.prepare is even invoked.
  const preparedBeforeAbort = prepared.length
  holdNextRead = true
  await act(async () => { mdDraft.dispatchEvent(pointer('pointerenter')) })
  await act(async () => { mdDraft.dispatchEvent(pointer('pointerleave', { buttons: 0 })) })
  holdRead?.()
  await settle(20)
  assert.equal(prepared.length, preparedBeforeAbort)

  // Failed preparation stays quiet on hover and surfaces reportFailure only on an explicit drag gesture.
  failPrepare = true
  await act(async () => { mdDraft.dispatchEvent(pointer('pointerenter')) })
  await settle(20)
  assert.equal(reportFailures, 0)
  const failedDrag = drag('dragstart')
  await act(async () => { mdDraft.dispatchEvent(failedDrag) })
  assert.equal(failedDrag.defaultPrevented, true)
  assert.equal(reportFailures, 1)
  failPrepare = false
  await act(async () => { mdDraft.dispatchEvent(pointer('pointerleave', { buttons: 0 })) })

  // Web drag (start returns true) keeps drag open until dragend, and suppresses the trailing click on audio cards.
  startResult = true
  const wavDraft = wrapOf(panel.querySelector('form'), '语音.wav')
  const wavToggle = wavDraft.querySelector('.dsh-an-attachmentBody')
  assert.equal(wavToggle.getAttribute('draggable'), 'true')
  await act(async () => { wavDraft.dispatchEvent(pointer('pointerenter')) })
  await settle(20)
  await act(async () => { wavToggle.dispatchEvent(pointer('pointerdown', { button: 0 })) })
  const webDrag = drag('dragstart')
  await act(async () => { wavToggle.dispatchEvent(webDrag) })
  assert.equal(webDrag.defaultPrevented, false)
  assert.equal(prepared.at(-1).starts, 1)
  assert.equal(prepared.at(-1).releases, 0)
  await act(async () => { wavToggle.dispatchEvent(drag('dragend')) })
  assert.equal(prepared.at(-1).releases, 1)
  await act(async () => { wavToggle.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })) })
  assert.equal(wavToggle.getAttribute('aria-expanded'), 'false', 'dragging an audio card must not toggle preview open')
  await act(async () => { wavToggle.dispatchEvent(pointer('pointerdown', { button: 0 })) })
  await act(async () => { wavToggle.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })) })
  assert.equal(wavToggle.getAttribute('aria-expanded'), 'true', 'plain click still opens the inline audio preview')

  // Manual row reorder must not hijack pointerdown/drag on draggable attachment cards, while text drag still reorders.
  await act(async () => panel.querySelector('.dsh-an-addBtn').click())
  await addNote('第二条便笺')
  const sortSelect = panel.querySelector('.dsh-an-sectionSort')
  await act(async () => {
    sortSelect.value = 'manual'
    sortSelect.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  const rows = [...panel.querySelectorAll('.dsh-an-rows > .dsh-an-row')]
  const attachmentRow = rows.find(row => row.querySelector('.dsh-an-fileCard[aria-label="notes.md"]'))
  assert.equal(attachmentRow.getAttribute('data-sortable'), 'true')
  const savedMdCard = attachmentRow.querySelector('.dsh-an-fileCard[aria-label="notes.md"]')
  const cardDown = pointer('pointerdown', { button: 0, clientY: 10 })
  await act(async () => { savedMdCard.dispatchEvent(cardDown) })
  assert.equal(cardDown.defaultPrevented, false, 'useRowReorder must let draggable attachment cards handle drag-out')
  await act(async () => { attachmentRow.dispatchEvent(pointer('pointermove', { button: 0, clientY: 80 })) })
  assert.equal(attachmentRow.dataset.dragging, undefined)

  const textRow = rows.find(row => row.querySelector('.dsh-an-text'))
  const textDown = pointer('pointerdown', { button: 0, clientY: 10 })
  await act(async () => { textRow.querySelector('.dsh-an-text').dispatchEvent(textDown) })
  assert.equal(textDown.defaultPrevented, true, 'dragging note text still activates row reorder')
  await act(async () => { textRow.dispatchEvent(pointer('pointercancel')) })

  // Global main panel wires the exact same drag-out and native file menu providers.
  const { main, reactRoot: mainRoot } = await ctx.openMain()
  const mainMdWrap = wrapOf(main, 'notes.md')
  assert.equal(mainMdWrap.getAttribute('draggable'), 'true')
  assert.equal(mainMdWrap.querySelector('.dsh-an-fileCard').getAttribute('tabindex'), '0')
  assert.equal(mainMdWrap.querySelector('.dsh-an-fileCard').dispatchEvent(
    new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 14, clientY: 22 }),
  ), false)
  await settle(10)
  assert.deepEqual(Array.from(menu.state().items, item => item.label), ['另存为…'])
  menu.ctx.contextMenus.close()
  await act(async () => mainRoot.unmount())
})

test('附件可选择粘贴拖放并随便笺恢复', async t => {
  let nativeImage: File
  const ctx = await setup({ nativeGallery: true, fileDrag: { read: () => nativeImage } })
  const { window, act, store } = ctx
  nativeImage = new window.File(['original image'], '截图.png', { type: 'image/png' })
  t.after(() => window.close())
  const composer = mountChatComposer(ctx)
  const { button } = await ctx.openPanel()
  const panel = () => window.document.querySelector('.dsh-an-popover')
  const toggle = () => act(async () => { button.click() })
  await toggle()
  assert.equal(panel().querySelector('.dsh-an-input').placeholder, '随手记一条')
  assert.ok(panel().querySelector('.dsh-an-destination') == null)

  const select = (name, type) => {
    const picker = panel().querySelector('input[type=file]')
    Object.defineProperty(picker, 'files', { configurable: true, value: [new window.File(['file'], name, { type })] })
    picker.dispatchEvent(new window.Event('change', { bubbles: true }))
  }
  await act(async () => transferFiles(window, panel().querySelector('form'), 'drop', [], ['application/x-dsh-file']))
  assert.equal(panel().querySelector('.dsh-an-input').placeholder, '', 'attachments hide the composer placeholder even without text')
  assert.equal(ctx.requests[0].file, nativeImage, 'intake uses the stored original from the native drag service')
  await act(async () => transferFiles(window, panel().querySelector('textarea'), 'paste', [new window.File(['audio'], '语音.wav', { type: 'audio/wav' })]))
  await act(async () => transferFiles(window, panel().querySelector('form'), 'drop', [new window.File(['video'], '录屏.mp4', { type: 'video/mp4' })]))
  await act(async () => select('数据.csv', 'text/csv'))
  const draftRail = () => panel().querySelector('form [role="group"][aria-label="附件"]')
  const attachmentNames = container => {
    assert.ok((container.querySelector('[download], [aria-label^="下载 "]')) == null)
    return [...container.querySelectorAll('.dsh-an-imageItem img, .dsh-an-fileCardName')]
      .map(node => node.alt ?? node.textContent)
  }
  const draftNames = () => draftRail() ? attachmentNames(draftRail()) : []
  assert.deepEqual(draftNames(), ['截图.png', '语音.wav', '录屏.mp4', '数据.csv'])
  const thumbnail = draftRail().querySelector('[aria-label="预览 截图.png"]')
  const image = thumbnail.querySelector('img')
  assert.equal(thumbnail.hasAttribute('data-test-native-gallery'), true)
  await act(async () => { thumbnail.click() })
  const previewDialog = () => window.document.querySelector('[role="dialog"][aria-label="预览 截图.png"]')
  const mouseClick = target => act(async () => {
    target.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 1 }))
    await new Promise(resolve => window.setTimeout(resolve, 0))
  })
  const mouseDialog = previewDialog()
  assert.equal(mouseDialog.querySelector('img').src, image.src)
  assert.equal(panel().contains(mouseDialog), false, 'the native viewer is portaled outside the panel DOM')
  await mouseClick(mouseDialog.querySelector('img'))
  assert.ok(previewDialog() === mouseDialog)
  assert.ok(panel())
  await mouseClick(mouseDialog.querySelector('button'))
  assert.ok(previewDialog() == null)
  assert.ok(panel(), 'closing the viewer with a mouse click leaves the panel open')
  assert.ok(window.document.activeElement === thumbnail)
  await act(async () => { thumbnail.click() })
  const dialog = previewDialog()
  await act(async () => {
    dialog.dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
    dialog.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  assert.equal(dialog.isConnected, false)
  assert.ok(panel())
  assert.ok(window.document.activeElement === thumbnail)
  const rail = draftRail()
  Object.defineProperties(rail, { clientWidth: { value: 240 }, scrollWidth: { value: 990 } })
  let page
  rail.scrollBy = options => { page = options }
  rail.scrollLeft = 0
  await act(async () => { rail.dispatchEvent(new window.Event('scroll')) })
  const next = rail.parentElement.querySelector('[aria-label="向右滚动附件"]')
  assert.ok(next)
  await act(async () => { next.click() })
  assert.equal(page.left, 200)
  assert.equal(page.behavior, 'smooth')
  await toggle()
  assert.deepEqual(ctx.revokedPreviews, [image.src])
  await toggle()
  assert.deepEqual(draftNames(), ['截图.png', '语音.wav', '录屏.mp4', '数据.csv'])
  await act(async () => { draftRail().querySelector('img').dispatchEvent(new window.Event('error')) })
  assert.ok((draftRail().querySelector('button[aria-label="预览 截图.png"]')) == null)
  assert.ok(draftRail().querySelector('[data-file-type-path="截图.png"]'))
  assert.equal(draftRail().querySelector('[role="status"]').textContent, '无法预览')
  assert.deepEqual(draftNames(), ['截图.png', '语音.wav', '录屏.mp4', '数据.csv'])
  await act(async () => { panel().querySelector('[aria-label="移除 数据.csv"]').click() })
  await act(async () => { panel().querySelector('.dsh-an-addBtn').click() })
  assert.deepEqual(draftNames(), [])
  assert.equal(panel().querySelector('.dsh-an-input').placeholder, '随手记一条', 'submitting attachments restores the placeholder')
  const note = (await store.snapshot()).data.workspaces[UNASSIGNED].items[0]
  assert.equal(note.text, '')
  assert.deepEqual(note.attachments.map(attachment => attachment.name), ['截图.png', '语音.wav', '录屏.mp4'])
  const checkSavedImage = async row => {
    assert.deepEqual(attachmentNames(row), ['截图.png', '语音.wav', '录屏.mp4'])
    assert.ok((row.querySelector('[aria-label="移除 截图.png"]')) == null)
    const thumb = row.querySelector('button[aria-label="预览 截图.png"]')
    assert.equal(thumb.hasAttribute('data-test-native-gallery'), true)
    const original = thumb.querySelector('img')
    await act(async () => { thumb.click() })
    const lightbox = window.document.querySelector('[role="dialog"][aria-label="预览 截图.png"]')
    assert.equal(lightbox.querySelector('img').src, original.src)
    await act(async () => {
      lightbox.dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
      lightbox.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    assert.equal(lightbox.isConnected, false)
    assert.ok(window.document.activeElement === thumb)
    return original.src
  }
  const row = panel().querySelector('.dsh-an-row')
  const openImageUrl = await checkSavedImage(row)
  const previews = [...row.querySelectorAll('button.dsh-an-attachmentBody')]
  for (const [index, media] of ['audio[controls]', 'video[controls]'].entries()) {
    const trigger = previews[index]
    await act(async () => { trigger.click() })
    assert.deepEqual(previews.filter(button => button.getAttribute('aria-expanded') === 'true'), [trigger])
    assert.equal(row.querySelectorAll('.dsh-an-attachmentPreview').length, 1)
    const preview = window.document.getElementById(trigger.getAttribute('aria-controls'))
    assert.ok(preview.closest('li') === trigger.closest('li').nextElementSibling)
    assert.ok(preview.querySelector(media))
  }
  await act(async () => { previews[1].click() })
  assert.ok(row.querySelector('.dsh-an-attachmentPreview') == null)
  assert.deepEqual(ctx.previewUrls.slice(-3), ['image/png', 'audio/wav', 'video/mp4'])
  const reads = ctx.calls.filter(call => call.url.startsWith('/dsh-sideby-note/attachments?'))
  assert.deepEqual(reads.slice(-3).map(call => call.url), note.attachments.map(({ id }) => `/dsh-sideby-note/attachments?id=${id}`))
  await act(async () => { row.querySelector('[aria-label="填入"]').click() })
  assert.deepEqual(composer.files.map(file => file.name), ['截图.png', '语音.wav', '录屏.mp4'])
  assert.equal(composer.draft, '')
  assert.ok(ctx.revokedPreviews.includes(openImageUrl))
  const archiveToggle = [...panel().querySelectorAll('.dsh-an-doneToggle')].find(button => button.textContent.includes('归档'))
  if (archiveToggle.getAttribute('aria-expanded') === 'false') await act(async () => { archiveToggle.click() })
  const archive = panel().querySelector('.dsh-an-rowArchived')
  const archivedImageUrl = await checkSavedImage(archive)
  await pressRowButton(act, archive, '退回')
  assert.ok(ctx.revokedPreviews.includes(archivedImageUrl))
  assert.deepEqual(draftNames(), ['截图.png', '语音.wav', '录屏.mp4'])
  assert.equal(panel().querySelector('.dsh-an-input').placeholder, '', 'recalling attachment-only notes keeps the placeholder hidden')
  assert.deepEqual((await store.snapshot()).data.workspaces[UNASSIGNED].items, [])
})

async function addNoteWithFiles(ctx, text, files) {
  const panel = ctx.window.document.querySelector('.dsh-an-popover')
  await ctx.act(async () => transferFiles(ctx.window, panel.querySelector('form'), 'drop', files))
  await ctx.addNote(text)
  return panel.querySelector('.dsh-an-row:not(.dsh-an-rowArchived) .dsh-an-insert')
}

const openHostNotes = async ctx => {
  const { button } = await ctx.openPanel()
  await ctx.act(async () => { button.click() })
}

test('填入保留正文和全部原文件', async t => {
  const ctx = await setup()
  const { window, act, store } = ctx
  t.after(() => window.close())
  const oldFile = new window.File(['original'], '已有.txt')
  const chat = mountChatComposer(ctx, 'session-1', '原草稿\n', [oldFile])
  await openHostNotes(ctx)
  const originals = [
    new window.File(['image'], '截图.png', { type: 'image/png' }),
    new window.File(['audio'], '录音.wav', { type: 'audio/wav' }),
    new window.File(['video'], '录屏.mp4', { type: 'video/mp4' }),
    new window.File(['data'], '数据.csv', { type: 'text/csv' }),
  ]
  const insert = await addNoteWithFiles(ctx, '便笺正文', originals)
  assert.equal(insert.getAttribute('aria-label'), '填入')
  chat.select(0, 1)
  await act(async () => { insert.click() })
  assert.equal(chat.draft, '原草稿\n便笺正文')
  assert.equal(chat.files[0], oldFile)
  for (const [index, original] of originals.entries()) {
    const inserted = chat.files[index + 1]
    assert.equal(inserted.name, original.name)
    assert.equal(inserted.type, original.type)
    assert.equal(await inserted.text(), await original.text())
  }
  assert.equal(chat.files.length, 5)
  assert.equal((await store.snapshot()).data.workspaces[UNASSIGNED].items[0].done, true)

  const onlyFiles = await addNoteWithFiles(ctx, '', [originals[1]])
  await act(async () => { onlyFiles.click() })
  assert.equal(chat.draft, '原草稿\n便笺正文')
  assert.equal(chat.files.at(-1).name, '录音.wav')
  assert.ok((await store.snapshot()).data.workspaces[UNASSIGNED].items.every(item => item.done))
})

test('附件不可用或拒收时保留待续便笺', async t => {
  let readFails = false
  const ctx = await setup({ rejectAttachmentRead: id => readFails && id.endsWith('2') })
  const { window, act, store } = ctx
  t.after(() => window.close())
  const chat = mountChatComposer(ctx, 'session-1', '原草稿')
  await openHostNotes(ctx)
  const insert = await addNoteWithFiles(ctx, '带两个文件', [
    new window.File(['audio'], '录音.wav', { type: 'audio/wav' }),
    new window.File(['data'], '文件.txt'),
  ])
  readFails = true
  await act(async () => { insert.click() })
  assert.equal(chat.draft, '原草稿')
  assert.equal(chat.pastes, 0)
  assert.equal((await store.snapshot()).data.workspaces[UNASSIGNED].items[0].done, false)
  const toast = () => window.document.querySelector('[data-test-toast]').textContent
  assert.match(toast(), /无法读取便笺附件/)

  readFails = false
  chat.acceptFiles = false
  await act(async () => { insert.click() })
  assert.equal(chat.draft, '原草稿')
  assert.deepEqual(chat.files, [])
  assert.equal((await store.snapshot()).data.workspaces[UNASSIGNED].items[0].done, false)
  assert.match(toast(), /无法接收这组附件/)

  chat.acceptFiles = true
  await act(async () => { insert.click() })
  assert.equal(chat.draft, '原草稿\n带两个文件')
  assert.deepEqual(chat.files.map(file => file.name), ['录音.wav', '文件.txt'])
  assert.equal((await store.snapshot()).data.workspaces[UNASSIGNED].items[0].done, true)
})

test('附件读取期间切换会话不写错草稿', async t => {
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  let reads = 0
  const ctx = await setup({ rejectAttachmentRead: async (_id, signal) => {
    reads += 1
    entered.resolve(signal)
    await release.promise
    return false
  } })
  const { window, act, store } = ctx
  t.after(() => window.close())
  const first = mountChatComposer(ctx, 'session-1', '原会话')
  const second = mountChatComposer(ctx, 'session-2', '新会话')
  await openHostNotes(ctx)
  const insert = await addNoteWithFiles(ctx, '等待附件读取', [new window.File(['audio'], '录音.wav', { type: 'audio/wav' })])
  await act(async () => { insert.click(); insert.click() })
  const signal = await entered.promise
  assert.equal(reads, 1)
  assert.equal(insert.getAttribute('aria-busy'), 'true')
  await ctx.openPanel({ sessionId: 'session-2' })
  assert.equal(signal.aborted, true)
  await act(async () => { release.resolve() })
  assert.deepEqual([first.draft, second.draft], ['原会话', '新会话'])
  assert.equal(first.pastes + second.pastes, 0)
  assert.equal((await store.snapshot()).data.workspaces[UNASSIGNED].items[0].done, false)
})

test('archive retry keeps the completed handoff and only retries the store write', async t => {
  let failArchive = true
  const ctx = await setup({ beforeStoreWrite: op => {
    if (failArchive && op.upserts?.some(item => item.done)) return json(400, { ok: false, code: 'STORE_FAILED' })
  } })
  const { window, act, store } = ctx
  t.after(() => window.close())
  const chat = mountChatComposer(ctx, 'session-1', '原草稿')
  await openHostNotes(ctx)
  const insert = await addNoteWithFiles(ctx, '只填入一次', [new window.File(['original'], '文件.txt')])
  await act(async () => { insert.click() })
  assert.equal(chat.draft, '原草稿\n只填入一次')
  assert.equal(chat.files.length, 1)
  assert.equal((await store.snapshot()).data.workspaces[UNASSIGNED].items[0].done, false)
  const receiptKey = 'dsh.sideby-note.archive-retries'
  assert.ok(window.sessionStorage.getItem(receiptKey))

  const button = window.document.querySelector('.dsh-an-headerBtn')
  await act(async () => button.click())
  await act(async () => button.click())
  failArchive = false
  await act(async () => window.document.querySelector('[aria-label="重试归档"]').click())
  assert.equal(chat.draft, '原草稿\n只填入一次')
  assert.equal(chat.files.length, 1)
  assert.equal(chat.pastes, 2)
  assert.equal((await store.snapshot()).data.workspaces[UNASSIGNED].items[0].done, true)
  assert.equal(window.sessionStorage.getItem(receiptKey), null)
})

test('拒绝无效附件并保留上传失败前的草稿', async t => {
  const ctx = await setup({ holdUploads: true })
  const { window, act, calls, requests } = ctx
  t.after(() => window.close())
  const { button } = await ctx.openPanel()
  await act(async () => { button.click() })
  const textarea = window.document.querySelector('.dsh-an-input')
  const form = textarea.closest('form')
  const uploads = () => calls.filter(call => call.url === '/dsh-sideby-note/attachments' && call.method === 'POST')
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(textarea, '先留在这里')
    textarea.dispatchEvent(new window.Event('input', { bubbles: true }))
    transferFiles(window, form, 'drop', [new window.File([], '空文件.txt')])
  })
  assert.equal(uploads().length, 0)
  await act(async () => transferFiles(window, form, 'drop', [
    new window.File(['data'], '读不到.txt'), new window.File(['more'], '取消.txt'),
  ]))
  assert.equal(uploads().length, 2)
  await act(async () => requests[0].progress(2))
  assert.equal(form.querySelector('[role="progressbar"][aria-label="读不到.txt"]').getAttribute('aria-valuenow'), '50')
  assert.equal(form.querySelector('[role="progressbar"][aria-label="取消.txt"]').getAttribute('aria-valuenow'), null)
  await act(async () => form.querySelector('[aria-label="移除 取消.txt"]').click())
  assert.equal(requests[1].aborted, true)
  await act(async () => { requests[1].finish(); requests[0].finish(502) })
  assert.equal(textarea.value, '先留在这里')
  assert.equal(form.querySelector('.dsh-an-addBtn').disabled, true)
  await act(async () => button.click())
  await act(async () => button.click())
  const reopened = window.document.querySelector('.dsh-an-popover form')
  await act(async () => reopened.querySelector('[aria-label="重新上传 读不到.txt"]').click())
  assert.equal(uploads().length, 3)
  assert.equal(requests[2].file, requests[0].file)
  await act(async () => requests[2].finish())
  assert.deepEqual([...reopened.querySelectorAll('.dsh-an-fileCard[data-state="ready"]')].map(card => card.getAttribute('aria-label')), ['读不到.txt'])
  assert.ok(reopened.querySelector('[download]') == null)
  assert.equal(reopened.querySelector('.dsh-an-addBtn').disabled, false)
})

test('附件在临时工作区上传，返回原工作区后保存不串会话并提示真实去向', async t => {
  const ctx = await setup({ holdUploads: true })
  const { window, act, store, requests } = ctx
  t.after(() => window.close())
  const items = [{ workspaceId: 'ws-1', title: 'Alpha', sessionIds: ['session-1'] },
    { workspaceId: 'ws-2', title: 'Beta', sessionIds: [] }]
  const { button } = await ctx.openPanel({ useWorkspaces: select => select({ items, phase: 'ready' }) })
  await act(async () => button.click())
  const panel = window.document.querySelector('.dsh-an-popover')
  const chooseDest = async id => {
    await act(async () => panel.querySelector('form .dsh-an-workspacePickerBtn').click())
    await act(async () => panel.querySelector(`[role="menuitem"][data-menu-id="${id}"]`).click())
  }
  const chooseFilter = async id => {
    await act(async () => panel.querySelector('.dsh-an-scopePicker button').click())
    await act(async () => panel.querySelector(`[role="menuitem"][data-menu-id="${id}"]`).click())
  }
  await chooseDest('ws-2')
  await act(async () => transferFiles(window, panel.querySelector('form'), 'drop', [new window.File(['data'], '跨区.txt')]))
  await chooseFilter('ws-1')
  await act(async () => requests[0].finish())
  await act(async () => panel.querySelector('.dsh-an-addBtn').click())
  const saved = (await store.snapshot()).data.workspaces['ws-2'].items[0]
  assert.equal(saved.attachments[0].name, '跨区.txt')
  assert.equal(saved.linkedSessionId, undefined)
  assert.equal(window.document.querySelector('[data-test-toast]').textContent, '已记到Beta，可在全局查看')
})

test('宿主模式归属菜单支持原地改绑与跨工作区迁移提示', async t => {
  const ctx = await setup()
  const { window, act, store, addNote } = ctx
  t.after(() => window.close())
  const workspaces = [{ workspaceId: 'ws-1', title: 'Alpha', sessionIds: ['session-1'] }]
  const useWorkspaces = select => select({ items: workspaces, phase: 'ready' })
  const { button } = await ctx.openPanel({ useWorkspaces })
  await act(async () => { button.click() })
  const popover = window.document.querySelector('.dsh-an-popover')
  const composerToggle = () => popover.querySelector('form .dsh-an-bindingToggle')
  const chooseIn = async (trigger, menuId) => {
    await act(async () => { trigger.click() })
    await act(async () => { popover.querySelector(`[role="menuitem"][data-menu-id="${menuId}"]`).click() })
  }
  const toastText = () => window.document.querySelector('[data-test-toast]')?.textContent ?? ''

  // Default composer binding is workspace-only; cycle workspace -> session -> none -> lands in UNASSIGNED with toast.
  assert.equal(composerToggle().dataset.binding, 'workspace')
  await act(async () => { composerToggle().click() })
  assert.equal(composerToggle().dataset.binding, 'session')
  await act(async () => { composerToggle().click() })
  assert.equal(composerToggle().dataset.binding, 'none')
  await addNote('宿主未归属便笺')
  assert.equal(toastText(), '已记到未归属，可在全局查看')
  const afterNothing = await store.snapshot()
  assert.equal(afterNothing.data.workspaces[UNASSIGNED].items[0].text, '宿主未归属便笺')
  assert.equal(afterNothing.data.workspaces[UNASSIGNED].items[0].linkedSessionId, undefined)
  assert.equal(afterNothing.data.workspaces['ws-1'], undefined)

  // Cycle workspace -> session -> saves linked note in ws-1.
  assert.equal(composerToggle().dataset.binding, 'workspace')
  await act(async () => { composerToggle().click() })
  assert.equal(composerToggle().dataset.binding, 'session')
  await addNote('宿主工作区便笺')
  let snap = await store.snapshot()
  assert.equal(snap.data.workspaces['ws-1'].items[0].linkedSessionId, 'session-1')

  const rowOf = text => [...popover.querySelectorAll('.dsh-an-row')]
    .find(row => row.querySelector('.dsh-an-text')?.textContent === text)
  const rowLink = text => rowOf(text).querySelector('.dsh-an-sessionBinding')

  assert.equal(rowLink('宿主工作区便笺').dataset.binding, 'session')
  await chooseIn(rowLink('宿主工作区便笺'), 'ws:ws-1')
  snap = await store.snapshot()
  assert.equal(snap.data.workspaces['ws-1'].items[0].linkedSessionId, undefined)

  // Rebind workspace-only row to current session in-place without leaving Workspace filter.
  await chooseIn(rowLink('宿主工作区便笺'), 'session')
  snap = await store.snapshot()
  assert.equal(snap.data.workspaces['ws-1'].items[0].linkedSessionId, 'session-1')
  assert.ok(rowOf('宿主工作区便笺'))

  await chooseIn(rowLink('宿主工作区便笺'), 'none')
  assert.equal(toastText(), '已解除绑定，可在全局查看')
  snap = await store.snapshot()
  assert.deepEqual(snap.data.workspaces['ws-1'].items, [])
  assert.equal(snap.data.workspaces[UNASSIGNED].items.some(item => item.text === '宿主工作区便笺'), true)

  // Switch to Global and bind unassigned row directly to current session.
  await act(async () => { popover.querySelector('[data-scope-mode="global"]').click() })
  await chooseIn(rowLink('宿主工作区便笺'), 'session')
  snap = await store.snapshot()
  assert.equal(snap.data.workspaces['ws-1'].items[0].text, '宿主工作区便笺')
  assert.equal(snap.data.workspaces['ws-1'].items[0].linkedSessionId, 'session-1')
  assert.equal(snap.data.workspaces[UNASSIGNED].items.some(item => item.text === '宿主工作区便笺'), false)
})

test('上传中的附件在无正文时也会隐藏占位并在移除后恢复', async t => {
  const ctx = await setup({ holdUploads: true })
  const { window, act, requests } = ctx
  t.after(() => window.close())
  const { button } = await ctx.openPanel()
  await act(async () => { button.click() })
  const textarea = window.document.querySelector('.dsh-an-input')
  const form = textarea.closest('form')
  assert.equal(textarea.placeholder, '随手记一条')
  assert.ok(form.querySelector('.dsh-an-destination') == null)

  await act(async () => transferFiles(window, form, 'drop', [new window.File(['pending'], '上传中.txt')]))
  assert.equal(textarea.value, '')
  assert.equal(textarea.placeholder, '', 'an in-flight upload counts as composer content and hides the placeholder')

  await act(async () => form.querySelector('[aria-label="移除 上传中.txt"]').click())
  await act(async () => requests[0].finish())
  assert.equal(textarea.placeholder, '随手记一条', 'removing the only uploading attachment restores the placeholder')
})
