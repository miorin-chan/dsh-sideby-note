import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { encodeSessionReferenceUri, formatSessionReferenceMention } from '@deepseek-ai/dsh-session-reference/grammar'
import { bootBundle } from './testkit/bundle.mts'

const key = 'dsh.sideby-note.workspaces'
const note = { id: 'a', text: '便笺正文', linkedSessionId: 's', done: false, createdAt: 1, updatedAt: 1 }

async function setup(t, { archived = false, removed = false, viewer = undefined, items = [note], cordisRoot = undefined } = {}) {
  const calls: string[] = []
  const workspaces = { phase: 'ready', items: [{ workspaceId: 'w', title: 'Demo', path: '/project', sessionIds: ['s'] }],
    archivedSessionIds: archived ? ['s'] : [] }
  const sessions = { phase: 'ready', byId: { s: { id: 's', blank: false, displayTitle: 'Target' } } }
  if (removed) workspaces.items = [{ workspaceId: 'other', title: '新归属', path: '/other', sessionIds: [] }]
  const grants = new Set(['session/events', 'session/follow'])
  const props = { useWorkspaces: select => select(workspaces), useSessions: select => select(sessions),
    useSessionAccess: (id, action) => id === 's' && grants.has(action) }
  const services = {
    workspaces: { list: { getSnapshot: () => workspaces } },
    sessions: { scope: () => undefined, list: { getSnapshot: () => sessions, subscribe: () => () => {} } },
    uiWorkspace: { openSession: id => calls.push(id), openWorkspace: async id => { calls.push(id) } },
  }
  if (cordisRoot) for (const [key, service] of Object.entries(services)) cordisRoot.provide(key, service)
  t.after(async () => { await close(); await app.dispose(); await cordisRoot?.fiber.dispose() })
  const app = await bootBundle(t, {
    props,
    cordisRoot,
    services: { ...services, miorinArchivedSessionViewer: viewer },
    prepare: w => w.localStorage.setItem(key, JSON.stringify({ version: 1, workspaces: {
      w: { workspaceId: 'w', updatedAt: 1, items },
    } })),
  })
  const stage = app.document.createElement('div')
  app.document.body.append(stage)
  const main = app.registered.find(entry => entry.meta.name === 'main').component
  const root = app.ReactDOMClient.createRoot(stage)
  const render = () => app.act(async () => root.render(app.React.createElement(main, props)))
  await render()
  const stored = () => JSON.parse(app.window.localStorage.getItem(key)).workspaces
  const click = selector => app.act(async () => stage.querySelector(selector).click())
  const close = () => app.act(async () => root.unmount())
  return { app, stage, render, click, close, stored, workspaces, sessions, calls, props, grants }
}

test('未启用查看器时归档会话只显示状态，恢复后可打开，点击前再归档也不会跳转', async t => {
  const f = await setup(t, { archived: true })
  assert.match(f.stage.querySelector('.dsh-an-sessionLabel').textContent, /会话已归档.*Target/)
  assert.ok(f.stage.querySelector('.dsh-an-sessionJump') == null)
  assert.ok(f.stage.querySelector('.dsh-an-workspaceJump'))
  f.workspaces.archivedSessionIds = []
  await f.render()
  f.workspaces.archivedSessionIds = ['s']
  await f.click('.dsh-an-sessionJump')
  assert.deepEqual(f.calls, [])
  f.workspaces.archivedSessionIds = []
  await f.render()
  await f.click('.dsh-an-sessionJump')
  assert.deepEqual(f.calls, ['s'])
  assert.deepEqual(f.stored().w.items, [note])
})

test('全局面板的待续与归档便笺均只读打开归档会话，工作区标签仅筛选列表', async t => {
  const viewed: string[] = []
  const viewer = { open(id) { viewed.push(id); return true } }
  const items = [note, { ...note, id: 'b', done: true, completedAt: 1 }]
  const f = await setup(t, { archived: true, viewer, items })
  const editor = f.app.document.querySelector('[data-composer-input]')
  editor.value = '原稿'
  if (!f.stage.querySelector('.dsh-an-rowArchived')) await f.click('.dsh-an-doneHead .dsh-an-doneToggle')
  assert.equal(f.stage.querySelector('.dsh-an-leading .dsh-an-insert').getAttribute('aria-label'), '在新会话中引用原会话并填入')
  const links = f.stage.querySelectorAll('.dsh-an-sessionJump')
  assert.equal(links.length, 2)
  for (const link of links) {
    assert.match(link.textContent, /会话已归档.*Target/)
    assert.match(link.getAttribute('aria-label'), /会话已归档.*Target.*只读查看归档会话/)
    await f.app.act(async () => link.click())
  }
  assert.equal(f.stage.querySelector('.dsh-an-workspaceJump').getAttribute('aria-label'), '只看 Demo 的便笺')
  assert.deepEqual(viewed, ['s', 's'])
  assert.deepEqual(f.calls, [])
  assert.equal(editor.value, '原稿')
  assert.deepEqual(f.stored().w.items, items)
})

test('真实 Cordis 上查看器启停即时更新已打开的浮窗', async t => {
  const root = new Context()
  const { app, close } = await setup(t, { archived: true, cordisRoot: root })
  await close()
  const panel = await app.open()
  const link = () => panel.querySelector('.dsh-an-sessionJump')
  assert.ok(link() == null)
  const open = t.mock.fn(() => true)
  let withdraw
  await app.act(async () => { withdraw = root.provide('miorinArchivedSessionViewer', { open }) })
  assert.ok(link())
  await app.act(async () => { withdraw() })
  assert.ok(link() == null)
  await app.act(async () => { root.provide('miorinArchivedSessionViewer', { open }) })
  await app.act(async () => link().click())
  assert.deepEqual(open.mock.calls.map(call => call.arguments[0]), ['s'])
  assert.equal(panel.isConnected, false)
})

test('浮窗打开归档成功后才收起，查看器拒绝或抛错时保留便笺与浮窗并提示', async t => {
  const viewer = { open: () => false }
  const f = await setup(t, { archived: true, viewer })
  await f.close()
  const panel = await f.app.open()
  assert.equal(panel.querySelector('.dsh-an-leading .dsh-an-insert').getAttribute('aria-label'), '在新会话中引用原会话并填入')
  assert.notEqual(panel.querySelector('.dsh-an-leading .dsh-an-insert').getAttribute('aria-disabled'), 'true')
  const view = () => f.app.act(async () => panel.querySelector('.dsh-an-sessionJump').click())
  for (const open of [() => false, () => { throw new Error('unloaded') }]) {
    viewer.open = open
    await view()
    assert.equal(panel.isConnected, true)
    assert.match(f.app.document.querySelector('[data-test-toast]').textContent, /绑定的会话暂不可用/)
  }
  viewer.open = id => id === 's'
  await view()
  assert.equal(panel.isConnected, false)
  assert.deepEqual(f.calls, [])
  assert.deepEqual(f.stored().w.items, [note])
})

test('仅可读的有效归档目标提供链接，点击前状态改变不会改走写入路径', async t => {
  const open = t.mock.fn(() => true)
  const f = await setup(t, { archived: true, viewer: { open } })
  for (const grant of [...f.grants]) {
    f.grants.delete(grant)
    await f.render()
    assert.ok(!f.stage.querySelector('.dsh-an-sessionJump'))
    assert.match(f.stage.textContent, /会话已归档/)
    f.grants.add(grant)
  }
  const saved = f.sessions.byId.s
  for (const target of [undefined, { ...saved, blank: true }, { ...saved, origin: 'side' }, { ...saved, id: 'other' }]) {
    f.sessions.byId = target ? { s: target } : {}
    await f.render()
    assert.ok(!f.stage.querySelector('.dsh-an-sessionJump'))
  }
  f.sessions.byId = { s: saved }
  await f.render()
  f.workspaces.archivedSessionIds = []
  await f.click('.dsh-an-sessionJump')
  await f.render()
  assert.equal(f.stage.querySelector('.dsh-an-sessionJump').getAttribute('aria-label'), '打开绑定的会话 — Target')
  assert.equal(f.stage.querySelector('.dsh-an-leading .dsh-an-insert').getAttribute('aria-label'), '写入绑定会话的草稿并归档')
  f.workspaces.archivedSessionIds = ['s']
  await f.click('.dsh-an-sessionJump')
  assert.equal(open.mock.callCount(), 0)
  assert.deepEqual(f.calls, [])
  assert.deepEqual(f.stored().w.items, [note])
})

test('空白会话旧链接不可用，工作区入口保留，实时空白状态优先于旧摘要', async t => {
  const f = await setup(t)
  f.sessions.byId.s.blank = true
  await f.render()
  assert.match(f.stage.querySelector('.dsh-an-sessionLabel').textContent, /空白会话/)
  assert.ok(!f.stage.querySelector('.dsh-an-sessionJump'))
  assert.ok(f.stage.querySelector('.dsh-an-workspaceJump'))
  await f.close()
  f.sessions.byId.s.blank = false
  await f.app.render({ ...f.props, sessionId: 's', useSession: select => select({ blank: true }) })
  const panel = await f.app.open()
  const toggleBtn = panel.querySelector('form .dsh-an-bindingToggle')
  assert.equal(toggleBtn.dataset.binding, 'workspace')
  await f.app.act(async () => toggleBtn.click())
  assert.equal(toggleBtn.dataset.binding, 'none')
  assert.ok(!panel.querySelector('form .dsh-an-workspacePickerBtn'))
  await f.app.act(async () => toggleBtn.click())
  assert.equal(toggleBtn.dataset.binding, 'workspace')
  assert.ok(panel.querySelector('form .dsh-an-workspacePickerBtn'))
  assert.deepEqual(f.stored().w.items, [note])
})

test('任一目录加载时暂停跳转，加载完成后区分失效与恢复', async t => {
  const f = await setup(t)
  for (const catalog of [f.sessions, f.workspaces]) {
    catalog.phase = 'pending'
    await f.click('.dsh-an-sessionJump')
    assert.deepEqual(f.calls, [])
    await f.render()
    assert.match(f.stage.textContent, /正在确认会话/)
    assert.ok(f.stage.querySelector('.dsh-an-sessionJump') == null)
    catalog.phase = 'ready'
    await f.render()
  }
  const saved = f.sessions.byId
  f.sessions.byId = {}
  await f.render()
  assert.match(f.stage.textContent, /会话已失效/)
  assert.ok(f.stage.querySelector('.dsh-an-sessionJump') == null)
  assert.deepEqual(f.stored().w.items, [note])
  f.sessions.byId = saved
  await f.render()
  await f.click('.dsh-an-sessionJump')
  assert.deepEqual(f.calls, ['s'])
})

test('工作区移除后显示状态，原会话仍可打开，支持行尾一键改记与退回改记', async t => {
  const f = await setup(t, { removed: true })
  const name = f.stage.querySelector('.dsh-an-workspaceName')
  assert.equal(name.textContent, '工作区已移除 · w')
  assert.match(name.title, / · w$/)
  assert.ok(!f.stage.querySelector('.dsh-an-workspaceJump'))
  assert.ok(f.stage.querySelector('.dsh-an-sessionJump'))
  assert.deepEqual(f.stored().w.items, [note])

  // Row BindingMenu can reassign the orphaned note in one click.
  await f.click('.dsh-an-sessionBinding')
  await f.app.act(async () => f.app.document.querySelector('[role="menuitem"][data-menu-id="ws:other"]').click())
  assert.equal(f.stored().other.items[0].text, note.text)
  assert.equal(f.stored().other.items[0].linkedSessionId, undefined)
  assert.equal(f.stored().w?.items.length ?? 0, 0)

  // Put the orphaned note back and verify rewind -> toggle button strips orphaned workspace/session onto default workspace.
  await f.app.act(async () => {
    f.app.window.localStorage.setItem(key, JSON.stringify({ version: 1, workspaces: {
      w: { workspaceId: 'w', updatedAt: 1, items: [note] },
    } }))
    f.app.window.dispatchEvent(new f.app.window.StorageEvent('storage', { key }))
  })
  await f.click('.dsh-an-rewind')
  assert.equal(f.stage.querySelector('.dsh-an-input').value, note.text)
  const toggleBtn = f.stage.querySelector('form .dsh-an-bindingToggle')
  assert.equal(toggleBtn.dataset.binding, 'session')
  assert.match(f.stage.querySelector('form .dsh-an-composerWorkspaceName').textContent, /工作区已移除/)
  assert.ok(!f.stage.querySelector('form .dsh-an-workspacePickerBtn'))
  await f.click('form .dsh-an-bindingToggle')
  assert.equal(toggleBtn.dataset.binding, 'workspace')
  assert.equal(f.stage.querySelector('form .dsh-an-workspacePickerBtn .dsh-an-destText').textContent, '新归属')
  await f.click('.dsh-an-addBtn')
  assert.equal(f.stored().other.items[0].text, note.text)
  assert.equal(f.stored().other.items[0].linkedSessionId, undefined)
  assert.equal(f.stored().w?.items.length ?? 0, 0)
  assert.deepEqual(f.calls, [])
})

test('退回编辑显示原会话的归档状态，保留原关联直到用户主动解除', async t => {
  const f = await setup(t, { archived: true })
  await f.click('.dsh-an-rewind')
  const binding = f.stage.querySelector('form .dsh-an-bindingToggle')
  assert.match(binding.getAttribute('aria-label'), /会话已归档.*Target/)
  await f.click('.dsh-an-addBtn')
  assert.equal(f.stored().w.items[0].linkedSessionId, 's')
  assert.ok(!f.stage.querySelector('.dsh-an-sessionJump'))
})

test('目录缺失、检查失败或目录检查期间被移除时不创建会话，恢复后才跳转', async t => {
  const { linkedSessionId: _drop, ...wsOnly } = note
  const f = await setup(t, { items: [wsOnly] })
  const editor = f.app.document.querySelector('[data-composer-input]')
  editor.value = '原稿'
  const checks = []
  const items = f.workspaces.items
  for (const scenario of ['missing', 'error', 'old-host', 'removed', 'ready']) {
    f.workspaces.items = items
    await f.render()
    f.app.window.fetch = async (url, init) => {
      checks.push([url, JSON.parse(init.body)])
      if (scenario === 'error') throw new Error('connection failed')
      if (scenario === 'removed') f.workspaces.items = []
      const body = scenario === 'old-host' ? { ok: true } : { ok: true, available: scenario !== 'missing' }
      return { ok: true, status: 200, json: async () => body }
    }
    await f.click('.dsh-an-leading .dsh-an-insert')
    assert.deepEqual(checks.pop(), ['/dsh-sideby-note/store', { op: 'workspace.check', workspaceId: 'w' }])
    assert.deepEqual(f.calls, scenario === 'ready' ? ['w'] : [])
    assert.deepEqual(f.stored().w.items, [wsOnly])
    assert.equal(editor.value, '原稿')
  }
})

test('浮窗和全局面板多工作区选择均拒绝在已删除的目录打开工作区', async t => {
  const unassignedNote = { id: 'u', text: '未归属正文', done: false, createdAt: 1, updatedAt: 1 }
  const calls: string[] = []
  const twoWorkspaces = {
    phase: 'ready',
    items: [
      { workspaceId: 'w', title: 'Demo', path: '/project', sessionIds: ['s'] },
      { workspaceId: 'w2', title: 'Other', path: '/other', sessionIds: [] },
    ],
    archivedSessionIds: [],
  }
  const sessions = { phase: 'ready', byId: { s: { id: 's', blank: false, displayTitle: 'Target' } } }
  const props = { useWorkspaces: select => select(twoWorkspaces), useSessions: select => select(sessions) }
  let activePanelId: string | null = 'plugins'
  let command
  const app = await bootBundle(t, {
    props,
    services: {
      layout: { panelInfo: { getSnapshot: () => ({ activePanelId }), subscribe: () => () => {} } },
      shortcuts: {
        config: { getSnapshot: () => ({ status: 'ready' }) },
        catalog: { getSnapshot: () => [], subscribe: () => () => {} },
        register: def => { command = def; return () => {} },
      },
      workspaces: { list: { getSnapshot: () => twoWorkspaces } },
      sessions: { scope: () => undefined, list: { getSnapshot: () => sessions, subscribe: () => () => {} } },
      uiWorkspace: { openSession: id => calls.push(id), openWorkspace: async id => { calls.push(id) } },
    },
    prepare: w => w.localStorage.setItem(key, JSON.stringify({
      version: 1,
      workspaces: { 'sideby-note:unassigned': { workspaceId: 'sideby-note:unassigned', updatedAt: 1, items: [unassignedNote] } },
    })),
  })
  const stored = () => JSON.parse(app.window.localStorage.getItem(key)).workspaces
  let checked = false
  app.window.fetch = async () => {
    checked = true
    return { ok: true, status: 200, json: async () => ({ ok: true, available: false }) }
  }

  // Global Main Panel multi-workspace picker.
  const stage = app.document.createElement('div')
  app.document.body.append(stage)
  const main = app.registered.find(entry => entry.meta.name === 'main').component
  const stageRoot = app.ReactDOMClient.createRoot(stage)
  t.after(() => app.act(async () => stageRoot.unmount()))
  await app.act(async () => stageRoot.render(app.React.createElement(main, props)))
  await app.act(async () => stage.querySelector('.dsh-an-leading .dsh-an-insert').click())
  await app.act(async () => stage.querySelector('[role="menuitem"][data-menu-id="w"]').click())
  assert.equal(checked, true)
  assert.deepEqual(calls, [])
  assert.deepEqual(stored()['sideby-note:unassigned'].items, [unassignedNote])

  // Floating popover opened on a non-conversation view via shortcut.
  checked = false
  await app.act(async () => stageRoot.unmount())
  await app.act(async () => command.resolve({ modal: null }).run())
  const panel = app.document.querySelector('.dsh-an-popover')
  assert.ok(panel)
  await app.act(async () => panel.querySelector('.dsh-an-leading .dsh-an-insert').click())
  await app.act(async () => panel.querySelector('[role="menuitem"][data-menu-id="w"]').click())
  assert.equal(checked, true)
  assert.deepEqual(calls, [])
  assert.deepEqual(stored()['sideby-note:unassigned'].items, [unassignedNote])
  await app.dispose()
})

test('导航后目标被归档，即使编辑器出现也不写入或归档便笺', async t => {
  const f = await setup(t)
  await f.click('.dsh-an-leading .dsh-an-insert')
  await f.close()
  f.workspaces.archivedSessionIds = ['s']
  const editor = f.app.document.querySelector('[data-composer-input]')
  editor.parentElement.dataset.conversationSession = 's'
  editor.value = '原稿'
  await f.app.render({ ...f.props, sessionId: 's' })
  await f.app.settle(80)
  assert.equal(editor.value, '原稿')
  assert.deepEqual(f.stored().w.items, [note])
  const panel = await f.app.open()
  assert.equal(panel.querySelector('.dsh-an-leading .dsh-an-insert').getAttribute('aria-label'), '在新会话中引用原会话并填入')
  assert.match(panel.textContent, /会话已归档/)
})

test('归档会话便笺点击左侧主操作在新会话中插入跨会话召回芯片并归档，失败时保留原便笺', async t => {
  for (const acceptRef of [true, false]) {
    await t.test(acceptRef ? 'accepted' : 'rejected', async t => {
      const workspaces = { phase: 'ready', items: [{ workspaceId: 'w', title: 'Demo', path: '/project', sessionIds: ['s'] }], archivedSessionIds: ['s'] }
      const sessions = { phase: 'ready', byId: { s: { id: 's', blank: false, displayTitle: 'Target' }, 's-new': { id: 's-new', blank: true, displayTitle: 'New' } } }
      const addedRefs = []
      const props = { useWorkspaces: select => select(workspaces), useSessions: select => select(sessions) }
      let snapshot = { draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
      let newEditor
      const inputState = { getSnapshot: () => snapshot }
      const inputObj = {
        state: inputState,
        removeAttachment: () => true,
        canInsertReferences: () => true,
        focus: () => {},
        addReferences: refs => {
          addedRefs.push(...refs)
          if (!acceptRef) return false
          const [ref] = refs
          snapshot = {
            ...snapshot,
            draft: `${snapshot.draft}\uE100`,
            draftRev: snapshot.draftRev + 1,
            occurrences: [{
              occurrenceId: 1,
              source: ref.source,
              ref: ref.ref,
              label: ref.label,
              appearance: ref.appearance,
              offset: 0,
              length: 1,
              clipboardText: ref.clipboardText,
            }],
          }
          if (newEditor) newEditor.textContent = snapshot.draft
          return true
        },
      }
      let openWorkspaceBefore
      const app = await bootBundle(t, {
        html: '<!doctype html><html><body><div class="_headerUtilities"></div>'
          + '<div data-conversation-session="s-new"><div data-composer-input data-lexical-editor="true" contenteditable="true" role="textbox"></div></div>'
          + '</body></html>',
        fetch: async (_url, init) => init?.body && JSON.parse(init.body).op === 'workspace.check'
          ? { ok: true, status: 200, json: async () => ({ ok: true, available: true }) }
          : { ok: false, status: 404, json: async () => ({}) },
        props: { ...props, sessionId: 's-new' },
        services: {
          workspaces: { list: { getSnapshot: () => workspaces } },
          sessions: {
            list: { getSnapshot: () => sessions, subscribe: () => () => {} },
            scope: id => id === 's-new' ? { get: name => name === 'conversation' ? { input: { for: () => inputObj } } : undefined, bail: () => true } : undefined,
          },
          uiWorkspace: {
            openSession: () => {},
            openWorkspace: async (_id, beforeOpen) => { openWorkspaceBefore = beforeOpen; beforeOpen('s-new') },
          },
        },
        prepare: w => w.localStorage.setItem(key, JSON.stringify({ version: 1, workspaces: { w: { workspaceId: 'w', updatedAt: 1, items: [note] } } })),
      })
      newEditor = app.document.querySelector('[data-conversation-session="s-new"] [data-composer-input]')
      newEditor.getBoundingClientRect = () => ({ width: 320, height: 24, top: 0, left: 0, right: 320, bottom: 24, x: 0, y: 0, toJSON: () => ({}) })
      class TestClipboardEvent extends app.window.Event {
        clipboardData: any
        constructor(type: string, options: EventInit & { clipboardData: any }) {
          super(type, options)
          this.clipboardData = options.clipboardData
        }
      }
      class TestDataTransfer {
        files: File[] = []
        items = { add: (file: File) => this.files.push(file) }
        text = ''
        setData(_type: string, value: string) { this.text = value }
        getData() { return this.text }
      }
      const prevClipboard = Object.getOwnPropertyDescriptor(globalThis, 'ClipboardEvent')
      const prevTransfer = Object.getOwnPropertyDescriptor(globalThis, 'DataTransfer')
      Object.defineProperty(globalThis, 'ClipboardEvent', { configurable: true, writable: true, value: TestClipboardEvent })
      Object.defineProperty(globalThis, 'DataTransfer', { configurable: true, writable: true, value: TestDataTransfer })
      t.after(() => {
        if (prevClipboard) Object.defineProperty(globalThis, 'ClipboardEvent', prevClipboard)
        else Reflect.deleteProperty(globalThis, 'ClipboardEvent')
        if (prevTransfer) Object.defineProperty(globalThis, 'DataTransfer', prevTransfer)
        else Reflect.deleteProperty(globalThis, 'DataTransfer')
      })
      newEditor.addEventListener('paste', event => {
        event.preventDefault()
        const text = event.clipboardData.getData('text/plain')
        queueMicrotask(() => {
          snapshot = { ...snapshot, draft: snapshot.draft + text, draftRev: snapshot.draftRev + 1 }
          newEditor.textContent = snapshot.draft
        })
      })

      const stage = app.document.createElement('div')
      app.document.body.append(stage)
      const main = app.registered.find(entry => entry.meta.name === 'main').component
      const root = app.ReactDOMClient.createRoot(stage)
      t.after(() => app.act(async () => root.unmount()))
      await app.act(async () => root.render(app.React.createElement(main, props)))
      await app.act(async () => stage.querySelector('.dsh-an-leading .dsh-an-insert').click())
      await app.act(async () => root.unmount())
      await app.settle(80)
      assert.ok(openWorkspaceBefore)
      assert.equal(addedRefs.length, 1)
      assert.equal(addedRefs[0].appearance, 'session')
      assert.equal(addedRefs[0].ref, formatSessionReferenceMention({
        sessionId: 's' as Parameters<typeof encodeSessionReferenceUri>[0],
        label: 'Target',
      }))
      const stored = JSON.parse(app.window.localStorage.getItem(key)).workspaces.w.items[0]
      if (acceptRef) {
        assert.equal(stored.done, true)
        assert.equal(snapshot.draft, '\uE100\n便笺正文')
        assert.equal(app.document.querySelector('[data-test-toast]').textContent, '已在新会话中引用原会话并填入')
      } else {
        assert.equal(stored.done, false)
        assert.equal(snapshot.draft, '')
      }
      await app.dispose()
    })
  }
})

test('非对话主面板与归档查看器唤起浮窗时继承所属工作区或最近活跃工作区', async t => {
  let activePanelId: string | null = null
  let viewingArchiveId: string | null = null
  let command
  const workspaces = { phase: 'ready', items: [{ workspaceId: 'w', title: 'Demo', path: '/project', sessionIds: ['s', 'active-s'] }], archivedSessionIds: ['s'] }
  const sessions = { phase: 'ready', byId: { s: { id: 's', blank: false, displayTitle: 'Archived' }, 'active-s': { id: 'active-s', blank: false, displayTitle: 'Active' } } }
  const props = { useWorkspaces: select => select(workspaces), useSessions: select => select(sessions) }
  const app = await bootBundle(t, {
    defaultHeaderEntry: true,
    props: { ...props, sessionId: 'active-s' },
    services: {
      layout: { panelInfo: { getSnapshot: () => ({ activePanelId }), subscribe: () => () => {} } },
      miorinArchivedSessionViewer: {
        open: () => true,
        viewing: { getSnapshot: () => viewingArchiveId, subscribe: () => () => {} },
      },
      shortcuts: {
        config: { getSnapshot: () => ({ status: 'ready' }) },
        catalog: { getSnapshot: () => [], subscribe: () => () => {} },
        register: def => { command = def; return () => {} },
      },
      workspaces: { list: { getSnapshot: () => workspaces } },
      sessions: { list: { getSnapshot: () => sessions, subscribe: () => () => {} }, scope: () => undefined },
    },
    prepare: w => w.localStorage.setItem(key, JSON.stringify({ version: 1, workspaces: { w: { workspaceId: 'w', updatedAt: 1, items: [note] } } })),
  })
  await app.render({ ...props, sessionId: 'active-s' })
  // Simulate navigating into the archived session viewer for session 's'.
  activePanelId = 'archived-viewer'
  viewingArchiveId = 's'
  await app.act(async () => command.resolve({ modal: null }).run())
  const viewerPopover = app.document.querySelector('.dsh-an-popover')
  assert.ok(viewerPopover)
  assert.equal(viewerPopover.querySelector('.dsh-an-scopeName')?.textContent, 'Demo')
  assert.equal(viewerPopover.querySelector('form .dsh-an-bindingToggle')?.dataset.binding, 'workspace')
  assert.equal(viewerPopover.querySelector('form .dsh-an-workspacePickerBtn .dsh-an-destText')?.textContent, 'Demo')
  await app.act(async () => viewerPopover.querySelector('form .dsh-an-bindingToggle').click())
  assert.equal(viewerPopover.querySelector('form .dsh-an-bindingToggle')?.dataset.binding, 'none', 'archived viewer skips session state')
  assert.ok(!viewerPopover.querySelector('form .dsh-an-workspacePickerBtn'))
  await app.act(async () => viewerPopover.querySelector('form .dsh-an-bindingToggle').click())
  assert.equal(viewerPopover.querySelector('form .dsh-an-bindingToggle')?.dataset.binding, 'workspace')
  await app.act(async () => command.resolve({ modal: null }).run())

  // Simulate non-conversation main panel with no viewing archive -> falls back to recentContextWorkspace().
  activePanelId = 'plugins'
  viewingArchiveId = null
  await app.act(async () => command.resolve({ modal: null }).run())
  const pluginsPopover = app.document.querySelector('.dsh-an-popover')
  assert.ok(pluginsPopover)
  assert.equal(pluginsPopover.querySelector('.dsh-an-scopeName')?.textContent, 'Demo')
  assert.equal(pluginsPopover.querySelector('form .dsh-an-workspacePickerBtn .dsh-an-destText')?.textContent, 'Demo')
  await app.dispose()
})

test('冷启动全局主面板列表默认全局筛选，录入区默认选中目录首个工作区而非未归属', async t => {
  const f = await setup(t)
  assert.equal(f.stage.querySelector('[data-scope-mode="global"]')?.getAttribute('aria-pressed'), 'true')
  assert.equal(f.stage.querySelector('form .dsh-an-bindingToggle')?.dataset.binding, 'workspace')
  assert.equal(f.stage.querySelector('form .dsh-an-workspacePickerBtn .dsh-an-destText')?.textContent, 'Demo')
})
