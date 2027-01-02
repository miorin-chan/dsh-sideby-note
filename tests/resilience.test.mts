/**
 * Resilience tests: ordering, undo, scope fallbacks, storage failures and
 * cross-tab refreshes.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bindingIssue, isWebBindingAllowed, normalizeBinding } from '@deepseek-ai/dsh-client-shortcuts/protocol'
import { bootBundle, panelFade } from './testkit/bundle.mts'
import { pressRowButton, rowButton } from './testkit/menu.mts'

const note = (id, text, createdAt, extra = {}) => ({
  id, text, done: false, createdAt, updatedAt: createdAt, ...extra,
})

const seedSession = (window, items) => {
  window.localStorage.setItem('dsh.sideby-note', JSON.stringify({
    version: 1,
    sessions: { 'session-1': { sessionId: 'session-1', updatedAt: 1, items } },
  }))
}

const WORKSPACE_KEY = 'dsh.sideby-note.workspaces'
const UNASSIGNED = 'sideby-note:unassigned'
const standaloneItems = window => JSON.parse(window.localStorage.getItem(WORKSPACE_KEY))
  .workspaces[UNASSIGNED].items
const seedStandalone = (window, items) => {
  window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
    version: 1,
    workspaces: { [UNASSIGNED]: { workspaceId: UNASSIGNED, updatedAt: 1, items } },
  }))
}

const workspaceProps = (title = '共享工作区') => ({
  useWorkspaces: selector => selector({
    items: [{
      workspaceId: 'ws-1', path: '/repo', title,
      sessionIds: ['session-1'], createdAt: '', updatedAt: '',
    }],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    state: 'idle',
    phase: 'ready',
    error: null,
  }),
})

const blankSessions = () => ({
  useSessions: selector => selector({ byId: { 'session-1': { id: 'session-1', blank: true } } }),
})

const rowsOf = root => [...root.querySelectorAll('.dsh-an-row')]
const textOf = row => row.querySelector('.dsh-an-text')?.textContent ?? ''

const typeInto = async (app, node, text) => {
  await app.act(async () => {
    const setter = Object.getOwnPropertyDescriptor(app.window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(node, text)
    node.dispatchEvent(new app.window.Event('input', { bubbles: true }))
  })
}

const rowByText = (root, text) => rowsOf(root).find(row => textOf(row) === text)

test('关闭时淡出，立即交还焦点并停止缩放，动画结束后移除浮窗', async t => {
  const app = await bootBundle(t)
  const panel = await app.open()
  const fade = panelFade(t, panel)
  const handle = panel.querySelector('.dsh-an-resizeHandle')
  handle.focus()
  await app.act(async () => {
    handle.dispatchEvent(new app.window.MouseEvent('pointerdown', { bubbles: true, clientX: 400 }))
  })
  assert.equal(app.document.body.style.userSelect, 'none')
  await app.act(async () => {
    handle.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  assert.equal(fade.reverse.mock.callCount(), 1)
  assert.ok(panel.isConnected && panel.closest('[inert]'))
  assert.ok(app.document.activeElement === app.button)
  assert.equal(app.document.body.style.userSelect, '')
  const escape = new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  app.button.dispatchEvent(escape)
  assert.equal(escape.defaultPrevented, false)
  app.window.dispatchEvent(new app.window.MouseEvent('pointermove', { clientX: 350 }))
  app.window.dispatchEvent(new app.window.MouseEvent('pointerup'))
  assert.equal(app.window.localStorage.getItem('dsh.sideby-note.panel-width'), null)
  await app.act(async () => fade.resolve())
  assert.equal(panel.isConnected, false)
  await app.dispose()
})

test('居中浮窗淡入中关闭再重开，旧动画取消不影响新浮窗和草稿', async t => {
  const app = await bootBundle(t, {
    prepare: window => window.localStorage.setItem('dsh.sideby-note.popover-placement', 'center'),
  })
  const panel = await app.open()
  assert.equal(panel.dataset.placement, 'center')
  const fade = panelFade(t, panel, 45)
  await typeInto(app, panel.querySelector('.dsh-an-input'), '继续写')
  await app.act(async () => panel.querySelector('.dsh-an-popClose').click())
  assert.equal(fade.reverse.mock.callCount(), 1)
  const reopened = await app.open()
  assert.equal(panel.isConnected, false)
  await app.act(async () => fade.reject(new Error('cancelled')))
  assert.ok(reopened.isConnected && !reopened.closest('[inert]'))
  assert.equal(reopened.querySelector('.dsh-an-input').value, '继续写')
  reopened.getAnimations = () => []
  await app.act(async () => app.button.click())
  assert.equal(reopened.isConnected, false, 'no animation to reverse under reduced motion')
  await app.dispose()
})

test('已完成条目按完成时间倒序', async t => {
  const app = await bootBundle(t, {
    prepare: window => seedSession(window, [note('a', '甲', 1), note('b', '乙', 2), note('c', '丙', 3)]),
  })
  await app.open()

  // Complete 甲 first, then 丙: the later completion must sit on top.
  for (const text of ['甲', '丙']) {
    await app.act(async () => { rowByText(app.popover, text).querySelector('.dsh-an-insert').click() })
    await app.settle(20)
  }
  await app.act(async () => { app.popover.querySelector('.dsh-an-doneHead .dsh-an-doneToggle').click() })
  await app.settle(20)

  const done = [...app.popover.querySelectorAll('.dsh-an-doneRows .dsh-an-row')].map(textOf)
  assert.deepEqual(done, ['丙', '甲'], 'the most recently completed note comes first')
  assert.equal(app.button.querySelector('.dsh-an-headerCount').textContent, '1', 'the badge counts the one open note')
  await app.dispose()
})

test('归档条目退回后可重新提交到待续区', async t => {
  const app = await bootBundle(t, {
    prepare: window => seedSession(window, [note('a', '甲', 1), note('b', '乙', 2)]),
  })
  await app.open()

  await app.act(async () => { rowByText(app.popover, '甲').querySelector('.dsh-an-insert').click() })
  await app.settle(40)
  assert.equal(app.button.querySelector('.dsh-an-headerCount').textContent, '1')
  const archived = standaloneItems(app.window).find(item => item.id === 'a')
  assert.equal(archived.done, true)
  assert.ok(archived.completedAt > 0, 'archiving stamps the completion time')

  await app.act(async () => { app.popover.querySelector('.dsh-an-doneHead .dsh-an-doneToggle').click() })
  await pressRowButton(app.act, rowByText(app.popover, '甲'), '退回')
  assert.equal(app.popover.querySelector('.dsh-an-input').value, '甲')
  assert.equal(standaloneItems(app.window).some(item => item.id === 'a'), false, 'recall removes the archived row')
  await app.act(async () => { app.popover.querySelector('.dsh-an-addBtn').click() })
  await app.settle(40)

  const returned = standaloneItems(app.window).find(item => item.text === '甲')
  assert.equal(returned.done, false)
  assert.equal('completedAt' in returned, false)
  assert.equal(app.button.querySelector('.dsh-an-headerCount').textContent, '2')
  await app.dispose()
})

test('无工作区时只显示全局并写入未归属清单', async t => {
  const existingList = {
    workspaceId: 'ws-other', updatedAt: 1, items: [note('a', '其他工作区的便笺', 1)],
  }
  const app = await bootBundle(t, {
    prepare: window => window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
      version: 1,
      workspaces: { 'ws-other': existingList },
    })),
    props: blankSessions(),
  })
  await app.open()

  assert.ok(app.popover.querySelector('.dsh-an-scopeBtn') == null, 'a single available scope has no switch')
  assert.equal(app.popover.querySelector('.dsh-an-scopeSummary .dsh-an-scopeCount').textContent, '1')
  assert.equal(app.button.dataset.scope, 'global')
  assert.match(app.button.title, /全局 · 1 条待续/)
  assert.deepEqual(rowsOf(app.popover).map(textOf), ['其他工作区的便笺'])
  const input = app.popover.querySelector('.dsh-an-input')
  assert.equal(input.placeholder, '随手记一条')

  await typeInto(app, input, '不绑定工作区的便笺')
  await app.act(async () => { app.popover.querySelector('.dsh-an-addBtn').click() })
  await app.settle(20)

  assert.deepEqual(standaloneItems(app.window).map(item => item.text), ['不绑定工作区的便笺'])
  assert.deepEqual(rowsOf(app.popover).map(textOf), ['不绑定工作区的便笺', '其他工作区的便笺'],
    'Global still orders by time when there is no current workspace')
  assert.deepEqual(JSON.parse(app.window.localStorage.getItem(WORKSPACE_KEY)).workspaces['ws-other'], existingList)
  assert.equal(app.window.localStorage.getItem('dsh.sideby-note'), null, 'no legacy session list is created')
  await app.dispose()
})

test('空白会话遵循显式全局选择', async t => {
  const app = await bootBundle(t, {
    prepare: window => {
      seedSession(window, [note('a', '甲', 1)])
      window.localStorage.setItem('dsh.sideby-note.scope-mode', 'global')
    },
    props: { ...workspaceProps(), ...blankSessions() },
  })
  await app.open()

  const counts = [...app.popover.querySelectorAll('.dsh-an-scopeCount')].map(node => node.textContent)
  assert.deepEqual(counts, ['1', '1'])
  assert.equal(app.popover.querySelector('.dsh-an-scopeName').textContent, '共享工作区')
  assert.equal(app.popover.querySelector('[data-scope-mode="global"]').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(rowsOf(app.popover).map(textOf), ['甲'])
  assert.equal(app.window.localStorage.getItem('dsh.sideby-note.scope-mode'), 'global',
    'opening a blank session does not rewrite the stored choice')
  await app.dispose()
})

test('待续计数等待宿主快照并保留完整工作区名称', async t => {
  const workspaceName = '一个用于检验单行标题栏在空间不足时如何显示完整名称的工作区'
  let resolveSnapshot
  const snapshot = new Promise(resolve => { resolveSnapshot = resolve })
  t.after(() => resolveSnapshot({ ok: false, status: 404, json: async () => ({}) }))
  const app = await bootBundle(t, {
    props: workspaceProps(workspaceName),
    fetch: url => url === '/dsh-sideby-note/store' ? snapshot : Promise.resolve({ ok: false, status: 404 }),
  })
  await app.open()
  const countTexts = () => [...app.popover.querySelectorAll('.dsh-an-scopeCount')].map(node => node.textContent)
  const workspaceButton = app.popover.querySelector('[data-scope-mode="workspace"]')
  assert.deepEqual(countTexts(), ['—', '—'])
  assert.equal(workspaceButton.querySelector('.dsh-an-scopeName').textContent, workspaceName)
  assert.match(workspaceButton.getAttribute('aria-label'), /正在读取便笺/)
  assert.match(app.popover.querySelector('.dsh-an-listStatus').textContent, /正在读取便笺/)
  assert.ok(app.popover.querySelector('.dsh-an-empty') == null)
  assert.ok(app.button.querySelector('.dsh-an-headerCount') == null)

  await app.act(async () => {
    resolveSnapshot({ ok: true, status: 200, json: async () => ({
      ok: true, data: { sessions: {}, prefs: {}, workspaces: {
        'ws-1': { workspaceId: 'ws-1', updatedAt: 1, items: [note('a', '归档', 1, { done: true, completedAt: 2 })] },
        'ws-2': { workspaceId: 'ws-2', updatedAt: 1, items: [note('b', '待续', 1)] },
      } },
    }) })
  })
  assert.deepEqual(countTexts(), ['1', '0'], 'archive does not count toward either scope')
  assert.equal(workspaceButton.getAttribute('aria-label'), `当前工作区：${workspaceName} · 0 条待续`)
  assert.ok(app.popover.querySelector('.dsh-an-listStatus') == null)
  assert.ok(app.button.querySelector('.dsh-an-headerCount') == null)
  assert.match(app.button.title, /0 条待续/)
  await app.dispose()
})

test('存储读不到时按空继续且不丢输入', async t => {
  const app = await bootBundle(t, {
    prepare: window => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() { throw new Error('denied') },
      })
    },
  })
  // Even when localStorage is denied, toggling the detail-page switch works in memory.
  const configEntry = app.registered.find(entry => entry.meta.name === 'plugins.bundle.config')
  const settingsHost = app.document.createElement('div')
  app.document.body.appendChild(settingsHost)
  const settingsRoot = app.ReactDOMClient.createRoot(settingsHost)
  await app.act(async () => {
    settingsRoot.render(app.React.createElement(configEntry.component, { view: 'page' }))
  })
  await app.act(async () => { settingsHost.querySelector('[role="switch"]').click() })
  await app.render()
  await app.open()

  assert.equal(rowsOf(app.popover).length, 0, 'an unreadable store renders an empty list')
  assert.ok(app.button.querySelector('.dsh-an-headerCount') == null, 'an empty list hides the badge instead of showing 0')

  const input = app.popover.querySelector('.dsh-an-input')
  await typeInto(app, input, '还能打字吗')
  await app.act(async () => { app.popover.querySelector('.dsh-an-addBtn').click() })
  await app.settle(20)

  assert.equal(input.value, '还能打字吗', 'the typed text stays in the input')
  assert.equal(rowsOf(app.popover).length, 0, 'no phantom note is rendered')
  assert.match(app.popover.querySelector('.dsh-an-popFoot').textContent, /本地存储不可用/,
    'the panel says storage is unavailable')
  await app.act(async () => { settingsRoot.unmount() })
  await app.dispose()
})

test('写入失败时读取不降级且保留输入', async t => {
  const app = await bootBundle(t, {
    prepare: window => {
      seedStandalone(window, [note('a', '已经保存的', 1)])
      const real = window.localStorage
      window.__realStorage = real
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: {
          getItem: key => real.getItem(key),
          removeItem: key => real.removeItem(key),
          setItem() {
            const error = new Error('quota')
            error.name = 'QuotaExceededError'
            throw error
          },
        },
      })
    },
  })
  await app.open()

  assert.deepEqual(rowsOf(app.popover).map(textOf), ['已经保存的'], 'a full store still reads normally')

  const input = app.popover.querySelector('.dsh-an-input')
  await typeInto(app, input, '写不进去的')
  await app.act(async () => { app.popover.querySelector('.dsh-an-addBtn').click() })
  await app.settle(20)

  assert.equal(input.value, '写不进去的', 'the typed text is kept')
  assert.deepEqual(rowsOf(app.popover).map(textOf), ['已经保存的'], 'the failed note never appears')
  const footer = app.popover.querySelector('.dsh-an-popFoot')
  assert.ok(footer.querySelector('details') == null)
  assert.match(footer.querySelector(':scope > [role="status"]')?.textContent ?? '', /本地存储不可用/,
    'the failure is visible at the bottom of the panel')

  assert.equal(standaloneItems({ localStorage: app.window.__realStorage }).length, 1, 'nothing half-written reached the store')

  // Archiving by hand fails the same way: even when copying succeeded, the note stays open and reports the partial failure.
  const copied = []
  Object.defineProperty(app.window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async text => { copied.push(text) } },
  })
  await pressRowButton(app.act, rowByText(app.popover, '已经保存的'), '复制并归档')
  await app.settle(20)
  assert.deepEqual(copied, ['已经保存的'], 'the text still reached the clipboard')
  assert.equal(app.document.querySelector('[data-test-toast]')?.textContent, '已复制，归档失败，请重试')
  assert.equal(app.document.querySelector('[data-test-toast]')?.getAttribute('data-test-toast'), 'warning')
  assert.equal(rowByText(app.popover, '已经保存的').classList.contains('dsh-an-rowArchived'), false, 'a failed archive keeps the row open')
  const [kept] = standaloneItems({ localStorage: app.window.__realStorage })
  assert.equal(kept.done, false)
  assert.equal('completedAt' in kept, false)
  await app.dispose()
})

const retryButton = app => app.document.querySelector('.dsh-an-copyStatus button')

async function failedTextCopy(t) {
  let expire
  const app = await bootBundle(t, {
    onToast: done => { expire = done },
    prepare: window => seedStandalone(window, [note('a', '归档原文\n第二行', 1), note('b', '另一条', 2)]),
  })
  const clipboard = { writeText: async () => { throw new Error('clipboard denied') } }
  Object.defineProperty(app.window.navigator, 'clipboard', { configurable: true, value: clipboard })
  const panel = await app.open()
  const input = panel.querySelector('.dsh-an-input')
  await typeInto(app, input, '正在写的草稿')
  await pressRowButton(app.act, rowByText(panel, '归档原文\n第二行'), '复制并归档')
  assert.equal(retryButton(app)?.textContent, '再次复制')
  await app.act(async () => expire())
  assert.equal(retryButton(app)?.textContent, '再次复制', 'retry outlives the toast')
  return { app, clipboard, input, toast: () => app.document.querySelector('[data-test-toast]') }
}

test('再次复制只取归档原文，失败仍可重试，保留两处草稿和等待期间的编辑', async t => {
  const { app, clipboard, input, toast } = await failedTextCopy(t)
  const stored = app.window.localStorage.getItem(WORKSPACE_KEY)
  const composer = app.document.querySelector('[data-composer-input]')
  composer.value = '会话草稿'
  assert.equal(input.value, '正在写的草稿')
  const writes = []
  const pending = Promise.withResolvers()
  clipboard.writeText = text => { writes.push(text); return pending.promise }
  const retry = retryButton(app)
  await app.act(async () => {
    retry.dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, detail: 1 }))
    retry.click()
  })
  assert.equal(retry.getAttribute('aria-busy'), 'true')
  assert.deepEqual(writes, ['归档原文\n第二行'])
  await typeInto(app, input, '等待中又写了一段')
  await app.act(async () => pending.reject(new Error('denied again')))
  assert.equal(toast()?.textContent, '复制失败，请重试')
  assert.equal(toast()?.getAttribute('data-test-toast'), 'warning')
  assert.equal(retryButton(app)?.textContent, '再次复制')
  clipboard.writeText = async text => { writes.push(text) }
  await app.act(async () => retryButton(app).click())
  assert.equal(toast()?.textContent, '已复制')
  assert.equal(toast()?.getAttribute('data-test-toast'), 'success')
  assert.ok(!retryButton(app))
  assert.deepEqual(writes, ['归档原文\n第二行', '归档原文\n第二行'])
  assert.equal(input.value, '等待中又写了一段')
  assert.equal(composer.value, '会话草稿')
  assert.equal(app.window.localStorage.getItem(WORKSPACE_KEY), stored)
  assert.ok(!app.document.querySelector('textarea[readonly]'), 'fallback leaves no archived text in the document')
})

test('再次复制等待时保留按钮焦点，成功后将焦点交给相邻分区', async t => {
  const { app, clipboard } = await failedTextCopy(t)
  const pending = Promise.withResolvers()
  clipboard.writeText = () => pending.promise
  const retry = retryButton(app)
  await app.act(async () => { retry.focus(); retry.click() })
  assert.equal(retry.getAttribute('aria-disabled'), 'true')
  assert.equal(app.window.getComputedStyle(retry).cursor, 'progress')
  assert.ok(app.document.activeElement === retry)
  await app.act(async () => pending.resolve())
  assert.ok(app.document.activeElement === app.popover.querySelector('.dsh-an-doneToggle'))
})

test('再次复制降级时还原等待期间改选的草稿和反向选区', async t => {
  const { app, clipboard, input, toast } = await failedTextCopy(t)
  const pending = Promise.withResolvers()
  clipboard.writeText = () => pending.promise
  const retry = retryButton(app)
  await app.act(async () => { retry.focus(); retry.click() })
  input.focus()
  input.setSelectionRange(1, 4, 'backward')
  app.document.execCommand = () => {
    app.document.querySelector('textarea[readonly]').focus()
    input.setSelectionRange(0, 0)
    return true
  }
  await app.act(async () => pending.reject(new Error('denied')))
  assert.equal(toast()?.textContent, '已复制')
  assert.ok(app.document.activeElement === input)
  assert.deepEqual([input.selectionStart, input.selectionEnd, input.selectionDirection], [1, 4, 'backward'])
})

test('再次复制降级失败也保留页面上新选中的正文', async t => {
  const { app, clipboard, toast } = await failedTextCopy(t)
  const pending = Promise.withResolvers()
  clipboard.writeText = () => pending.promise
  const retry = retryButton(app)
  await app.act(async () => { retry.focus(); retry.click() })
  const text = rowByText(app.popover, '另一条').querySelector('.dsh-an-text').firstChild
  const selection = app.document.getSelection()
  selection.setBaseAndExtent(text, 2, text, 0)
  app.document.execCommand = () => {
    selection.removeAllRanges()
    throw new Error('denied')
  }
  await app.act(async () => pending.reject(new Error('denied')))
  assert.equal(toast()?.textContent, '复制失败，请重试')
  assert.equal(selection.toString(), '另一')
  assert.equal(selection.anchorOffset, 2)
  assert.ok(app.document.activeElement === retry)
})

test('再次复制的迟到结果不能替换后一条归档提示或恢复已过期的操作', async t => {
  const { app, clipboard, toast } = await failedTextCopy(t)
  const pending = Promise.withResolvers()
  clipboard.writeText = () => pending.promise
  await app.act(async () => retryButton(app).click())
  clipboard.writeText = async () => {}
  await pressRowButton(app.act, rowByText(app.popover, '另一条'), '复制并归档')
  await app.act(async () => pending.reject(new Error('too late')))
  assert.equal(toast()?.textContent, '已复制并归档')
  assert.ok(!retryButton(app))
})

test('会话切换使再次复制失效，迟到的成功不再提示', async t => {
  const { app, clipboard, toast } = await failedTextCopy(t)
  const pending = Promise.withResolvers()
  clipboard.writeText = () => pending.promise
  await app.act(async () => retryButton(app).click())
  await app.render({ sessionId: 'session-2' })
  assert.ok(!retryButton(app))
  await app.act(async () => pending.resolve())
  assert.ok(!toast())
})

test('再次复制前记录已变但跨页通知尚未送达时不写剪贴板', async t => {
  const { app, clipboard, toast } = await failedTextCopy(t)
  clipboard.writeText = t.mock.fn(async () => {})
  seedStandalone(app.window, [note('a', '改过的正文', 1, { done: true, completedAt: 2 })])
  await app.act(async () => retryButton(app).click())
  assert.equal(clipboard.writeText.mock.callCount(), 0)
  assert.match(toast()?.textContent, /便笺已更改/)
  assert.ok(!retryButton(app))
})

for (const [change, update] of [
  ['删除', () => []],
  ['修改', item => [{ ...item, text: '别处的新内容' }]],
  ['重新归档', item => [{ ...item, completedAt: item.completedAt + 1 }]],
]) {
  test(`另一标签页${change}后再次复制失效`, async t => {
    const { app, clipboard, toast } = await failedTextCopy(t)
    const pending = Promise.withResolvers()
    clipboard.writeText = () => pending.promise
    await app.act(async () => retryButton(app).click())
    await app.act(async () => {
      seedStandalone(app.window, update(standaloneItems(app.window).find(item => item.id === 'a')))
      app.window.dispatchEvent(new app.window.StorageEvent('storage', { key: WORKSPACE_KEY }))
    })
    assert.ok(!retryButton(app))
    await app.act(async () => pending.resolve())
    assert.ok(!toast())
  })
}

test('关闭后重开面板不保留再次复制，过期的失败不再回退到旧剪贴板接口', async t => {
  const { app, clipboard, toast } = await failedTextCopy(t)
  const pending = Promise.withResolvers()
  clipboard.writeText = () => pending.promise
  await app.act(async () => retryButton(app).click())
  await app.act(async () => app.button.click())
  await app.open()
  assert.ok(!retryButton(app))
  app.document.execCommand = t.mock.fn(() => true)
  await app.act(async () => pending.reject(new Error('expired')))
  assert.equal(app.document.execCommand.mock.callCount(), 0)
  assert.ok(!toast())
})

test('行尾归档按钮复制并归档（纯附件只归档、取消归档不复制），键盘焦点落到接替的一条', async t => {
  const attachment = { id: 'a'.repeat(64), name: 'clip.png', size: 12, type: 'image/png' }
  const app = await bootBundle(t, {
    prepare: window => seedSession(window, [
      { id: 'att', text: '', attachments: [attachment], done: false, createdAt: 0, updatedAt: 0 },
      note('a', '甲', 1),
      note('b', '乙', 2),
      note('c', '丙', 3),
    ]),
  })
  const copied = []
  let failCopy = false
  Object.defineProperty(app.window.navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async text => {
        if (failCopy) throw new Error('clipboard denied')
        copied.push(text)
      },
    },
  })
  await app.open()
  const composer = app.window.document.querySelector('[data-composer-input]')
  const openRows = () => [...app.popover.querySelectorAll('.dsh-an-rows:not(.dsh-an-doneRows) > .dsh-an-row')]
  const toast = () => app.document.querySelector('[data-test-toast]')
  assert.deepEqual(openRows().map(textOf), ['丙', '乙', '甲', ''])

  const nextFrame = () => app.act(async () => { await new Promise(resolve => app.window.requestAnimationFrame(resolve)) })
  const focusAndPress = async (row, label) => {
    const button = rowButton(row, label)
    assert.ok(button, `row has no ${label} button`)
    await app.act(async () => {
      button.focus()
      button.click()
    })
  }
  await focusAndPress(openRows()[0], '复制并归档')
  await nextFrame()
  const archived = standaloneItems(app.window).find(item => item.id === 'c')
  assert.equal(archived.done, true)
  assert.ok(archived.completedAt > 0, 'archiving by hand stamps the completion time')
  assert.deepEqual(copied, ['丙'])
  assert.equal(toast()?.textContent, '已复制并归档')
  assert.equal(toast()?.getAttribute('data-test-toast'), 'success')
  assert.equal(composer.value, '', 'archiving by hand writes nothing into the conversation')
  assert.deepEqual(openRows().map(textOf), ['乙', '甲', ''])
  assert.ok(app.window.document.activeElement === openRows()[0].querySelector('.dsh-an-archive'), 'focus moves to the archive toggle of the row that took its place')
  await app.settle(20)
  assert.equal(app.button.querySelector('.dsh-an-headerCount').textContent, '3')

  // Focus the user moved elsewhere while the write ran stays where they put it.
  await focusAndPress(rowByText(app.popover, '乙'), '复制并归档')
  composer.focus()
  await nextFrame()
  assert.deepEqual(openRows().map(textOf), ['甲', ''])
  assert.ok(app.window.document.activeElement === composer, 'archiving does not pull focus back from the composer')

  // Clipboard failure never blocks archiving and reports a non-success warning.
  failCopy = true
  await focusAndPress(rowByText(app.popover, '甲'), '复制并归档')
  await nextFrame()
  assert.equal(standaloneItems(app.window).find(item => item.id === 'a').done, true)
  assert.equal(toast()?.textContent, '已归档，复制失败')
  assert.equal(toast()?.getAttribute('data-test-toast'), 'warning')
  assert.deepEqual(copied, ['丙', '乙'])

  // An attachment-only note archives without touching the clipboard, and emptying hands focus to the section head.
  failCopy = false
  const attRow = openRows()[0]
  assert.equal(rowButton(attRow, '复制并归档'), undefined)
  await focusAndPress(attRow, '归档')
  await nextFrame()
  assert.deepEqual(openRows(), [])
  assert.deepEqual(copied, ['丙', '乙'], 'attachment-only archive leaves the clipboard untouched')
  assert.equal(toast()?.textContent, '已归档')
  assert.equal(toast()?.getAttribute('data-test-toast'), 'success')
  assert.ok(app.window.document.activeElement?.classList.contains('dsh-an-doneToggle'), 'focus lands on a section head')

  // Unarchiving reopens the note without touching the clipboard.
  await app.act(async () => { app.popover.querySelector('.dsh-an-doneHead .dsh-an-doneToggle').click() })
  await pressRowButton(app.act, rowByText(app.popover, '乙'), '取消归档')
  const reopened = standaloneItems(app.window).find(item => item.id === 'b')
  assert.equal(reopened.done, false)
  assert.equal('completedAt' in reopened, false, 'reopening drops the archive stamp')
  assert.deepEqual(copied, ['丙', '乙'], 'unarchiving leaves the clipboard untouched')
  assert.equal(toast()?.textContent, '已移回待续')
  assert.deepEqual(openRows().map(textOf), ['乙'])
  await pressRowButton(app.act, rowByText(app.popover, '乙'), '复制并归档')
  assert.equal(standaloneItems(app.window).find(item => item.id === 'b').done, true, 'the reopened note offers 复制并归档 again')
  assert.deepEqual(copied, ['丙', '乙', '乙'])
  await app.dispose()
})

test('另一个标签页写入后本页视图同步', async t => {
  const app = await bootBundle(t, {
    prepare: window => seedStandalone(window, [note('a', '甲', 1)]),
  })
  await app.open()
  assert.equal(rowsOf(app.popover).length, 1)

  // Another tab writes without this one seeing the event; the event is what the
  // browser would deliver afterwards.
  const store = JSON.parse(app.window.localStorage.getItem(WORKSPACE_KEY))
  store.workspaces[UNASSIGNED].items.unshift(note('b', '乙', 2))
  app.window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify(store))
  await app.act(async () => {
    app.window.dispatchEvent(new app.window.StorageEvent('storage', { key: WORKSPACE_KEY }))
  })
  await app.settle(80)

  assert.deepEqual(rowsOf(app.popover).map(textOf).sort(), ['乙', '甲'].sort(), 'the open panel follows the other tab')
  assert.equal(app.button.querySelector('.dsh-an-headerCount').textContent, '2', 'the badge follows too')

  // A deletion in the other tab must reach this view as well.
  const trimmed = JSON.parse(app.window.localStorage.getItem(WORKSPACE_KEY))
  trimmed.workspaces[UNASSIGNED].items = trimmed.workspaces[UNASSIGNED].items.filter(item => item.id !== 'b')
  app.window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify(trimmed))
  await app.act(async () => {
    app.window.dispatchEvent(new app.window.StorageEvent('storage', { key: WORKSPACE_KEY }))
  })
  await app.settle(80)
  assert.deepEqual(rowsOf(app.popover).map(textOf), ['甲'], 'the removed note disappears here too')
  assert.equal(app.button.querySelector('.dsh-an-headerCount').textContent, '1', 'the badge counts the removal')
  await app.dispose()
})

test('面板宽高夹在边界内并支持复位', async t => {
  const app = await bootBundle(t)
  await app.open()
  const handle = app.popover.querySelector('.dsh-an-resizeHandle')
  assert.ok(app.popover.querySelector('.dsh-an-resizeHandleBottom') == null)
  const press = async key => {
    await app.act(async () => {
      handle.dispatchEvent(new app.window.KeyboardEvent('keydown', { key, bubbles: true }))
    })
  }
  const width = () => Number(app.window.localStorage.getItem('dsh.sideby-note.panel-width'))
  const height = () => Number(app.window.localStorage.getItem('dsh.sideby-note.panel-height'))

  for (let i = 0; i < 40; i += 1) await press('ArrowLeft')
  const max = Math.min(720, app.window.innerWidth - 32)
  assert.ok(width() <= max, `width ${width()} must not exceed ${max}`)
  assert.ok(width() > 0)

  const desktopWidth = app.window.innerWidth
  const resizeViewport = async viewportWidth => {
    await app.act(async () => {
      app.window.innerWidth = viewportWidth
      app.window.dispatchEvent(new app.window.Event('resize'))
    })
  }
  await resizeViewport(390)
  const panelWidth = Number.parseFloat(app.popover.style.width)
  const rightInset = Number.parseFloat(app.popover.style.right)
  assert.ok(rightInset >= 12, 'the narrow panel keeps its right margin')
  assert.ok(390 - rightInset - panelWidth >= 12, 'the anchor offset must leave room for the panel and left margin')
  await resizeViewport(desktopWidth)

  for (let i = 0; i < 80; i += 1) await press('ArrowRight')
  assert.ok(width() >= 280, `width ${width()} must not go below 280`)

  for (let i = 0; i < 40; i += 1) await press('ArrowDown')
  const maxHeight = Math.max(240, app.window.innerHeight - 64 - 16)
  assert.ok(height() <= maxHeight, `height ${height()} must not exceed ${maxHeight}`)
  assert.ok(height() >= 240)

  for (let i = 0; i < 40; i += 1) await press('ArrowUp')
  assert.ok(height() >= 240, `height ${height()} must not go below 240`)

  await press('Home')
  assert.equal(width(), 360)
  assert.equal(app.window.localStorage.getItem('dsh.sideby-note.panel-height'), null)
  assert.equal(app.popover.style.height, '')
  await app.dispose()
})

test('清除确认 5 秒后失效', async t => {
  const app = await bootBundle(t, {
    prepare: window => {
      // Let the five-second confirm window expire without waiting five seconds.
      const real = window.setTimeout.bind(window)
      window.setTimeout = (fn, ms, ...rest) => real(fn, ms === 5000 ? 150 : ms, ...rest)
      seedSession(window, [
        note('a', '已完成的一条', 1, { done: true, completedAt: 2 }),
        note('b', '还开着', 3),
      ])
    },
  })
  await app.open()
  await app.act(async () => { app.popover.querySelector('.dsh-an-doneHead .dsh-an-doneToggle').click() })
  await app.settle(20)

  await app.act(async () => { app.popover.querySelector('.dsh-an-clear').click() })
  assert.ok(app.popover.querySelector('.dsh-an-clearConfirm'), 'the first click asks for confirmation')

  await app.settle(220)
  assert.ok(app.popover.querySelector('.dsh-an-clearConfirm') == null, 'the confirmation dismisses itself')
  assert.equal(standaloneItems(app.window).length, 2, 'nothing was deleted by the timeout')

  await app.act(async () => { app.popover.querySelector('.dsh-an-clear').click() })
  assert.ok(app.popover.querySelector('.dsh-an-clearConfirm'), 'a later click asks again instead of deleting')
  await app.dispose()
})

test('未知语言回落英文', async t => {
  const app = await bootBundle(t, { locale: 'xx' })
  await app.open()

  assert.equal(app.popover.querySelector('.dsh-an-popTitle').textContent, 'Sideby Note',
    'an unknown locale falls back to English')
  const text = app.popover.textContent
  assert.equal(text.includes('边记部'), false, 'never falls back to Chinese')
  assert.equal(/popover\.[a-z]/i.test(text), false, 'never renders a raw dictionary key')
  await app.dispose()
})

test('迁移失败时保留源记录且重试不重复', async t => {
  const legacyNotes = [note('a', '甲', 1), note('b', '乙', 2)]
  let failWrite = true
  const app = await bootBundle(t, {
    prepare: window => {
      seedSession(window, legacyNotes)
      const storage = window.localStorage
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: {
          getItem: key => storage.getItem(key),
          removeItem: key => storage.removeItem(key),
          setItem(key, value) {
            if (failWrite && key === WORKSPACE_KEY) throw new Error('quota')
            storage.setItem(key, value)
          },
        },
      })
    },
    props: workspaceProps(),
  })
  const storage = app.window.localStorage
  assert.equal(storage.getItem(WORKSPACE_KEY), null, 'the destination write failed')
  assert.deepEqual(JSON.parse(storage.getItem('dsh.sideby-note')).sessions['session-1'].items, legacyNotes)

  failWrite = false
  await app.remount(workspaceProps())
  const migrated = () => JSON.parse(storage.getItem(WORKSPACE_KEY)).workspaces['ws-1']
  assert.deepEqual(migrated().items.map(item => item.id), ['a', 'b'])
  assert.deepEqual(JSON.parse(storage.getItem('dsh.sideby-note')).sessions, {}, 'the successful retry removes the source')

  const first = migrated()
  await app.remount(workspaceProps())
  assert.deepEqual(migrated(), first, 'reopening the workspace keeps the migrated list identical')
  await app.dispose()
})

test('切换范围本身不写入任何清单', async t => {
  const app = await bootBundle(t, {
    prepare: window => seedSession(window, [note('a', '甲', 1)]),
    props: workspaceProps(),
  })
  await app.open()
  await app.settle(40)

  const storedLists = () => [app.window.localStorage.getItem('dsh.sideby-note'), app.window.localStorage.getItem(WORKSPACE_KEY)]
  const before = storedLists()

  const input = app.popover.querySelector('.dsh-an-input')
  await typeInto(app, input, '半截草稿')
  await app.act(async () => { app.popover.querySelector('[data-scope-mode="global"]').click() })
  await app.settle(40)

  assert.deepEqual(storedLists(), before, 'changing the view leaves note storage identical')
  await app.act(async () => { app.popover.querySelector('[data-scope-mode="workspace"]').click() })
  await app.settle(20)
  assert.deepEqual(storedLists(), before, 'returning to Workspace leaves note storage identical')
  assert.equal(input.value, '半截草稿', 'the draft survives the round trip')
  await app.dispose()
})

test('畸形记录被清洗而不是渲染成乱码', async t => {
  const app = await bootBundle(t, {
    prepare: window => window.localStorage.setItem('dsh.sideby-note', JSON.stringify({
      version: 1,
      sessions: {
        'session-1': {
          items: [
            'not-an-object',
            { id: 'a', text: '甲', done: false, createdAt: 1 },
            { id: 'a', text: '乙', done: false, createdAt: 2 },
            { text: '丙', done: 'yes', createdAt: 'bad' },
            { id: 'c', text: '   ', done: false, createdAt: 3 },
            null,
          ],
        },
      },
    })),
  })
  await app.open()

  const rows = rowsOf(app.popover)
  assert.equal(rows.length, 3, 'non-objects and blank text are dropped')
  assert.deepEqual(rows.map(textOf), ['丙', '乙', '甲'], 'the surviving records display newest first')
  assert.equal(app.popover.textContent.includes('undefined'), false, 'nothing renders as undefined')

  await typeInto(app, app.popover.querySelector('.dsh-an-input'), '新增一条')
  await app.act(async () => { app.popover.querySelector('.dsh-an-addBtn').click() })
  await app.settle(20)

  const stored = standaloneItems(app.window)
  assert.equal(stored.length, 4, 'the store is rewritten with sanitised records')
  assert.equal(new Set(stored.map(item => item.id)).size, 4, 'duplicate ids were reassigned')
  assert.equal(stored.find(item => item.text === '丙').done, false, 'a non-boolean done reads as false')
  await app.dispose()
})

test('相对时间按经过时长分档', async t => {
  const now = Date.now()
  const app = await bootBundle(t, {
    prepare: window => seedSession(window, [
      note('d', '丁', now - 2 * 86400_000),
      note('c', '丙', now - 3 * 3600_000),
      note('b', '乙', now - 2 * 60_000),
      note('a', '甲', now - 30_000),
      note('e', '戊', now - 10 * 86400_000),
    ]),
  })
  await app.open()

  const meta = Object.fromEntries(rowsOf(app.popover).map(row => [
    textOf(row),
    row.querySelector('.dsh-an-meta').textContent,
  ]))
  assert.equal(meta['甲'], '刚刚')
  assert.equal(meta['乙'], '2 分钟前')
  assert.equal(meta['丙'], '3 小时前')
  assert.equal(meta['丁'], '2 天前')
  assert.match(meta['戊'], /^\d{1,2}月\d{1,2}日$/, 'older notes show a date')
  await app.dispose()
})

test('大清单仍可展示与新增', async t => {
  const items = Array.from({ length: 400 }, (_, index) => note(`n${index}`, `第 ${index} 条`, index + 1))
  const app = await bootBundle(t, { prepare: window => seedSession(window, items) })
  await app.open()

  assert.equal(rowsOf(app.popover).length, 400, 'a list well past 300 renders in full')

  await typeInto(app, app.popover.querySelector('.dsh-an-input'), '大清单里再加一条')
  await app.act(async () => { app.popover.querySelector('.dsh-an-addBtn').click() })
  await app.settle(20)
  assert.equal(standaloneItems(app.window).length, 401, 'adding to a large list is not refused')
  await app.dispose()
})

test('旧前缀偏好不会影响递入', async t => {
  const legacyKey = 'dsh.sideby-note.forward-prefix'
  const app = await bootBundle(t, {
    prepare: window => {
      seedSession(window, [note('a', '原始便笺', 1)])
      window.localStorage.setItem(legacyKey, '旧版前缀：')
    },
  })
  await app.open()

  await app.act(async () => { rowByText(app.popover, '原始便笺').querySelector('.dsh-an-insert').click() })
  assert.equal(app.window.document.querySelector('[data-composer-input]').value, '原始便笺')
  assert.equal(app.window.localStorage.getItem(legacyKey), '旧版前缀：')
  await app.dispose()
})

test('归档条目没有再次递入操作', async t => {
  const app = await bootBundle(t, {
    prepare: window => seedSession(window, [note('a', '要递入的', 1)]),
  })
  await app.open()

  const row = () => rowByText(app.popover, '要递入的')
  const composer = app.window.document.querySelector('[data-composer-input]')
  await app.act(async () => { row().querySelector('.dsh-an-insert').click() })
  await app.act(async () => { app.popover.querySelector('.dsh-an-doneHead .dsh-an-doneToggle').click() })
  assert.equal(composer.value, '要递入的')
  assert.ok(row().classList.contains('dsh-an-rowArchived'))
  assert.ok(row().querySelector('.dsh-an-insert') == null)
  assert.equal(app.window.localStorage.getItem('dsh.sideby-note.forwarded'), null)
  await app.dispose()
})

test('DSH 快捷键切换面板并跟随当前绑定', async t => {
  let command, onCatalogChange
  let rows = []
  const shortcuts = {
    config: { getSnapshot: () => ({ status: 'ready' }) },
    catalog: {
      getSnapshot: () => rows,
      subscribe(listener) {
        onCatalogChange = listener
        return () => { onCatalogChange = undefined }
      },
    },
    register(value) {
      command = value
      return () => { command = undefined }
    },
  }
  const app = await bootBundle(t, { shortcuts })
  assert.equal(command.id, 'dsh-sideby-note.toggle')
  assert.equal(command.label(), '打开或收起边记部')
  for (const [profile, binding] of Object.entries(command.defaults)) {
    const [runtime, platform] = profile.split(':')
    assert.equal(binding.code, 'KeyE')
    assert.deepEqual([...binding.modifiers], runtime === 'desktop' ? ['primary'] : ['primary', 'alt'])
    assert.equal(bindingIssue(normalizeBinding(binding, platform), runtime, platform), null)
  }
  assert.equal(Object.keys(command.defaults).length, 5)
  assert.equal(command.defaults['web:linux'], undefined)
  assert.equal(isWebBindingAllowed(normalizeBinding(command.defaults['desktop:macos'], 'macos'), 'macos'), false)

  const publishBinding = async (keys, aria) => {
    rows = [{ id: command.id, keys, aria, conflicts: [], issue: null }]
    await app.act(async () => { onCatalogChange() })
  }
  const button = app.button
  const title = button.title
  await publishBinding(['⌘', 'E'], 'Meta+E')
  assert.equal(button.getAttribute('aria-keyshortcuts'), 'Meta+E')
  assert.equal(button.title, `${title} (⌘ E)`)

  const context = { region: 'editable', target: null, modal: null }
  assert.equal(command.resolve(context).status, 'pass', 'a hidden button cannot toggle notes')
  button.getClientRects = () => [button.getBoundingClientRect()]
  assert.equal(command.resolve({ ...context, modal: 'settings' }).status, 'pass')
  for (const expanded of [true, false]) {
    const result = command.resolve(context)
    assert.equal(result.status, 'handled')
    await app.act(async () => result.run())
    assert.equal(Boolean(app.document.querySelector('.dsh-an-popover')), expanded)
    assert.equal(button.getAttribute('aria-expanded'), String(expanded))
  }
  await publishBinding(['⌥', '⌘', 'N'], 'Alt+Meta+N')
  assert.equal(button.getAttribute('aria-keyshortcuts'), 'Alt+Meta+N')
  await publishBinding([], undefined)
  assert.equal(button.hasAttribute('aria-keyshortcuts'), false)
  assert.equal(button.title, title)

  await app.dispose()
  assert.equal(command, undefined)
  assert.equal(onCatalogChange, undefined)
})

test('录入框在目录加载中与无标题工作区始终只显示单句占位并在有正文时隐藏', async t => {
  const pendingWorkspaces = selector => selector({ phase: 'pending', state: 'loading', items: [] })
  const untitledWorkspaces = selector => selector({
    phase: 'ready',
    state: 'idle',
    items: [{ workspaceId: 'ws-untitled', path: '/untitled', title: '', sessionIds: ['session-1'], createdAt: '', updatedAt: '' }],
  })
  const titledWorkspaces = selector => selector({
    phase: 'ready',
    state: 'idle',
    items: [{ workspaceId: 'ws-untitled', path: '/untitled', title: '实验室', sessionIds: ['session-1'], createdAt: '', updatedAt: '' }],
  })
  const app = await bootBundle(t, { props: { useWorkspaces: pendingWorkspaces } })
  await app.open()
  const input = () => app.popover.querySelector('.dsh-an-input')
  assert.ok(app.popover.querySelector('.dsh-an-destination') == null)
  assert.equal(input().placeholder, '正在确认工作区归属')

  await typeInto(app, input(), '先记半句')
  assert.equal(input().placeholder, '')
  assert.ok(app.popover.querySelector('.dsh-an-destination') == null)

  await typeInto(app, input(), '')
  assert.equal(input().placeholder, '正在确认工作区归属')

  await app.render({ useWorkspaces: untitledWorkspaces })
  assert.ok(app.popover.querySelector('.dsh-an-destination') == null)
  assert.equal(input().placeholder, '随手记一条')

  await app.render({ useWorkspaces: titledWorkspaces })
  assert.ok(app.popover.querySelector('.dsh-an-destination') == null)
  assert.equal(input().placeholder, '关于实验室...')

  await app.dispose()
})

test('插件详情页默认隐藏顶部入口且默认右上角浮窗，支持实时切换、同步显露入口按钮与非法值回落', async t => {
  let command
  const shortcuts = {
    config: { getSnapshot: () => ({ status: 'ready' }) },
    catalog: { getSnapshot: () => [], subscribe: () => () => {} },
    register: value => {
      command = value
      return () => { command = undefined }
    },
  }
  // Rejection case: corrupt placement value in storage normalizes to 'right'.
  const app = await bootBundle(t, {
    defaultHeaderEntry: true,
    shortcuts,
    prepare: win => { win.localStorage.setItem('dsh.sideby-note.popover-placement', 'bogus') },
  })
  assert.equal(Boolean(app.document.querySelector('.dsh-an-headerBtn')), false, 'header entry is hidden at rest by default')

  const configEntry = app.registered.find(entry => entry.meta.name === 'plugins.bundle.config')
  assert.ok(configEntry, 'registers plugins.bundle.config')
  assert.equal(configEntry.meta.key, '@miorin/dsh-sideby-note')

  const host = app.document.createElement('div')
  app.document.body.appendChild(host)
  const settingsRoot = app.ReactDOMClient.createRoot(host)

  // Summary view renders nothing.
  await app.act(async () => {
    settingsRoot.render(app.React.createElement(configEntry.component, { view: 'summary' }))
  })
  assert.equal(host.textContent, '')

  assert.equal(app.registered.some(entry => entry.meta.name === 'conversation.input.right'), false)
  await app.act(async () => {
    settingsRoot.render(app.React.createElement(configEntry.component, { view: 'page' }))
  })
  const toggle = () => host.querySelector('[data-dsh-sideby-note-hide-header] [role="switch"]')
  const tabFor = value => host.querySelector(`[role="tab"][data-value="${value}"]`)
  assert.equal(host.querySelectorAll('[role="switch"]').length, 1, 'only the header has a visibility switch')
  assert.ok(toggle(), 'settings page renders the header switch')
  assert.equal(toggle().getAttribute('aria-checked'), 'true')
  assert.match(host.textContent, /隐藏顶部入口按钮/)
  assert.match(host.textContent, /浮窗显示位置/)
  assert.equal(tabFor('right')?.getAttribute('aria-selected'), 'true')
  assert.equal(tabFor('center')?.getAttribute('aria-selected'), 'false')

  // Default (hideHeader=true, placement='right'): pressing shortcut opens top-right popover
  // AND simultaneously reveals the top-right header entry button anchored to it.
  const chatInput = app.document.querySelector('[data-composer-input]')
  chatInput.focus()
  assert.ok(app.document.activeElement === chatInput)

  const openRes = command.resolve({ region: 'editable', target: null, modal: null })
  assert.equal(openRes.status, 'handled')
  await app.act(async () => openRes.run())

  const openPopover = app.document.querySelector('.dsh-an-popover')
  assert.ok(openPopover, 'shortcut opens top-right popover')
  assert.equal(openPopover.getAttribute('data-placement'), 'right')
  const rightHandle = openPopover.querySelector('.dsh-an-resizeHandle')
  assert.equal(rightHandle?.getAttribute('data-corner'), 'bottom-left')
  assert.match(rightHandle?.querySelector('path')?.getAttribute('d') ?? '', /^M 6\.27\b/)
  const tempButton = app.document.querySelector('._headerUtilities > .dsh-an-headerBtn')
  assert.ok(tempButton, 'top-right button is shown while right popover is open even if hidden at rest')
  assert.equal(tempButton.getAttribute('data-active'), 'true')
  assert.equal(tempButton.getAttribute('aria-expanded'), 'true')

  // Live switching placement to 'center' moves the open popover to center, flips corner
  // to bottom-right, and hides the temporary header button immediately.
  await app.act(async () => { tabFor('center').click() })
  assert.equal(app.window.localStorage.getItem('dsh.sideby-note.popover-placement'), 'center')
  assert.equal(tabFor('center')?.getAttribute('aria-selected'), 'true')
  assert.equal(Boolean(app.document.querySelector('.dsh-an-headerBtn')), false, 'temporary button unmounts in center mode')
  const centeredPopover = app.document.querySelector('.dsh-an-popover')
  assert.equal(centeredPopover?.getAttribute('data-placement'), 'center')
  const centeredHandle = centeredPopover?.querySelector('.dsh-an-resizeHandle')
  assert.equal(centeredHandle?.getAttribute('data-corner'), 'bottom-right')
  assert.match(centeredHandle?.querySelector('path')?.getAttribute('d') ?? '', /^M 21\.73\b/)

  // Live switching placement back to 'right' remounts the temporary header button and restores bottom-left corner.
  await app.act(async () => { tabFor('right').click() })
  assert.equal(app.window.localStorage.getItem('dsh.sideby-note.popover-placement'), 'right')
  assert.ok(app.document.querySelector('._headerUtilities > .dsh-an-headerBtn'), 'temporary button remounts when switched back to right')
  const restoredPopover = app.document.querySelector('.dsh-an-popover')
  assert.equal(restoredPopover?.getAttribute('data-placement'), 'right')
  assert.equal(restoredPopover?.querySelector('.dsh-an-resizeHandle')?.getAttribute('data-corner'), 'bottom-left')

  // Closing via shortcut unmounts BOTH the popover and temporary header button and restores focus to chatInput.
  restoredPopover.querySelector('.dsh-an-input').focus()
  await app.act(async () => command.resolve({ region: 'editable', target: null, modal: null }).run())
  assert.equal(Boolean(app.document.querySelector('.dsh-an-popover')), false)
  assert.equal(Boolean(app.document.querySelector('.dsh-an-headerBtn')), false, 'temporary button hides again after closing')
  assert.ok(app.document.activeElement === chatInput, 'focus returns to chatInput rather than the unmounted button')

  // Opening again and clicking the temporary top-right button closes both cleanly.
  chatInput.focus()
  await app.act(async () => command.resolve({ region: 'editable', target: null, modal: null }).run())
  const revealedBtn = app.document.querySelector('._headerUtilities > .dsh-an-headerBtn')
  assert.ok(revealedBtn)
  await app.act(async () => { revealedBtn.click() })
  assert.equal(Boolean(app.document.querySelector('.dsh-an-popover')), false)
  assert.equal(Boolean(app.document.querySelector('.dsh-an-headerBtn')), false)

  // Turning off hideHeader with placement='center': header button stays visible at rest,
  // and clicking it opens a centered popover with bottom-right handle.
  await app.act(async () => {
    toggle().click()
    tabFor('center').click()
  })
  assert.equal(toggle().getAttribute('aria-checked'), 'false')
  assert.equal(app.window.localStorage.getItem('dsh.sideby-note.hide-header-entry'), 'false')
  const permanentBtn = app.document.querySelector('._headerUtilities > .dsh-an-headerBtn')
  assert.ok(permanentBtn, 'header entry stays mounted when hiding is disabled')

  await app.act(async () => { permanentBtn.click() })
  const clickCentered = app.document.querySelector('.dsh-an-popover')
  assert.equal(clickCentered?.getAttribute('data-placement'), 'center')
  assert.equal(clickCentered?.querySelector('.dsh-an-resizeHandle')?.getAttribute('data-corner'), 'bottom-right')
  assert.equal(permanentBtn.getAttribute('aria-expanded'), 'true')

  await app.act(async () => { permanentBtn.click() })
  assert.equal(Boolean(app.document.querySelector('.dsh-an-popover')), false)
  assert.ok(app.document.querySelector('._headerUtilities > .dsh-an-headerBtn'), 'permanent button remains after close')

  const key = 'dsh.sideby-note.hide-header-entry'
  await app.act(async () => host.querySelector('[data-dsh-sideby-note-hide-header] [data-knobs-toggle]').click())
  assert.equal(app.window.localStorage.getItem(key), 'true')
  const sync = async value => app.act(async () => {
    app.window.localStorage.setItem(key, value)
    app.window.dispatchEvent(new app.window.StorageEvent('storage', { key, newValue: value }))
  })
  await sync('false')
  assert.equal(toggle().getAttribute('aria-checked'), 'false')
  assert.ok(app.document.querySelector('.dsh-an-headerBtn'))
  await sync('invalid')
  assert.equal(toggle().getAttribute('aria-checked'), 'true')
  assert.ok(app.document.querySelector('.dsh-an-headerBtn') == null)

  await app.act(async () => { settingsRoot.unmount() })
  await app.dispose()
})

test('空白新会话在隐藏顶部入口且默认右上角浮窗时，按快捷键同步显露角落入口并在关闭后隐藏', async t => {
  let command
  const shortcuts = {
    config: { getSnapshot: () => ({ status: 'ready' }) },
    catalog: { getSnapshot: () => [], subscribe: () => () => {} },
    register: value => {
      command = value
      return () => { command = undefined }
    },
  }
  const blankSessions = selector => selector({ byId: { 'session-1': { blank: true } } })
  const app = await bootBundle(t, {
    defaultHeaderEntry: true,
    shortcuts,
    html: '<!doctype html><html><body>'
      + '<div data-conversation-header-corner></div>'
      + '<div data-conversation-session="session-1"><textarea data-composer-input></textarea></div>'
      + '</body></html>',
    props: { useSessions: blankSessions },
  })
  assert.equal(Boolean(app.document.querySelector('.dsh-an-headerBtn')), false, 'corner button hidden at rest')

  const chatInput = app.document.querySelector('[data-composer-input]')
  chatInput.focus()
  await app.act(async () => command.resolve({ region: 'editable', target: null, modal: null }).run())
  const cornerBtn = app.document.querySelector('[data-conversation-header-corner] > .dsh-an-headerBtn')
  assert.ok(cornerBtn, 'corner entry button mounts while top-right popover is open')
  assert.equal(cornerBtn.getAttribute('data-anchor'), 'corner')
  assert.equal(app.document.querySelector('.dsh-an-popover')?.getAttribute('data-placement'), 'right')

  await app.act(async () => command.resolve({ region: 'editable', target: null, modal: null }).run())
  assert.equal(Boolean(app.document.querySelector('.dsh-an-popover')), false)
  assert.equal(Boolean(app.document.querySelector('.dsh-an-headerBtn')), false, 'corner entry hides again after close')
  assert.ok(app.document.activeElement === chatInput)

  await app.dispose()
})

test('隐藏顶部入口且设为居中后按快捷键在 main 区域中央开关浮窗，支持右下角对称缩放、侧栏跟随、填入与焦点恢复', async t => {
  let command
  let activePanelId = null
  const panelListeners = new Set()
  const layout = {
    panelInfo: {
      getSnapshot: () => ({ activePanelId }),
      subscribe: listener => {
        panelListeners.add(listener)
        return () => { panelListeners.delete(listener) }
      },
    },
  }
  const shortcuts = {
    config: { getSnapshot: () => ({ status: 'ready' }) },
    catalog: { getSnapshot: () => [], subscribe: () => () => {} },
    register: value => {
      command = value
      return () => { command = undefined }
    },
  }

  const app = await bootBundle(t, {
    defaultHeaderEntry: true,
    shortcuts,
    services: { layout },
    prepare: win => { win.localStorage.setItem('dsh.sideby-note.popover-placement', 'center') },
  })
  Object.defineProperty(app.window, 'innerWidth', { value: 1200, configurable: true })
  Object.defineProperty(app.window, 'innerHeight', { value: 800, configurable: true })

  // Mount realistic DSH frame columns: 280px sidebar + main area spanning x: 280..1200.
  let mainRect = { left: 280, right: 1200, top: 0, bottom: 800, width: 920, height: 800 }
  const sidebarCol = app.document.createElement('div')
  const sidebarSlot = app.document.createElement('div')
  sidebarSlot.setAttribute('data-slot', 'sidebar')
  sidebarCol.appendChild(sidebarSlot)
  const mainPanel = app.document.createElement('div')
  mainPanel.getBoundingClientRect = () => mainRect
  const mainSlot = app.document.createElement('div')
  mainSlot.setAttribute('data-slot', 'main')
  mainSlot.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 })
  mainPanel.appendChild(mainSlot)
  app.document.body.append(sidebarCol, mainPanel)

  assert.ok(app.document.querySelector('.dsh-an-headerBtn') == null)

  // Rejection cases: modal active or currently on the Sideby Note global panel.
  assert.equal(command.resolve({ region: 'editable', target: null, modal: 'settings' }).status, 'pass')
  activePanelId = 'dsh-sideby-note'
  assert.equal(command.resolve({ region: 'editable', target: null, modal: null }).status, 'pass')
  activePanelId = null

  // Focus the conversation composer before pressing the shortcut.
  const chatInput = app.document.querySelector('[data-composer-input]')
  chatInput.focus()
  assert.ok(app.document.activeElement === chatInput)

  const openRes = command.resolve({ region: 'editable', target: null, modal: null })
  assert.equal(openRes.status, 'handled')
  await app.act(async () => openRes.run())

  const popover = app.document.querySelector('.dsh-an-popover')
  assert.ok(popover, 'shortcut opens a floating popover while header button is hidden')
  assert.equal(popover.getAttribute('data-placement'), 'center')
  assert.equal(popover.style.left, '560px')
  assert.equal(popover.style.right, 'auto')

  // Symmetrical drag resize via the bottom-right handle keeps the floating window centered in main.
  const handle = popover.querySelector('.dsh-an-resizeHandle')
  assert.ok(handle)
  assert.equal(handle.getAttribute('data-corner'), 'bottom-right')
  await app.act(async () => {
    handle.dispatchEvent(new app.window.MouseEvent('pointerdown', { button: 0, clientX: 920, clientY: 500, bubbles: true }))
    app.window.dispatchEvent(new app.window.MouseEvent('pointermove', { clientX: 960, clientY: 540, bubbles: true }))
    app.window.dispatchEvent(new app.window.MouseEvent('pointerup', { bubbles: true }))
  })
  assert.equal(popover.style.width, '440px')
  assert.equal(popover.style.left, '520px')

  // Collapsing the left sidebar re-centers the floating window in the wider main region (56..1200).
  mainRect = { left: 56, right: 1200, top: 0, bottom: 800, width: 1144, height: 800 }
  await app.act(async () => {
    mainPanel.dispatchEvent(new app.window.Event('transitionend'))
  })
  assert.equal(popover.style.left, '408px')

  // Adding a note and clicking Insert writes into the active conversation composer.
  const noteInput = popover.querySelector('.dsh-an-input')
  await typeInto(app, noteInput, '居中浮窗记一条')
  await app.act(async () => {
    popover.querySelector('.dsh-an-add').dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }))
  })
  const insertBtn = popover.querySelector('.dsh-an-insert')
  assert.ok(insertBtn)
  await app.act(async () => { insertBtn.click() })
  assert.equal(chatInput.value, '居中浮窗记一条')

  // Pressing the shortcut again closes the centered floating window and restores focus.
  noteInput.focus()
  const closeRes = command.resolve({ region: 'editable', target: null, modal: null })
  assert.equal(closeRes.status, 'handled')
  await app.act(async () => closeRes.run())
  assert.ok(app.document.querySelector('.dsh-an-popover') == null)
  assert.ok(app.document.activeElement === chatInput)

  // Re-opening and dismissing via Escape also restores focus to the conversation input.
  await app.act(async () => command.resolve({ region: 'editable', target: null, modal: null }).run())
  const reopened = app.document.querySelector('.dsh-an-popover')
  assert.ok(reopened)
  const reopenedInput = reopened.querySelector('.dsh-an-input')
  reopenedInput.focus()
  await app.act(async () => {
    reopenedInput.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  assert.equal(Boolean(app.document.querySelector('.dsh-an-popover')), false)
  assert.ok(app.document.activeElement === chatInput)

  await app.dispose()
})

const availableWorkspace = async (_, init) => init.body && JSON.parse(init.body).op === 'workspace.check'
  ? { ok: true, status: 200, json: async () => ({ ok: true, available: true }) }
  : { ok: false, status: 404, json: async () => ({}) }

test('左侧栏全局面板入口、行尾待续计数与主列全局页面协同工作', async t => {
  let command
  const openedWorkspaces = []
  const openedSessions = []
  const workspacesSnapshot = {
    phase: 'ready',
    state: 'idle',
    items: [
      { workspaceId: 'ws-a', path: '/a', title: 'Alpha', sessionIds: ['session-1'], createdAt: '', updatedAt: '' },
      { workspaceId: 'ws-b', path: '/b', title: 'Beta', sessionIds: ['session-b'], createdAt: '', updatedAt: '' },
    ],
  }
  const sessionsSnapshot = {
    phase: 'ready',
    byId: {
      'session-1': { id: 'session-1', displayTitle: '当前会话 Alpha', blank: false },
      'session-b': { id: 'session-b', displayTitle: '目标会话 Beta', blank: false },
    },
  }
  const useWorkspaces = selector => selector(workspacesSnapshot)
  const useSessions = selector => selector(sessionsSnapshot)
  const services = {
    uiWorkspace: {
      openWorkspace: async id => { openedWorkspaces.push(id) },
      openSession: id => { openedSessions.push(id) },
    },
    sessions: {
      list: { getSnapshot: () => sessionsSnapshot, subscribe: () => () => {} },
    },
  }
  const shortcuts = {
    config: { getSnapshot: () => ({ status: 'ready' }) },
    catalog: { getSnapshot: () => [], subscribe: () => () => {} },
    register: value => {
      command = value
      return () => { command = undefined }
    },
  }

  const app = await bootBundle(t, {
    defaultHeaderEntry: true,
    shortcuts,
    services,
    fetch: availableWorkspace,
    prepare: window => {
      window.localStorage.setItem('dsh.sideby-note.workspaces', JSON.stringify({
        version: 1,
        workspaces: {
          'ws-a': {
            workspaceId: 'ws-a',
            updatedAt: 20,
            items: [
              { id: 'n1', text: '绑定在当前会话的便笺', done: false, createdAt: 20, updatedAt: 20, linkedSessionId: 'session-1' },
              { id: 'n2', text: '工作区 Alpha 第二条', done: false, createdAt: 10, updatedAt: 10 },
            ],
          },
          'ws-b': {
            workspaceId: 'ws-b',
            updatedAt: 15,
            items: [
              { id: 'nb', text: '工作区 Beta 便笺', done: false, createdAt: 15, updatedAt: 15, linkedSessionId: 'session-b' },
            ],
          },
        },
      }))
    },
  })

  // 1. Verify sidebar.panellist entry and direct SVG icon.
  const navEntry = app.registered.find(entry => entry.meta.name === 'sidebar.panellist')
  const trailingEntry = app.registered.find(entry => entry.meta.name === 'sidebar.panellist.trailing')
  const mainEntry = app.registered.find(entry => entry.meta.name === 'main')
  assert.ok(navEntry && trailingEntry && mainEntry)
  assert.equal(navEntry.meta.id, 'dsh-sideby-note')
  assert.equal(navEntry.meta.order, 15)
  assert.equal(navEntry.meta.label(), '边记部')
  assert.equal(mainEntry.meta.key, 'dsh-sideby-note')

  const sidebarHost = app.document.createElement('div')
  app.document.body.appendChild(sidebarHost)
  const sidebarRoot = app.ReactDOMClient.createRoot(sidebarHost)
  await app.act(async () => {
    sidebarRoot.render(app.React.createElement(app.React.Fragment, null,
      app.React.createElement('div', { id: 'icon-16' }, app.React.createElement(navEntry.component, { size: 16, active: false })),
      app.React.createElement('div', { id: 'icon-18' }, app.React.createElement(navEntry.component, { size: 18, active: true })),
      app.React.createElement('div', { id: 'trail-wide' }, app.React.createElement(trailingEntry.component, { wide: true, active: false })),
      app.React.createElement('div', { id: 'trail-rail' }, app.React.createElement(trailingEntry.component, { wide: false, active: false })),
    ))
  })
  assert.equal(sidebarHost.querySelector('#icon-16 > svg')?.getAttribute('width'), '16')
  assert.equal(sidebarHost.querySelector('#icon-18 > svg')?.getAttribute('width'), '18')
  assert.equal(sidebarHost.querySelector('#trail-wide > span[aria-hidden="true"]')?.textContent, '3')
  assert.equal(sidebarHost.querySelector('#trail-wide .dsh-an-srOnly')?.textContent, '3 条待续')
  assert.equal(sidebarHost.querySelector('#trail-rail')?.textContent, '')

  // 2. Open a floating popover first, then mount the main Global Panel and verify it closes the floating popover.
  await app.act(async () => command.resolve({ region: 'editable', target: null, modal: null }).run())
  assert.ok(app.document.querySelector('.dsh-an-popover'))

  const mainHost = app.document.createElement('div')
  app.document.body.appendChild(mainHost)
  const mainRoot = app.ReactDOMClient.createRoot(mainHost)
  await app.act(async () => {
    mainRoot.render(app.React.createElement(mainEntry.component, { useWorkspaces, useSessions }))
  })
  assert.ok(app.document.querySelector('.dsh-an-popover') == null, 'mounting Global Panel closes floating popover')
  const stage = mainHost.querySelector('.dsh-an-mainStage')
  assert.ok(stage, 'renders global panel stage')
  assert.equal(stage.querySelector('h1.dsh-an-mainTitle')?.textContent, '边记部')
  assert.ok(stage.querySelector('.dsh-an-popClose') == null, 'global panel has no close button')
  assert.ok(stage.querySelector('.dsh-an-resizeHandle') == null, 'global panel has no floating resize handle')

  await app.act(async () => stage.querySelector('.dsh-an-scopePicker button').click())
  const betaMenuItem = stage.querySelector('[role="menuitem"][data-menu-id="ws-b"]')
  assert.equal(betaMenuItem.querySelector('.dsh-an-menuRowCount')?.textContent, '1')
  await app.act(async () => betaMenuItem.click())
  assert.equal(stage.querySelectorAll('.dsh-an-row').length, 1)
  assert.equal(stage.querySelector('.dsh-an-input').placeholder, '关于Beta...', 'empty composer follows the filtered workspace')
  assert.equal(stage.querySelector('.dsh-an-leading .dsh-an-insert').getAttribute('aria-label'), '写入绑定会话的草稿并归档')
  assert.deepEqual(openedWorkspaces, [])
  await app.act(async () => stage.querySelector('[data-scope-mode="global"]').click())
  assert.equal(stage.querySelector('[data-scope-mode="global"]').getAttribute('aria-pressed'), 'true')
  assert.equal(stage.querySelector('.dsh-an-scopeWorkspace .dsh-an-scopeName')?.textContent, 'Beta', 'second segment remains mounted after returning to Global')
  assert.equal(stage.querySelector('.dsh-an-input').placeholder, '关于Alpha...', 'returning to Global falls back to the recent workspace')

  // Escape does not dismiss the Global Panel.
  const mainInputForEscape = stage.querySelector('.dsh-an-input')
  mainInputForEscape.focus()
  await app.act(async () => {
    mainInputForEscape.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  assert.equal(Boolean(mainHost.querySelector('.dsh-an-mainStage')), true)

  // Open notes carry their write action in the leading column; context labels only navigate or filter.
  const rows = [...stage.querySelectorAll('.dsh-an-row')]
  assert.equal(rows.length, 3)
  assert.equal(stage.querySelectorAll('.dsh-an-leading .dsh-an-insert').length, 3)
  assert.equal(stage.querySelectorAll('.dsh-an-rowContext [data-test-icon="insert"]').length, 0)
  assert.equal(rowByText(stage, '绑定在当前会话的便笺').querySelector('.dsh-an-leading .dsh-an-insert').getAttribute('aria-label'), '写入绑定会话的草稿并归档')
  assert.equal(rowByText(stage, '工作区 Alpha 第二条').querySelector('.dsh-an-leading .dsh-an-insert').getAttribute('aria-label'), '写入 Alpha 的新会话草稿并归档')

  // Clicking a session link for activeSessionId ('session-1') only navigates to that conversation.
  const sessionJumpButtons = [...stage.querySelectorAll('.dsh-an-sessionJump')]
  assert.equal(sessionJumpButtons.length, 2, 'every linked session is clickable on the Global Panel')
  assert.match(sessionJumpButtons[0].getAttribute('aria-label'), /打开绑定的会话.*当前会话 Alpha/)
  await app.act(async () => { sessionJumpButtons[0].click() })
  assert.deepEqual(openedSessions, ['session-1'])
  await app.settle()
  assert.equal(app.document.querySelector('[data-composer-input]').value, '', 'session link never writes draft')

  // Clicking a workspace label filters the list without creating a session.
  const wsJump = [...stage.querySelectorAll('.dsh-an-workspaceJump')].find(btn => btn.textContent.includes('Beta'))
  assert.ok(wsJump)
  await app.act(async () => { wsJump.click() })
  assert.deepEqual(openedWorkspaces, [])
  assert.equal(stage.querySelectorAll('.dsh-an-row').length, 1)
  await app.act(async () => stage.querySelector('[data-scope-mode="global"]').click())

  // Default Global Panel composer targets Alpha; toggling to Unassigned persists an unassigned note.
  const mainInput = stage.querySelector('.dsh-an-input')
  const mainToggle = stage.querySelector('form .dsh-an-bindingToggle')
  assert.equal(mainToggle.dataset.binding, 'workspace')
  await app.act(async () => { mainToggle.click() })
  assert.equal(mainToggle.dataset.binding, 'none')
  await typeInto(app, mainInput, '全局面板新草稿')
  const savedDrafts = JSON.parse(app.window.localStorage.getItem('dsh.sideby-note.drafts'))
  assert.equal(savedDrafts.add, '全局面板新草稿')
  assert.equal(savedDrafts.workspaceId, 'sideby-note:unassigned')
  assert.equal(savedDrafts.sessions, undefined)

  await app.act(async () => {
    stage.querySelector('.dsh-an-add').dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }))
  })
  assert.equal(sidebarHost.querySelector('#trail-wide > span[aria-hidden="true"]')?.textContent, '4')

  const unassignedRow = rowByText(stage, '全局面板新草稿')
  assert.ok((unassignedRow.querySelector('.dsh-an-rowContext button')) == null || unassignedRow.querySelector('.dsh-an-rowContext .dsh-an-workspaceJump'))
  assert.equal(unassignedRow.querySelector('.dsh-an-leading .dsh-an-insert').getAttribute('aria-label'), '选择工作区并新建会话填入')

  // Recalling a workspace note preserves its original workspace on re-submit.
  const alphaRow = [...stage.querySelectorAll('.dsh-an-row')].find(row => row.textContent.includes('工作区 Alpha 第二条'))
  await pressRowButton(app.act, alphaRow, '退回')
  assert.equal(stage.querySelector('.dsh-an-input').value, '工作区 Alpha 第二条')
  await app.act(async () => {
    stage.querySelector('.dsh-an-add').dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }))
  })
  const storedWorkspaces = JSON.parse(app.window.localStorage.getItem('dsh.sideby-note.workspaces')).workspaces
  assert.ok(storedWorkspaces['ws-a'].items.some(item => item.text === '工作区 Alpha 第二条'))

  // Manual archive copies and archives inline and keeps pure filter navigation on archived rows.
  const stageCopied = []
  Object.defineProperty(app.window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async text => { stageCopied.push(text) } },
  })
  const resubmitted = [...stage.querySelectorAll('.dsh-an-row')].find(row => textOf(row) === '工作区 Alpha 第二条')
  assert.ok(resubmitted.querySelector('.dsh-an-leading .dsh-an-insert'))
  await pressRowButton(app.act, resubmitted, '复制并归档')
  assert.deepEqual(stageCopied, ['工作区 Alpha 第二条'])
  const archivedInStage = JSON.parse(app.window.localStorage.getItem('dsh.sideby-note.workspaces'))
    .workspaces['ws-a'].items.find(item => item.text === '工作区 Alpha 第二条')
  assert.equal(archivedInStage.done, true, 'archiving from the global view writes the note\'s own workspace')
  if (!stage.querySelector('.dsh-an-rowArchived')) await app.act(async () => stage.querySelector('.dsh-an-doneHead .dsh-an-doneToggle').click())
  const archivedRow = rowByText(stage, '工作区 Alpha 第二条')
  assert.ok(!archivedRow.querySelector('.dsh-an-leading .dsh-an-insert'))
  assert.equal(archivedRow.querySelector('.dsh-an-workspaceJump').getAttribute('aria-label'), '只看 Alpha 的便笺')

  await app.act(async () => {
    mainRoot.unmount()
    sidebarRoot.unmount()
  })
  await app.dispose()
})

test('全局页仅向所选链接打开的可见草稿写入一次，离开面板后归档原便笺', async t => {
  for (const scenario of ['session', 'workspace', 'changed', 'superseded', 'other', 'retry']) {
    await t.test(scenario, async t => {
      const calls = []
      const sessions = { phase: 'ready', byId: { 'session-1': { blank: false }, blank: { blank: true } } }
      const app = await bootBundle(t, {
        fetch: availableWorkspace,
        props: workspaceProps(),
        services: { sessions: { list: { getSnapshot: () => sessions, subscribe: () => () => {} }, scope: () => undefined }, uiWorkspace: {
          openSession: id => { calls.push(id) },
          openWorkspace: async (id, beforeOpen) => {
            calls.push(id)
            if (scenario !== 'superseded') beforeOpen('blank')
          },
        } },
        prepare: window => {
          window.localStorage.setItem('dsh.sideby-note.section-order', JSON.stringify({ open: 'manual' }))
          window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify({ version: 1, workspaces: {
            'ws-1': { workspaceId: 'ws-1', updatedAt: 2, items: [
              note('a', '原文', 2, scenario === 'session' ? { linkedSessionId: 'session-1' } : {}), note('b', '另一条', 1),
            ] },
          } }))
        },
      })
      const readNotes = () => JSON.parse(app.window.localStorage.getItem(WORKSPACE_KEY)).workspaces['ws-1'].items
      const original = () => readNotes().find(item => item.id === 'a')
      const chat = app.document.querySelector('[data-composer-input]')
      chat.value = '已有草稿'
      const host = app.document.createElement('div')
      app.document.body.appendChild(host)
      const root = app.ReactDOMClient.createRoot(host)
      t.after(() => app.act(async () => root.unmount()))
      const main = app.registered.find(entry => entry.meta.name === 'main').component
      await app.act(async () => root.render(app.React.createElement(main, workspaceProps())))
      const row = rowByText(host, '原文')
      const selected = row.querySelector('.dsh-an-leading .dsh-an-insert')
      if (scenario === 'session') {
        selected.focus()
        await app.act(async () => selected.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
        assert.equal(readNotes()[1].id, 'a')
        assert.ok(app.document.activeElement === selected)
        assert.deepEqual(calls, [])
      }
      await app.act(async () => { selected.click(); selected.click() })
      assert.deepEqual(calls, [scenario === 'session' ? 'session-1' : 'ws-1'])
      if (scenario !== 'superseded') {
        assert.equal(row.querySelectorAll('[aria-busy="true"]').length, 1)
        assert.equal(selected.getAttribute('aria-busy'), 'true')
      }
      assert.equal(original().done, false)
      if (scenario === 'changed') {
        const data = JSON.parse(app.window.localStorage.getItem(WORKSPACE_KEY))
        data.workspaces['ws-1'].items[0].text = '其他窗口的修改'
        app.window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify(data))
      }
      await app.act(async () => root.unmount())
      const blank = chat.parentElement.cloneNode(true)
      blank.dataset.conversationSession = 'blank'
      app.document.body.appendChild(blank)
      const other = blank.querySelector('textarea')
      other.value = '新会话草稿'
      if (scenario !== 'session') await app.render({ sessionId: scenario === 'other' ? 'elsewhere' : 'blank', ...workspaceProps() })
      const storage = app.window.localStorage
      const save = storage.setItem
      if (scenario === 'retry') storage.setItem = function (key, value) {
        if (key === WORKSPACE_KEY) throw new Error('quota')
        save.call(this, key, value)
      }
      await app.settle(70)
      assert.equal(chat.value, scenario === 'session' ? '已有草稿\n原文' : '已有草稿')
      assert.equal(other.value, ['workspace', 'retry'].includes(scenario) ? '新会话草稿\n原文' : '新会话草稿')
      assert.equal(original().linkedSessionId, scenario === 'session' ? 'session-1' : undefined)
      assert.equal(original().done, ['session', 'workspace'].includes(scenario))
      if (scenario === 'retry') {
        storage.setItem = save
        const popover = await app.open()
        const retry = rowByText(popover, '原文').querySelector('.dsh-an-insert')
        assert.equal(retry.getAttribute('aria-label'), '重试归档')
        await app.act(async () => retry.click())
        assert.equal(original().done, true)
        assert.equal(other.value, '新会话草稿\n原文')
        assert.equal(chat.value, '已有草稿')
      }
      await app.dispose()
    })
  }
})
