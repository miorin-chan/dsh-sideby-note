import assert from 'node:assert/strict'
import test from 'node:test'
import { bootBundle } from './testkit/bundle.mts'

const key = 'dsh.aside-note.workspaces'
const note = { id: 'a', text: '便笺正文', linkedSessionId: 's', done: false, createdAt: 1, updatedAt: 1 }

async function setup(t, { archived = false, removed = false } = {}) {
  const calls: string[] = []
  const workspaces = { phase: 'ready', items: [{ workspaceId: 'w', title: 'Demo', path: '/project', sessionIds: ['s'] }],
    archivedSessionIds: archived ? ['s'] : [] }
  const sessions = { phase: 'ready', byId: { s: { blank: false, displayTitle: 'Target' } } }
  if (removed) workspaces.items = [{ workspaceId: 'other', title: '新归属', path: '/other', sessionIds: [] }]
  const props = { useWorkspaces: select => select(workspaces), useSessions: select => select(sessions) }
  t.after(async () => { await close(); await app.dispose() })
  const app = await bootBundle(t, {
    props,
    services: {
      workspaces: { list: { getSnapshot: () => workspaces } },
      sessions: { scope: () => undefined, list: { getSnapshot: () => sessions, subscribe: () => () => {} } },
      uiWorkspace: { openSession: id => calls.push(id), openWorkspace: async id => { calls.push(id) } },
    },
    prepare: w => w.localStorage.setItem(key, JSON.stringify({ version: 1, workspaces: {
      w: { workspaceId: 'w', updatedAt: 1, items: [note] },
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
  return { app, stage, render, click, close, stored, workspaces, sessions, calls, props }
}

test('归档会话只显示状态，恢复后可打开，点击前再归档也不会跳转', async t => {
  const f = await setup(t, { archived: true })
  assert.match(f.stage.querySelector('.dsh-an-sessionLabel').textContent, /会话已归档.*Target/)
  assert.equal(f.stage.querySelector('.dsh-an-sessionJump'), null)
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

test('空白会话旧链接不可用，工作区入口保留，实时空白状态优先于旧摘要', async t => {
  const f = await setup(t)
  f.sessions.byId.s.blank = true
  await f.render()
  assert.match(f.stage.querySelector('.dsh-an-sessionLabel').textContent, /空白会话/)
  assert.equal(f.stage.querySelector('.dsh-an-sessionJump'), null)
  assert.ok(f.stage.querySelector('.dsh-an-workspaceJump'))
  await f.close()
  f.sessions.byId.s.blank = false
  await f.app.render({ ...f.props, sessionId: 's', useSession: select => select({ blank: true }) })
  const panel = await f.app.open()
  const link = panel.querySelector('form .dsh-an-sessionBinding')
  for (const level of ['workspace', 'none', 'workspace']) {
    assert.equal(link.dataset.binding, level)
    await f.app.act(async () => link.click())
  }
  assert.equal(panel.querySelector('[data-binding-action="session"]'), null)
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
    assert.equal(f.stage.querySelector('.dsh-an-sessionJump'), null)
    catalog.phase = 'ready'
    await f.render()
  }
  const saved = f.sessions.byId
  f.sessions.byId = {}
  await f.render()
  assert.match(f.stage.textContent, /会话已失效/)
  assert.equal(f.stage.querySelector('.dsh-an-sessionJump'), null)
  assert.deepEqual(f.stored().w.items, [note])
  f.sessions.byId = saved
  await f.render()
  await f.click('.dsh-an-sessionJump')
  assert.deepEqual(f.calls, ['s'])
})

test('工作区移除后显示状态，原会话仍可打开，用户可退回并改记', async t => {
  const f = await setup(t, { removed: true })
  const name = f.stage.querySelector('.dsh-an-workspaceName')
  assert.equal(name.textContent, '工作区已移除 · w')
  assert.match(name.title, / · w$/)
  assert.equal(f.stage.querySelector('.dsh-an-workspaceJump'), null)
  assert.ok(f.stage.querySelector('.dsh-an-sessionJump'))
  assert.deepEqual(f.stored().w.items, [note])
  await f.click('.dsh-an-rewind')
  assert.equal(f.stage.querySelector('.dsh-an-input').value, note.text)
  assert.equal(f.stage.querySelector('.dsh-an-draftPicker button').textContent, '工作区已移除')
  await f.click('.dsh-an-draftPicker button')
  await f.app.act(async () => f.app.document.querySelector('[role="menuitem"]').click())
  await f.click('.dsh-an-addBtn')
  assert.equal(f.stored().other.items[0].text, note.text)
  assert.equal(f.stored().other.items[0].linkedSessionId, undefined)
  assert.equal(f.stored().w?.items.length ?? 0, 0)
  assert.deepEqual(f.calls, [])
})

test('退回编辑显示原会话的归档状态，保留原关联直到用户主动解除', async t => {
  const f = await setup(t, { archived: true })
  await f.click('.dsh-an-rewind')
  const binding = f.stage.querySelector('form .dsh-an-sessionBinding')
  assert.match(binding.getAttribute('aria-label'), /会话已归档.*Target/)
  await f.click('.dsh-an-addBtn')
  assert.equal(f.stored().w.items[0].linkedSessionId, 's')
  assert.equal(f.stage.querySelector('.dsh-an-sessionJump'), null)
})

test('目录缺失、检查失败或目录检查期间被移除时不创建会话，恢复后才跳转', async t => {
  const f = await setup(t)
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
    await f.click('.dsh-an-workspaceJump')
    assert.deepEqual(checks.pop(), ['/dsh-sideby-note/store', { op: 'workspace.check', workspaceId: 'w' }])
    assert.deepEqual(f.calls, scenario === 'ready' ? ['w'] : [])
    assert.deepEqual(f.stored().w.items, [note])
    assert.equal(editor.value, '原稿')
  }
})

test('浮窗和全局面板都拒绝在已删除的目录打开工作区', async t => {
  const f = await setup(t)
  await f.close()
  const panel = await f.app.open()
  let checked = false
  f.app.window.fetch = async () => {
    checked = true
    return { ok: true, status: 200, json: async () => ({ ok: true, available: false }) }
  }
  await f.app.act(async () => panel.querySelector('.dsh-an-workspaceJump').click())
  assert.equal(checked, true)
  assert.deepEqual(f.calls, [])
  assert.deepEqual(f.stored().w.items, [note])
})

test('导航后目标被归档，即使编辑器出现也不写入或归档便笺', async t => {
  const f = await setup(t)
  await f.click('.dsh-an-sessionJump')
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
  assert.equal(panel.querySelector('.dsh-an-insert').getAttribute('aria-disabled'), 'true')
  assert.match(panel.textContent, /会话已归档/)
})
