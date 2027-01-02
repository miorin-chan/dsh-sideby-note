import assert from 'node:assert/strict'
import test from 'node:test'
import { bootBundle } from './testkit/bundle.mts'
import { pressRowButton } from './testkit/menu.mts'

const WORKSPACES = 'dsh.sideby-note.workspaces'
const DRAFTS = 'dsh.sideby-note.drafts'
const UNASSIGNED = 'sideby-note:unassigned'
const workspaceId = 'workspace-1'
const toSessionLabel = '绑定到当前会话'
const toWorkspaceOnlyLabel = '改为仅绑定工作区'
const toNoneLabel = '解除绑定'
const openLabel = '打开绑定的会话'
const old = { id: 'old', text: '旧便笺', done: false, createdAt: 1, updatedAt: 1 }
const workspaces = [{ workspaceId, title: 'Demo', sessionIds: ['session-1', 'session-2'] }]
const useWorkspaces = select => select({ items: workspaces, phase: 'ready' })
const sessionRows = Object.fromEntries(['session-1', 'session-2'].map((id, index) => [id, { displayTitle: `Talk ${index + 1}` }]))

function clickOf(root, label: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(node => node.getAttribute('aria-label') === label)
  assert.ok(button, `button ${label}`)
  return button
}

async function fixture(t, options: {
  useWorkspaces?: (select: (state: any) => any) => any
  useSessions?: (select: (state: any) => any) => any
  prepare?: (window: Window) => void
} = {}) {
  let navigation: string | undefined
  const activeUseWorkspaces = options.useWorkspaces ?? useWorkspaces
  const app = await bootBundle(t, {
    html: '<!doctype html><html><body><div class="_headerUtilities"></div>'
      + ['session-1', 'session-2'].map(id => `<div data-conversation-session="${id}"><textarea data-composer-input></textarea></div>`).join('')
      + '</body></html>',
    props: {
      useWorkspaces: activeUseWorkspaces,
      ...(options.useSessions ? { useSessions: options.useSessions } : {}),
    },
    services: {
      sessions: { scope: () => undefined, list: {
        getSnapshot: (() => {
          const snapshot = { phase: 'ready', byId: sessionRows }
          return () => snapshot
        })(),
        subscribe: () => () => {},
      } },
      uiWorkspace: { openSession: id => { navigation = id }, openWorkspace: async () => {} },
    },
    prepare(window) {
      if (options.prepare) options.prepare(window)
      else window.localStorage.setItem('dsh.sideby-note', JSON.stringify({ version: 1, sessions: { 'session-2': { items: [old] } } }))
    },
  })
  const selectSession = (sessionId: string) => app.render({
    sessionId,
    useWorkspaces: activeUseWorkspaces,
    ...(options.useSessions ? { useSessions: options.useSessions } : {}),
  })
  const workspaceItems = (owner = workspaceId) =>
    JSON.parse(app.window.localStorage.getItem(WORKSPACES))?.workspaces?.[owner]?.items ?? []
  const panel = () => app.document.querySelector('.dsh-an-popover')!
  const row = (text: string) => [...panel().querySelectorAll('.dsh-an-row')].find(node => node.querySelector('.dsh-an-text')?.textContent === text)
  const field = () => panel().querySelector<HTMLTextAreaElement>('.dsh-an-input')!
  const chat = (sessionId: string) => app.document.querySelector<HTMLTextAreaElement>(`[data-conversation-session="${sessionId}"] textarea`)!
  const click = async (button: HTMLElement) => app.act(async () => { button.click() })
  const type = async (text: string) => {
    const setter = Object.getOwnPropertyDescriptor(app.window.HTMLTextAreaElement.prototype, 'value')!.set!
    await app.act(async () => {
      setter.call(field(), text)
      field().dispatchEvent(new app.window.Event('input', { bubbles: true }))
    })
  }
  const add = async () => click(panel().querySelector<HTMLButtonElement>('.dsh-an-addBtn')!)
  await app.open()
  return { app, items: workspaceItems, panel, row, field, chat, click, type, add, selectSession, get navigation() { return navigation } }
}

test('顶部范围筛选仅切换列表且保留偏好，显示计数与未归属', async t => {
  let items = [...workspaces, { workspaceId: 'other', title: 'Other', sessionIds: [] }]
  const f = await fixture(t, { useWorkspaces: select => select({ items, phase: 'ready' }) })
  const store = f.app.window.localStorage
  const scopeKey = 'dsh.sideby-note.scope-mode'
  const preference = store.getItem(scopeKey)
  const switchFilter = async (menuId: string) => {
    await f.click(clickOf(f.panel(), '切换边记部工作区'))
    const button = f.panel().querySelector<HTMLButtonElement>(`[role="menuitem"][data-menu-id="${menuId}"]`)!
    assert.ok(button, `menu item ${menuId}`)
    await f.click(button)
  }
  const toggleBtn = () => f.panel().querySelector<HTMLButtonElement>('form .dsh-an-bindingToggle')!
  const wsPickerBtn = () => f.panel().querySelector<HTMLButtonElement>('form .dsh-an-workspacePickerBtn')
  try {
    await f.click(clickOf(f.panel(), '切换边记部工作区'))
    assert.equal(f.panel().querySelector('[data-menu-id="workspace-1"] .dsh-an-menuRowCount')?.textContent, '1')
    assert.equal(f.panel().querySelector('[data-menu-id="global"] .dsh-an-menuRowCount')?.textContent, '1')
    assert.ok(f.panel().querySelector(`[data-menu-id="${UNASSIGNED}"]`))
    await f.click(f.panel().querySelector<HTMLButtonElement>('[data-menu-id="other"]')!)
    assert.equal(f.navigation, undefined)
    assert.equal(f.row('旧便笺'), undefined)
    assert.equal(f.panel().querySelector('.dsh-an-scopeWorkspace')?.getAttribute('data-visiting'), 'true')
    // Empty unpinned draft follows the explicitly filtered real workspace (priority #1).
    assert.equal(toggleBtn().dataset.binding, 'workspace')
    assert.equal(wsPickerBtn()?.querySelector('.dsh-an-destText')?.textContent, 'Other')
    assert.equal(f.field().placeholder, '关于Other...')

    await f.type('另一工作区')
    await f.add()
    assert.equal(f.items('other')[0].text, '另一工作区')
    assert.equal(f.items('other')[0].linkedSessionId, undefined)
    assert.equal(f.panel().querySelector('.dsh-an-scopeWorkspace .dsh-an-scopeCount')?.textContent, '1')

    // Draft pinned to Other stays visible and unchanged when switching the list filter to Global.
    await f.type('跨面板草稿')
    await f.click(f.panel().querySelector<HTMLButtonElement>('[data-scope-mode="global"]')!)
    assert.ok(f.row('旧便笺'))
    assert.equal(wsPickerBtn()?.querySelector('.dsh-an-destText')?.textContent, 'Other')
    await f.click(clickOf(f.panel(), '关闭边记部'))
    await f.app.open()
    assert.equal(f.panel().querySelector('.dsh-an-scopeName')?.textContent, 'Demo')
    await f.type('跨面板草稿续写')
    await f.add()
    assert.equal(f.items('other')[0].text, '跨面板草稿续写')
    assert.equal(f.items('other')[0].linkedSessionId, undefined)
    // Next fresh draft defaults back to Demo workspace-only (no linkedSessionId).
    assert.equal(toggleBtn().dataset.binding, 'workspace')
    assert.equal(wsPickerBtn()?.querySelector('.dsh-an-destText')?.textContent, 'Demo')
    await f.type('回到当前工作区')
    await f.add()
    assert.equal(f.items()[0].text, '回到当前工作区')
    assert.equal(f.items()[0].linkedSessionId, undefined)

    await switchFilter('other')
    assert.equal(wsPickerBtn()?.querySelector('.dsh-an-destText')?.textContent, 'Other')
    await f.click(f.panel().querySelector<HTMLButtonElement>('[data-scope-mode="global"]')!)
    assert.equal(wsPickerBtn()?.querySelector('.dsh-an-destText')?.textContent, 'Demo', 'Global filter falls back to conversation workspace')
    await switchFilter('other')
    await f.selectSession('session-2')
    assert.equal(f.panel().querySelector('.dsh-an-scopeName')?.textContent, 'Demo')
    await switchFilter('other')
    items = workspaces
    await f.selectSession('session-2')
    assert.equal(f.field().placeholder, '关于Demo...')
    assert.ok(!f.panel().querySelector('.dsh-an-pickerBtn'), 'single workspace with 0 unassigned notes hides picker')
    assert.equal(store.getItem(scopeKey), preference)
  } finally { await f.app.dispose() }
})

test('筛选与归属菜单均支持超 8 工作区搜索，切换筛选保留草稿与选区', async t => {
  const items = [...workspaces, ...Array.from({ length: 8 }, (_, i) => ({ workspaceId: `w${i}`, title: `Team ${i}`, sessionIds: [] }))]
  const f = await fixture(t, { useWorkspaces: select => select({ items, phase: 'ready' }) })
  try {
    await f.type('保留这段文字')
    f.field().setSelectionRange(1, 3)
    const snapshot = () => f.app.window.localStorage.getItem(DRAFTS)
    const before = snapshot()
    await f.click(clickOf(f.panel(), '切换边记部工作区'))
    const filterSearch = f.panel().querySelector<HTMLInputElement>('input[aria-label="搜索工作区"]')!
    await f.app.act(async () => {
      Object.getOwnPropertyDescriptor(f.app.window.HTMLInputElement.prototype, 'value')!.set!.call(filterSearch, 'team 7')
      filterSearch.dispatchEvent(new f.app.window.Event('input', { bubbles: true }))
    })
    const matches = f.panel().querySelectorAll('[role="menuitem"]')
    assert.equal(matches.length, 1)
    assert.equal(matches[0].getAttribute('data-menu-id'), 'w7')
    await f.click(matches[0] as HTMLElement)
    assert.equal(snapshot(), before)
    assert.equal(f.field().value, '保留这段文字')
    assert.deepEqual([f.field().selectionStart, f.field().selectionEnd], [1, 3])

    // Pure workspace dropdown stays visible while typing, lists only workspaces, and supports search.
    const wsBtn = f.panel().querySelector<HTMLButtonElement>('form .dsh-an-workspacePickerBtn')!
    assert.ok(wsBtn)
    await f.click(wsBtn)
    assert.ok(!f.panel().querySelector('[role="menuitem"][data-menu-id="session"]'))
    assert.ok(!f.panel().querySelector('[role="menuitem"][data-menu-id="none"]'))
    const destSearch = f.panel().querySelector<HTMLInputElement>('input[aria-label="搜索工作区"]')!
    await f.app.act(async () => {
      Object.getOwnPropertyDescriptor(f.app.window.HTMLInputElement.prototype, 'value')!.set!.call(destSearch, 'team 7')
      destSearch.dispatchEvent(new f.app.window.Event('input', { bubbles: true }))
    })
    const destMatches = f.panel().querySelectorAll('[role="menuitem"]')
    assert.equal(destMatches.length, 1)
    assert.equal(destMatches[0].getAttribute('data-menu-id'), 'w7')
    await f.click(destMatches[0] as HTMLElement)
    assert.equal(wsBtn.querySelector('.dsh-an-destText')?.textContent, 'Team 7')
    await f.add()
    assert.equal(f.items('w7')[0].text, '保留这段文字')
    assert.equal(f.items('w7')[0].linkedSessionId, undefined)
    assert.equal(f.items().length, 1)
  } finally { await f.app.dispose() }
})

test('左下角固定切换按钮连按循环三态，会话态先会话后工作区且无下拉框', async t => {
  const f = await fixture(t, {
    useWorkspaces: select => select({ items: [...workspaces, { workspaceId: 'other', title: 'Other', sessionIds: [] }], phase: 'ready' }),
  })
  const chooseIn = async (trigger: HTMLButtonElement, menuId: string) => {
    await f.click(trigger)
    const item = f.panel().querySelector<HTMLButtonElement>(`[role="menuitem"][data-menu-id="${menuId}"]`)
    assert.ok(item, `menu item ${menuId}`)
    await f.click(item)
  }
  try {
    assert.equal(f.items()[0].linkedSessionId, undefined, 'legacy session migration does not infer a link')
    const toggleBtn = () => f.panel().querySelector<HTMLButtonElement>('form .dsh-an-bindingToggle')!
    const wsBtn = () => f.panel().querySelector<HTMLButtonElement>('form .dsh-an-workspacePickerBtn')
    const sessionRow = () => f.panel().querySelector('form .dsh-an-composerSession')
    const unassignedText = () => f.panel().querySelector('form .dsh-an-composerUnassigned')?.textContent

    // Fresh draft defaults to workspace-only with composite masked link + folder glyph + pure workspace dropdown.
    assert.equal(toggleBtn().dataset.binding, 'workspace')
    assert.equal(wsBtn()?.querySelector('.dsh-an-destText')?.textContent, 'Demo')
    assert.equal(toggleBtn().getAttribute('aria-label'), '仅绑定工作区 · Demo')
    const wsGlyph = toggleBtn().querySelector('[data-binding-glyph="workspace"]')
    assert.ok(wsGlyph)
    assert.ok(wsGlyph.querySelector('mask'), 'composite workspace glyph uses SVG mask cutout')
    assert.ok(wsGlyph.querySelector('g[mask] path'), 'link chain paths sit behind the mask')
    assert.equal(wsGlyph.querySelectorAll('svg > path').length, 1, 'bottom-right folder badge overlays the link')
    assert.equal(f.field().placeholder, '关于Demo...')
    assert.ok(!f.panel().querySelector('.dsh-an-destination'))

    // Picking Other then cycling to session locks workspace back to Demo (the session's workspace).
    await chooseIn(wsBtn()!, 'other')
    assert.equal(wsBtn()?.querySelector('.dsh-an-destText')?.textContent, 'Other')

    // Row-end button shows CURRENT state (workspace), matching the composer.
    const oldRowLink = f.row('旧便笺')!.querySelector<HTMLButtonElement>('.dsh-an-sessionBinding')!
    assert.equal(oldRowLink.dataset.binding, 'workspace')
    assert.equal(oldRowLink.getAttribute('aria-label'), '仅绑定工作区 · Demo')
    assert.ok(oldRowLink.querySelector('[data-binding-glyph="workspace"] mask'))

    // One click enters session state: session before workspace, no dropdown, locked to Demo.
    await f.click(toggleBtn())
    assert.equal(toggleBtn().dataset.binding, 'session')
    assert.ok(!wsBtn(), 'session state renders no workspace dropdown')
    assert.equal(sessionRow()?.querySelector('.dsh-an-composerSessionName')?.textContent, 'Talk 1')
    assert.equal(sessionRow()?.querySelector('.dsh-an-composerWorkspaceName')?.textContent, 'Demo')
    assert.equal(toggleBtn().getAttribute('aria-label'), '已绑定会话 · Talk 1 · Demo')
    assert.ok(toggleBtn().querySelector('[data-binding-glyph="session"][data-chain="intact"]'))
    assert.ok(!sessionRow()?.querySelector('.dsh-an-composerSessionJump'), 'current session title is static')

    await f.type('绑定便笺')
    const openPanel = f.panel()
    await f.selectSession('session-2')
    assert.equal(f.panel(), openPanel, 'the open panel follows the session')
    assert.equal(toggleBtn().dataset.binding, 'session')
    assert.ok(!wsBtn())
    const jumpLink = sessionRow()?.querySelector<HTMLButtonElement>('.dsh-an-composerSessionJump')
    assert.ok(jumpLink, 'foreign session draft renders a clickable jump link')
    assert.equal(jumpLink.querySelector('.dsh-an-composerSessionName')?.textContent, 'Talk 1')
    assert.equal(sessionRow()?.querySelector('.dsh-an-composerWorkspaceName')?.textContent, 'Demo')
    await f.click(jumpLink)
    assert.equal(f.navigation, 'session-1')
    await f.selectSession('session-1')
    await f.add()
    assert.equal(f.items().find(note => note.text === '绑定便笺').linkedSessionId, 'session-1')
    assert.equal(toggleBtn().dataset.binding, 'workspace', 'next fresh draft resets to workspace-only')

    // Save workspace-only note explicitly across session switch.
    await f.type('仅工作区便笺')
    await f.selectSession('session-2')
    assert.equal(toggleBtn().dataset.binding, 'workspace')
    await f.add()
    assert.equal(f.items().find(note => note.text === '仅工作区便笺').linkedSessionId, undefined)

    // Cycle workspace -> session -> none; verify no dropdown and static unassigned label + persistence.
    await f.click(toggleBtn())
    assert.equal(toggleBtn().dataset.binding, 'session')
    await f.click(toggleBtn())
    assert.equal(toggleBtn().dataset.binding, 'none')
    assert.ok(!wsBtn(), 'unassigned state renders no workspace dropdown')
    assert.equal(unassignedText(), '未归属')
    assert.equal(toggleBtn().getAttribute('aria-label'), '未绑定 · 未归属')
    assert.ok(toggleBtn().querySelector('[data-binding-glyph="none"][data-chain="slashed"]'))
    assert.equal(f.field().placeholder, '随手记一条')
    await f.type('   ')
    assert.equal(toggleBtn().dataset.binding, 'none')
    assert.equal(f.field().placeholder, '')
    await f.type('全局无归属便笺')
    await f.selectSession('session-1')
    assert.equal(toggleBtn().dataset.binding, 'none')
    await f.add()
    assert.equal(f.items().some(note => note.text === '全局无归属便笺'), false)
    assert.deepEqual(
      f.items(UNASSIGNED).map(({ text, linkedSessionId }) => ({ text, linkedSessionId })),
      [{ text: '全局无归属便笺', linkedSessionId: undefined }],
    )
    assert.equal(toggleBtn().dataset.binding, 'workspace')

    // Full empty cycle workspace -> session -> none -> workspace prunes empty draft record cleanly.
    await f.click(toggleBtn())
    await f.click(toggleBtn())
    await f.click(toggleBtn())
    assert.equal(toggleBtn().dataset.binding, 'workspace')
    assert.deepEqual(JSON.parse(f.app.window.localStorage.getItem(DRAFTS)!), { version: 1 })

    // Recall preserves all three binding states across panel close/reopen.
    await pressRowButton(f.app.act, f.row('绑定便笺'), '退回')
    assert.equal(JSON.parse(f.app.window.localStorage.getItem(DRAFTS)).linkedSessionId, 'session-1')
    await f.click(f.app.button)
    await f.app.open()
    assert.equal(f.field().value, '绑定便笺')
    assert.equal(toggleBtn().dataset.binding, 'session')
    await f.selectSession('session-2')
    assert.equal(sessionRow()?.querySelector('.dsh-an-composerSessionName')?.textContent, 'Talk 1')
    assert.equal(sessionRow()?.querySelector('.dsh-an-composerWorkspaceName')?.textContent, 'Demo')
    await f.type('编辑后的便笺')
    await f.add()
    const recalled = f.items().find(note => note.text === '编辑后的便笺')
    assert.equal(recalled.linkedSessionId, 'session-1', 'recall does not rebind to the editing session')

    // Recall an unassigned note from Global view preserves none state.
    await f.click(f.panel().querySelector<HTMLButtonElement>('[data-scope-mode="global"]')!)
    await pressRowButton(f.app.act, f.row('全局无归属便笺'), '退回')
    assert.equal(toggleBtn().dataset.binding, 'none')
    assert.equal(unassignedText(), '未归属')
    await f.add()
    assert.equal(f.items(UNASSIGNED).some(note => note.text === '全局无归属便笺'), true)

    // Row menu binds a workspace-only note to current session IN-PLACE inside Workspace filter.
    const rowLink = (text: string) => f.row(text)!.querySelector<HTMLButtonElement>('.dsh-an-sessionBinding')!
    await f.click(f.panel().querySelector<HTMLButtonElement>('[data-scope-mode="workspace"]')!)
    assert.ok(f.row('旧便笺'))
    await chooseIn(rowLink('旧便笺'), 'session')
    assert.ok(f.row('旧便笺'), 'binding in-place does not leave Workspace filter')
    assert.equal(f.items().find(note => note.id === 'old').linkedSessionId, 'session-2')
    assert.equal(rowLink('旧便笺').dataset.binding, 'session')

    // Unlink to workspace-only, then move to unassigned and back from Global with keyboard focus restored.
    await f.click(f.panel().querySelector<HTMLButtonElement>('[data-scope-mode="global"]')!)
    assert.equal(rowLink('编辑后的便笺').dataset.binding, 'session')
    rowLink('编辑后的便笺').focus()
    await chooseIn(rowLink('编辑后的便笺'), `ws:${workspaceId}`)
    assert.equal(f.items().find(note => note.id === recalled.id).linkedSessionId, undefined)
    assert.equal(rowLink('编辑后的便笺').dataset.binding, 'workspace')
    assert.ok(f.app.document.activeElement === rowLink('编辑后的便笺'))

    await chooseIn(rowLink('编辑后的便笺'), 'none')
    await f.app.act(async () => { await new Promise(resolve => f.app.window.requestAnimationFrame(resolve)) })
    assert.equal(f.items().some(note => note.id === recalled.id), false)
    assert.equal(f.items(UNASSIGNED).find(note => note.text === '编辑后的便笺')?.linkedSessionId, undefined)
    assert.equal(rowLink('编辑后的便笺').dataset.binding, 'none')
    assert.ok(f.app.document.activeElement === rowLink('编辑后的便笺'))

    await chooseIn(rowLink('编辑后的便笺'), 'session')
    await f.app.act(async () => { await new Promise(resolve => f.app.window.requestAnimationFrame(resolve)) })
    assert.equal(f.items().find(note => note.text === '编辑后的便笺')?.linkedSessionId, 'session-2')
    assert.equal(f.items(UNASSIGNED).some(note => note.text === '编辑后的便笺'), false)
    assert.ok(f.app.document.activeElement === rowLink('编辑后的便笺'))

    // Moving to unassigned from Workspace filter removes the row from that filtered view.
    await f.click(f.panel().querySelector<HTMLButtonElement>('[data-scope-mode="workspace"]')!)
    await chooseIn(rowLink('旧便笺'), 'none')
    assert.equal(f.row('旧便笺'), undefined)
    assert.equal(f.items(UNASSIGNED).some(note => note.text === '旧便笺'), true)

    // Cross-tab draft replacement still blocks combining mismatched text and binding.
    await f.type('当前标签页的草稿')
    await f.app.act(async () => {
      const storage = f.app.window.localStorage
      const drafts = JSON.parse(storage.getItem(DRAFTS))
      drafts.add = '另一标签页的草稿'
      drafts.linkedSessionId = 'session-1'
      storage.setItem(DRAFTS, JSON.stringify(drafts))
      f.app.window.dispatchEvent(new f.app.window.StorageEvent('storage', { key: DRAFTS }))
    })
    await f.add()
    assert.equal(f.field().value, '当前标签页的草稿')
    assert.equal(f.items().some(note => note.text === '当前标签页的草稿'), false, 'text and session from different tabs are never combined')
  } finally {
    await f.app.dispose()
  }
})

test('独立会话按目录区分范围与禁用态，有工作区时保留双段胶囊', async t => {
  let catalog = []
  let blank = false
  const f = await fixture(t, {
    useWorkspaces: select => select({ items: catalog, phase: 'ready' }),
    useSessions: select => select({ byId: { 'session-1': { id: 'session-1', blank } } }),
    prepare(window) {
      window.localStorage.setItem(WORKSPACES, JSON.stringify({
        version: 1,
        workspaces: {
          [UNASSIGNED]: {
            workspaceId: UNASSIGNED,
            updatedAt: 1,
            items: [{ id: 's-note', text: '独立会话便笺', done: false, createdAt: 1, updatedAt: 1, linkedSessionId: 'session-1' }],
            seededSessionIds: [],
          },
        },
      }))
    },
  })
  const chooseIn = async (trigger: HTMLButtonElement, menuId: string) => {
    await f.click(trigger)
    const item = f.panel().querySelector<HTMLButtonElement>(`[role="menuitem"][data-menu-id="${menuId}"]`)
    assert.ok(item, `menu item ${menuId}`)
    await f.click(item)
  }
  try {
    const toggleBtn = () => f.panel().querySelector<HTMLButtonElement>('form .dsh-an-bindingToggle')!
    // Standalone session with 0 workspaces defaults to none and cycles none <-> session.
    assert.equal(toggleBtn().dataset.binding, 'none')
    await f.click(toggleBtn())
    assert.equal(toggleBtn().dataset.binding, 'session')
    await f.click(toggleBtn())
    assert.equal(toggleBtn().dataset.binding, 'none')

    // Blank standalone session with 0 workspaces disables toggle while existing session-linked row can clear to none.
    blank = true
    await f.selectSession('session-1')
    assert.equal(toggleBtn().dataset.binding, 'none')
    assert.equal(toggleBtn().disabled, true)

    const rowLink = () => f.row('独立会话便笺')!.querySelector<HTMLButtonElement>('.dsh-an-sessionBinding')!
    assert.equal(rowLink().dataset.binding, 'session')
    rowLink().focus()
    await chooseIn(rowLink(), 'none')
    await f.app.act(async () => { await new Promise(resolve => f.app.window.requestAnimationFrame(resolve)) })
    assert.equal(f.items(UNASSIGNED)[0].linkedSessionId, undefined)
    assert.equal(rowLink().dataset.binding, 'none')

    // Standalone session when workspaces exist defaults empty composer to first workspace and keeps 2nd pill tab after clicking Global.
    catalog = workspaces
    await f.selectSession('session-1')
    assert.equal(toggleBtn().dataset.binding, 'workspace')
    assert.equal(f.panel().querySelector('form .dsh-an-workspacePickerBtn .dsh-an-destText')?.textContent, 'Demo')
    await f.click(clickOf(f.panel(), '切换边记部工作区'))
    await f.click(f.panel().querySelector<HTMLButtonElement>(`[role="menuitem"][data-menu-id="${workspaceId}"]`)!)
    assert.equal(f.panel().querySelector('.dsh-an-scopeName')?.textContent, 'Demo')
    await f.click(f.panel().querySelector<HTMLButtonElement>('[data-scope-mode="global"]')!)
    assert.equal(f.panel().querySelector('[data-scope-mode="global"]')?.getAttribute('aria-pressed'), 'true')
    assert.equal(f.panel().querySelector('.dsh-an-scopeName')?.textContent, 'Demo', 'second segment stays mounted for quick toggling back')
  } finally { await f.app.dispose() }
})

test('浮窗绑定其他活跃会话时左侧变为跳转按钮，到达后再填入', async t => {
  const f = await fixture(t, {
    prepare(window) {
      window.localStorage.setItem(WORKSPACES, JSON.stringify({
        version: 1,
        workspaces: {
          [workspaceId]: {
            workspaceId,
            updatedAt: 1,
            items: [{ ...old, linkedSessionId: 'session-1' }],
            seededSessionIds: [],
          },
        },
      }))
    },
  })
  try {
    const openPanel = f.panel()
    await f.selectSession('session-2')
    assert.equal(f.panel(), openPanel, 'the open panel follows the session')
    assert.ok(!f.row('旧便笺')!.querySelector('.dsh-an-insert'), 'popover does not render disabled insert for foreign session')
    const jump = f.row('旧便笺')!.querySelector<HTMLButtonElement>('.dsh-an-leading .dsh-an-jump')!
    assert.ok(jump)
    assert.equal(jump.getAttribute('aria-label'), `${openLabel} — Talk 1`)
    assert.ok(!f.row('旧便笺')!.querySelector('.dsh-an-contextDivider'), 'a lone session link needs no separator')

    // In Global view on session-2, workspace tag is static "• Demo" separated from session jump by "/".
    await f.click(f.panel().querySelector<HTMLButtonElement>('[data-scope-mode="global"]')!)
    const context = f.row('旧便笺')!.querySelector('.dsh-an-rowContext')!
    const staticWs = context.querySelector('.dsh-an-workspaceStatic')!
    assert.equal(staticWs.getAttribute('aria-current'), 'location')
    assert.equal(staticWs.textContent, '• Demo')
    assert.equal(context.querySelector('.dsh-an-contextDivider')?.textContent, '/')
    assert.ok(clickOf(context, `${openLabel} — Talk 1`))

    const globalJump = f.row('旧便笺')!.querySelector<HTMLButtonElement>('.dsh-an-leading .dsh-an-jump')!
    globalJump.focus()
    await f.click(globalJump)
    assert.equal(f.navigation, 'session-1')
    assert.equal(f.chat('session-1').value, '')
    assert.equal(f.items()[0].done, false)
    await f.selectSession(f.navigation!)
    assert.ok(f.panel(), 'opening the linked session preserves the panel')
    assert.ok(f.app.document.activeElement === f.row('旧便笺'), 'keyboard jump moves focus to the revealed note')
    const insert = f.row('旧便笺')!.querySelector<HTMLButtonElement>('.dsh-an-insert')!
    assert.equal(insert.getAttribute('aria-label'), '填入')
    assert.notEqual(insert.getAttribute('aria-disabled'), 'true')
    await f.click(insert)
    assert.equal(f.chat('session-1').value, '旧便笺')
    assert.equal(f.chat('session-2').value, '')
    assert.equal(f.items()[0].done, true)
    assert.equal(f.items()[0].linkedSessionId, 'session-1')
  } finally {
    await f.app.dispose()
  }
})

test('会话不可用或绑定刚变更时不填入，行尾一步改为仅工作区后可填入', async t => {
  const f = await fixture(t)
  try {
    const store = JSON.parse(f.app.window.localStorage.getItem(WORKSPACES))
    store.workspaces[workspaceId].items[0].linkedSessionId = 'deleted-session'
    // Before a different tab's storage event reaches the view, the stale row
    // still offers Insert. The action must consult the authoritative local copy.
    f.app.window.localStorage.setItem(WORKSPACES, JSON.stringify(store))
    await f.click(f.row('旧便笺')!.querySelector<HTMLButtonElement>('.dsh-an-insert')!)
    assert.equal(f.chat('session-1').value, '')
    assert.equal(f.items()[0].done, false)
    await f.app.act(async () => {
      f.app.window.dispatchEvent(new f.app.window.StorageEvent('storage', { key: WORKSPACES }))
    })
    assert.ok(!f.row('旧便笺')!.querySelector('.dsh-an-sessionJump'))
    assert.match(f.row('旧便笺')!.textContent, /会话已失效/)
    assert.equal(f.navigation, undefined, 'an absent session is not reopened or silently replaced')
    assert.equal(f.items()[0].linkedSessionId, 'deleted-session')
    // Stepping from session -> workspace via row BindingMenu drops the stale session link cleanly.
    const rowLink = f.row('旧便笺')!.querySelector<HTMLButtonElement>('.dsh-an-sessionBinding')!
    await f.click(rowLink)
    await f.click(f.panel().querySelector<HTMLButtonElement>(`[role="menuitem"][data-menu-id="ws:${workspaceId}"]`)!)
    assert.equal(f.items()[0].linkedSessionId, undefined)
    await f.click(f.row('旧便笺')!.querySelector<HTMLButtonElement>('.dsh-an-insert')!)
    assert.equal(f.chat('session-1').value, '旧便笺', 'workspace-only notes fill the current session')
    assert.equal(f.items()[0].done, true)
  } finally {
    await f.app.dispose()
  }
})
