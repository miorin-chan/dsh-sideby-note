import assert from 'node:assert/strict'
import test from 'node:test'
import { bootBundle } from './testkit/bundle.mts'
import { pressRowButton } from './testkit/menu.mts'

const WORKSPACES = 'dsh.aside-note.workspaces'
const DRAFTS = 'dsh.aside-note.drafts'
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
      else window.localStorage.setItem('dsh.aside-note', JSON.stringify({ version: 1, sessions: { 'session-2': { items: [old] } } }))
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

test('临时切换清单与新便笺归属，退出后恢复会话且不覆盖筛选偏好', async t => {
  let items = [...workspaces, { workspaceId: 'other', title: 'Other', sessionIds: [] }]
  const f = await fixture(t, { useWorkspaces: select => select({ items, phase: 'ready' }) })
  const store = f.app.window.localStorage
  const scopeKey = 'dsh.aside-note.scope-mode'
  const preference = store.getItem(scopeKey)
  const switchToOther = async () => {
    await f.click(clickOf(f.panel(), '切换边记部工作区'))
    const button = [...f.panel().querySelectorAll('[role="menuitem"]')].find(node => node.textContent === 'Other')!
    await f.click(button)
  }
  try {
    await switchToOther()
    assert.equal(f.navigation, undefined)
    assert.equal(f.row('旧便笺'), undefined)
    assert.equal(f.field().placeholder, '关于Other...')
    await f.type('另一工作区')
    await f.add()
    assert.equal(f.items('other')[0].text, '另一工作区')
    assert.equal(f.items('other')[0].linkedSessionId, undefined)
    assert.equal(f.panel().querySelector('.dsh-an-scopeWorkspace .dsh-an-scopeCount').textContent, '1')
    await f.type('跨面板草稿')
    await f.click(f.panel().querySelector('[data-scope-mode="global"]')!)
    assert.ok(f.row('旧便笺'))
    assert.equal(f.panel().querySelector('.dsh-an-draftPicker button').textContent, '记到 Other')
    await f.click(clickOf(f.panel(), '关闭边记部'))
    await f.app.open()
    assert.equal(f.panel().querySelector('.dsh-an-scopeName').textContent, 'Demo')
    await f.type('跨面板草稿续写')
    await f.add()
    assert.equal(f.items('other')[0].text, '跨面板草稿续写')
    assert.equal(f.items('other')[0].linkedSessionId, undefined)
    await f.type('回到当前会话')
    await f.add()
    assert.equal(f.items()[0].linkedSessionId, 'session-1')
    await switchToOther()
    await f.selectSession('session-2')
    assert.equal(f.field().placeholder, '关于Demo...')
    await switchToOther()
    items = workspaces
    await f.selectSession('session-2')
    assert.equal(f.field().placeholder, '关于Demo...')
    assert.equal(f.panel().querySelector('.dsh-an-pickerBtn'), null)
    assert.equal(store.getItem(scopeKey), preference)
  } finally { await f.app.dispose() }
})

test('切换时保留已有草稿和选区，单独改记才解除原会话关联，工作区多时可搜索', async t => {
  const items = [...workspaces, ...Array.from({ length: 8 }, (_, i) => ({ workspaceId: `w${i}`, title: `Team ${i}`, sessionIds: [] }))]
  const f = await fixture(t, { useWorkspaces: select => select({ items, phase: 'ready' }) })
  try {
    await f.type('保留这段文字')
    f.field().setSelectionRange(1, 3)
    const snapshot = () => f.app.window.localStorage.getItem(DRAFTS)
    const before = snapshot()
    await f.click(clickOf(f.panel(), '切换边记部工作区'))
    const input = f.panel().querySelector<HTMLInputElement>('input[aria-label="搜索工作区"]')!
    await f.app.act(async () => {
      Object.getOwnPropertyDescriptor(f.app.window.HTMLInputElement.prototype, 'value')!.set!.call(input, 'team 7')
      input.dispatchEvent(new f.app.window.Event('input', { bubbles: true }))
    })
    const matches = f.panel().querySelectorAll('[role="menuitem"]')
    assert.equal(matches.length, 1)
    await f.click(matches[0])
    assert.equal(snapshot(), before)
    assert.equal(f.field().value, '保留这段文字')
    assert.deepEqual([f.field().selectionStart, f.field().selectionEnd], [1, 3])
    await f.click(f.panel().querySelector('.dsh-an-draftPicker button')!)
    await f.click([...f.panel().querySelectorAll('[role="menuitem"]')].find(node => node.textContent === 'Team 7')!)
    assert.equal(f.panel().querySelector('.dsh-an-draftPicker'), null)
    await f.add()
    assert.equal(f.items('w7')[0].text, '保留这段文字')
    assert.equal(f.items('w7')[0].linkedSessionId, undefined)
    assert.equal(f.items().length, 1)
  } finally { await f.app.dispose() }
})

test('录入区与条目的链接按钮按「会话 → 仅工作区 → 未绑定」循环且随退回保留', async t => {
  const f = await fixture(t)
  try {
    assert.equal(f.items()[0].linkedSessionId, undefined, 'legacy session migration does not infer a link')
    const composerLink = () => f.panel().querySelector<HTMLButtonElement>('form .dsh-an-sessionBinding')!

    // Fresh draft starts linked to the active conversation.
    assert.equal(composerLink().dataset.binding, 'session')
    assert.equal(composerLink().getAttribute('aria-label'), '已绑定会话 · Talk 1')
    assert.equal(composerLink().getAttribute('aria-description'), toWorkspaceOnlyLabel)
    assert.ok(composerLink().querySelector('[data-binding-glyph="session"][data-chain="intact"]'))
    assert.equal(f.field().placeholder, '关于Demo...')
    assert.equal(f.panel().querySelector('.dsh-an-destination'), null)

    // Existing workspace-only row shows the next step: unlink to nothing.
    const oldRowLink = f.row('旧便笺')!.querySelector<HTMLButtonElement>('.dsh-an-sessionBinding')!
    assert.equal(oldRowLink.dataset.binding, undefined, 'row link buttons stay unhighlighted')
    assert.equal(oldRowLink.dataset.bindingAction, 'none')
    assert.equal(oldRowLink.getAttribute('aria-label'), toNoneLabel)
    assert.ok(oldRowLink.querySelector('[data-binding-glyph="none"][data-chain="slashed"]'))

    // Save default (link conversation).
    await f.type('绑定便笺')
    await f.add()
    assert.equal(f.items().find(note => note.text === '绑定便笺').linkedSessionId, 'session-1')
    assert.equal(composerLink().dataset.binding, 'session', 'each new draft resets to session link')

    // Click 1: session -> only workspace.
    await f.click(composerLink())
    assert.equal(composerLink().dataset.binding, 'workspace')
    assert.equal(composerLink().getAttribute('aria-label'), '仅绑定工作区 · Demo')
    assert.equal(composerLink().getAttribute('aria-description'), toNoneLabel)
    assert.ok(composerLink().querySelector('[data-binding-glyph="workspace"]'))
    assert.equal(f.field().placeholder, '关于Demo...')
    assert.equal(f.panel().querySelector('.dsh-an-destination'), null)
    await f.type('仅工作区便笺')
    const openPanel = f.panel()
    await f.selectSession('session-2')
    assert.equal(f.panel(), openPanel, 'the open panel follows the session')
    assert.equal(composerLink().dataset.binding, 'workspace', 'only-workspace choice survives switching sessions')
    await f.add()
    assert.equal(f.items().find(note => note.text === '仅工作区便笺').linkedSessionId, undefined)
    assert.equal(composerLink().dataset.binding, 'session', 'saving resets the override for the next note')

    // Click 1 -> workspace, Click 2 -> nothing (unassigned).
    await f.click(composerLink())
    assert.equal(composerLink().dataset.binding, 'workspace')
    await f.click(composerLink())
    assert.equal(composerLink().dataset.binding, 'none')
    assert.equal(composerLink().getAttribute('aria-label'), '未绑定')
    assert.equal(composerLink().getAttribute('aria-description'), toSessionLabel)
    assert.ok(composerLink().querySelector('[data-binding-glyph="none"][data-chain="slashed"]'))
    assert.equal(f.field().placeholder, '随手记一条')
    assert.equal(f.panel().querySelector('.dsh-an-destination'), null)
    const unassignedDesc = f.app.document.getElementById(f.field().getAttribute('aria-describedby')!)
    assert.equal(unassignedDesc?.hidden, true)
    assert.equal(unassignedDesc?.textContent, '记到 未归属')
    // Leading whitespace must not drop the pre-selected nothing state.
    await f.type('   ')
    assert.equal(composerLink().dataset.binding, 'none')
    assert.equal(f.field().placeholder, '')
    await f.type('全局无归属便笺')
    assert.equal(f.field().placeholder, '')
    assert.equal(f.panel().querySelector('.dsh-an-destination'), null)
    await f.selectSession('session-1')
    assert.equal(composerLink().dataset.binding, 'none', 'nothing choice survives switching sessions')
    await f.add()
    assert.equal(f.items().some(note => note.text === '全局无归属便笺'), false)
    assert.deepEqual(
      f.items(UNASSIGNED).map(({ text, linkedSessionId }) => ({ text, linkedSessionId })),
      [{ text: '全局无归属便笺', linkedSessionId: undefined }],
    )
    assert.equal(composerLink().dataset.binding, 'session')

    // Click 3 cycles cleanly back to session and prunes an empty draft record.
    await f.click(composerLink())
    await f.click(composerLink())
    await f.click(composerLink())
    assert.equal(composerLink().dataset.binding, 'session')
    assert.deepEqual(JSON.parse(f.app.window.localStorage.getItem(DRAFTS)!), { version: 1 })

    // Recall preserves all three binding states across panel close/reopen.
    await pressRowButton(f.app.act, f.row('绑定便笺'), '退回')
    assert.equal(JSON.parse(f.app.window.localStorage.getItem(DRAFTS)).linkedSessionId, 'session-1')
    await f.click(f.app.button)
    await f.app.open()
    assert.equal(f.field().value, '绑定便笺')
    assert.equal(composerLink().dataset.binding, 'session')
    await f.selectSession('session-2')
    await f.type('编辑后的便笺')
    await f.add()
    const recalled = f.items().find(note => note.text === '编辑后的便笺')
    assert.equal(recalled.linkedSessionId, 'session-1', 'recall does not rebind to the editing session')

    // Recall an unassigned (nothing) note from Global view preserves nothing state.
    await f.click(f.panel().querySelector('[data-scope-mode="global"]')!)
    await pressRowButton(f.app.act, f.row('全局无归属便笺'), '退回')
    assert.equal(composerLink().dataset.binding, 'none')
    assert.equal(f.panel().querySelector('.dsh-an-destination'), null)
    assert.equal(f.field().placeholder, '')
    const recalledUnassignedDesc = f.app.document.getElementById(f.field().getAttribute('aria-describedby')!)
    assert.equal(recalledUnassignedDesc?.hidden, true)
    assert.equal(recalledUnassignedDesc?.textContent, '记到 未归属')
    await f.add()
    assert.equal(f.items(UNASSIGNED).some(note => note.text === '全局无归属便笺'), true)

    // Row link cycles session -> workspace -> none -> session in Global view, keeping keyboard focus.
    const rowLink = (text: string) => f.row(text)!.querySelector<HTMLButtonElement>('.dsh-an-sessionBinding')!
    assert.equal(rowLink('编辑后的便笺').dataset.bindingAction, 'workspace')
    assert.equal(rowLink('编辑后的便笺').getAttribute('aria-label'), toWorkspaceOnlyLabel)
    rowLink('编辑后的便笺').focus()
    await f.click(rowLink('编辑后的便笺'))
    assert.equal(f.items().find(note => note.id === recalled.id).linkedSessionId, undefined)
    assert.equal(rowLink('编辑后的便笺').dataset.bindingAction, 'none')
    assert.ok(f.app.document.activeElement === rowLink('编辑后的便笺'), 'same-workspace step keeps focus on row link')

    // Workspace -> none moves note to UNASSIGNED and restores keyboard focus on the moved row.
    await f.click(rowLink('编辑后的便笺'))
    await f.app.act(async () => { await new Promise(resolve => f.app.window.requestAnimationFrame(resolve)) })
    assert.equal(f.items().some(note => note.id === recalled.id), false)
    assert.equal(f.items(UNASSIGNED).find(note => note.text === '编辑后的便笺')?.linkedSessionId, undefined)
    assert.equal(rowLink('编辑后的便笺').dataset.bindingAction, 'session')
    assert.equal(rowLink('编辑后的便笺').getAttribute('aria-label'), toSessionLabel)
    assert.ok(f.app.document.activeElement === rowLink('编辑后的便笺'), 'moving to unassigned restores focus on row link')

    // None -> session moves note back to current workspace and links to active session-2.
    await f.click(rowLink('编辑后的便笺'))
    await f.app.act(async () => { await new Promise(resolve => f.app.window.requestAnimationFrame(resolve)) })
    assert.equal(f.items().find(note => note.text === '编辑后的便笺')?.linkedSessionId, 'session-2')
    assert.equal(f.items(UNASSIGNED).some(note => note.text === '编辑后的便笺'), false)
    assert.ok(f.app.document.activeElement === rowLink('编辑后的便笺'), 'moving back to workspace restores focus on row link')

    // In Workspace filter, unlinking a workspace-only row moves it to UNASSIGNED (leaving the workspace list).
    await f.click(f.panel().querySelector('[data-scope-mode="workspace"]')!)
    assert.ok(f.row('旧便笺'))
    await f.click(rowLink('旧便笺'))
    assert.equal(f.row('旧便笺'), undefined, 'unlinked note leaves the workspace filter')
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

test('独立会话与空白独立会话跳过工作区层级并正确处理焦点与禁用态', async t => {
  const noWorkspaces = select => select({ items: [], phase: 'ready' })
  let blank = false
  const listeners = new Set<() => void>()
  const useSessions = select => {
    // Minimal synchronous selector for this test harness.
    void listeners
    return select({ byId: { 'session-1': { id: 'session-1', blank } } })
  }
  const f = await fixture(t, {
    useWorkspaces: noWorkspaces,
    useSessions,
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
  try {
    const composerLink = () => f.panel().querySelector<HTMLButtonElement>('form .dsh-an-sessionBinding')!
    // Normal standalone session cycles directly between session <-> none (no workspace level).
    assert.equal(composerLink().dataset.binding, 'session')
    assert.equal(composerLink().getAttribute('aria-description'), toNoneLabel)
    await f.click(composerLink())
    assert.equal(composerLink().dataset.binding, 'none')
    assert.equal(composerLink().getAttribute('aria-description'), toSessionLabel)
    await f.click(composerLink())
    assert.equal(composerLink().dataset.binding, 'session')

    // Switch to blank standalone session: fresh draft is none (disabled), existing session link can step down to none.
    blank = true
    await f.selectSession('session-1')
    assert.equal(composerLink().dataset.binding, 'none')
    assert.equal(composerLink().disabled, true)

    const rowLink = () => f.row('独立会话便笺')!.querySelector<HTMLButtonElement>('.dsh-an-sessionBinding')!
    assert.equal(rowLink().disabled, false)
    assert.equal(rowLink().dataset.bindingAction, 'none')
    rowLink().focus()
    await f.click(rowLink())
    await f.app.act(async () => { await new Promise(resolve => f.app.window.requestAnimationFrame(resolve)) })
    assert.equal(f.items(UNASSIGNED)[0].linkedSessionId, undefined)
    assert.equal(rowLink().disabled, true, 'a blank standalone session cannot bind the note again')
    assert.equal(rowLink().getAttribute('aria-label'), toSessionLabel)
    assert.ok(
      f.app.document.activeElement === f.row('独立会话便笺')!.querySelector('button[aria-label="退回"]'),
      'disabling the row link button moves focus to rewind',
    )
  } finally {
    await f.app.dispose()
  }
})

test('绑定便笺只在目标会话填入且返回本身不写草稿', async t => {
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
    const insert = () => f.row('旧便笺')!.querySelector<HTMLButtonElement>('.dsh-an-insert')!
    assert.equal(insert().getAttribute('aria-disabled'), 'true')
    await f.click(insert())
    assert.equal(f.chat('session-2').value, '')
    assert.equal(f.items()[0].done, false)
    assert.equal(f.row('旧便笺')!.querySelector('.dsh-an-contextDivider'), null, 'a lone session link needs no separator')
    await f.click(f.panel().querySelector('[data-scope-mode="global"]')!)
    const returnButton = clickOf(f.row('旧便笺'), `${openLabel} — Talk 1`)
    const context = returnButton.closest('.dsh-an-rowContext')!
    assert.ok(context.querySelector('.dsh-an-workspaceJump'), 'the workspace remains a separate action')
    assert.equal(context.querySelector('.dsh-an-contextDivider')?.textContent, '/')
    returnButton.focus()
    await f.click(returnButton)
    assert.equal(f.navigation, 'session-1')
    assert.equal(f.chat('session-1').value, '')
    assert.equal(f.items()[0].done, false)
    await f.selectSession(f.navigation!)
    assert.ok(f.panel(), 'opening the linked session preserves the panel')
    assert.equal(f.app.document.activeElement, f.row('旧便笺'), 'keyboard return moves focus to the revealed note')
    assert.notEqual(insert().getAttribute('aria-disabled'), 'true')
    await f.click(insert())
    assert.equal(f.chat('session-1').value, '旧便笺')
    assert.equal(f.chat('session-2').value, '')
    assert.equal(f.items()[0].done, true)
    assert.equal(f.items()[0].linkedSessionId, 'session-1')
  } finally {
    await f.app.dispose()
  }
})

test('会话不可用或绑定刚变更时不填入', async t => {
  const f = await fixture(t)
  try {
    const store = JSON.parse(f.app.window.localStorage.getItem(WORKSPACES))
    store.workspaces[workspaceId].items[0].linkedSessionId = 'deleted-session'
    // Before a different tab's storage event reaches the view, the stale row
    // still offers Insert. The action must consult the authoritative local copy.
    f.app.window.localStorage.setItem(WORKSPACES, JSON.stringify(store))
    await f.click(f.row('旧便笺')!.querySelector('.dsh-an-insert')!)
    assert.equal(f.chat('session-1').value, '')
    assert.equal(f.items()[0].done, false)
    await f.app.act(async () => {
      f.app.window.dispatchEvent(new f.app.window.StorageEvent('storage', { key: WORKSPACES }))
    })
    await f.click(clickOf(f.row('旧便笺'), openLabel))
    assert.equal(f.navigation, undefined, 'an absent session is not reopened or silently replaced')
    assert.equal(f.items()[0].linkedSessionId, 'deleted-session')
    // Stepping from session -> workspace drops the stale session link while staying in the workspace.
    await pressRowButton(f.app.act, f.row('旧便笺'), toWorkspaceOnlyLabel)
    assert.equal(f.items()[0].linkedSessionId, undefined)
    await f.click(f.row('旧便笺')!.querySelector('.dsh-an-insert')!)
    assert.equal(f.chat('session-1').value, '旧便笺', 'workspace-only notes fill the current session')
    assert.equal(f.items()[0].done, true)
  } finally {
    await f.app.dispose()
  }
})
