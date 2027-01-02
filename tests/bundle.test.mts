/**
 * Boots the built bundle the way the shell does.
 *
 * The contract test only reads text; this one actually runs `client/client.js`
 * inside a jsdom realm, hands its factory a module table, calls `apply(ctx)`
 * and checks the two registrations, the injected stylesheet and the host-DOM
 * header entry. It is the P1 stand-in for the real-GUI smoke test.
 */
import { menuPrimitives, pressRowButton, rowButton } from './testkit/menu.mts'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  assertEightLocaleParity,
  createTestContext,
  installDomEnvironment,
  loadClientBundle,
} from '@miorin/dsh-plugin-test-kit'
import * as ReactJSXRuntime from 'react/jsx-runtime'
import { captureWithFrame } from './testkit/slots.mts'
import { bootBundle, mirrorWindowGlobals } from './testkit/bundle.mts'

const BUNDLE_URL = new URL('../client/client.js', import.meta.url)

const WORKSPACE_KEY = 'dsh.sideby-note.workspaces'
const UNASSIGNED = 'sideby-note:unassigned'
const orderPicker = (panel, section = 'open') => panel.querySelector(
  `${section === 'open' ? '.dsh-an-sectionHead' : '.dsh-an-doneHead'} .dsh-an-sectionSort`,
)
const chooseOrder = (act, panel, section, value) => act(async () => {
  const select = orderPicker(panel, section)
  select.value = value
  select.dispatchEvent(new select.ownerDocument.defaultView.Event('change', { bubbles: true }))
})
const browserWorkspaceItems = (window, workspaceId = UNASSIGNED) =>
  JSON.parse(window.localStorage.getItem(WORKSPACE_KEY))?.workspaces[workspaceId]?.items ?? []

async function loadBundleForTest(t, options = {}) {
  const env = installDomEnvironment({
    html: options.html,
    url: 'https://example.test/',
    fromUrl: import.meta.url,
  })
  const { window, document } = env
  const restoreGlobals = mirrorWindowGlobals(window)
  t.after(() => { restoreGlobals(); env.restore() })
  if (options.defaultRect !== false) {
    window.HTMLElement.prototype.getBoundingClientRect = () => ({
      width: 320, height: 24, top: 0, left: 0, right: 320, bottom: 24, x: 0, y: 0,
      toJSON: () => ({}),
    })
  }
  // installDomEnvironment stubs matchMedia with matches: false, which looks like a touch device.
  window.matchMedia = query => ({
    matches: query === '(hover: hover) and (pointer: fine)',
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  })
  if (options.prepare) await options.prepare(window)
  window.fetch = options.fetch ?? (async () => ({ ok: false, status: 404, json: async () => ({}) }))
  window.localStorage.setItem('dsh.sideby-note.hide-header-entry', 'false')

  // Loaded after the DOM globals exist: react-dom decides `canUseDOM` at import.
  const React = await import('react')
  const ReactDOM = await import('react-dom')
  const ReactDOMClient = await import('react-dom/client')
  const { act } = React
  const loaded = loadClientBundle(BUNDLE_URL, {
    expectedId: '@miorin/dsh-sideby-note',
    react: React,
    jsxRuntime: ReactJSXRuntime,
    modules: {
      'react-dom': ReactDOM,
      'react-dom/client': ReactDOMClient,
    },
    primitives: options.primitives ?? menuPrimitives(React),
  })
  const ctx = createTestContext({
    activeLocale: 'zh',
    services: options.services,
  })
  const registered = []
  const injected = []
  const rawSlots = Object.getPrototypeOf(ctx.slots)
  const rawInject = rawSlots.inject.bind(rawSlots)
  const rawRegister = rawSlots.register.bind(rawSlots)
  rawSlots.inject = (name, factory) => {
    injected.push(name)
    return rawInject(name, factory)
  }
  rawSlots.register = (meta, component) => {
    registered.push({ meta, component })
    return rawRegister(meta, component)
  }
  const roots = loaded.createRootManager({ reactDomClient: ReactDOMClient })
  const dispose = async () => {
    await roots.unmountAllAsync()
    await ctx.dispose()
    restoreGlobals()
    env.restore()
  }
  return { env, window, document, React, ReactDOMClient, act, loaded, ctx, registered, injected, roots, dispose }
}

test('the built bundle boots, applies, and seats its slots', async t => {
  const calls = []
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
  const { window, document, React, ReactDOMClient, act, loaded, ctx, registered, injected, dispose } = await loadBundleForTest(t, {
    defaultRect: false,
    html: '<!doctype html><html><body><div class="_headerUtilities"></div>' +
      '<div data-conversation-session="session-1"><textarea data-composer-input></textarea></div></body></html>',
    prepare: win => {
      // Seed a legacy session note and a stale send preference. The note moves to
      // the unassigned list when the session is captured. Enter still submits.
      win.localStorage.setItem('dsh.sideby-note', JSON.stringify({
        version: 1,
        sessions: { 'session-1': { items: [{ id: 'seed', text: '旧便笺', done: false, createdAt: 1, updatedAt: 1 }] } },
      }))
      win.localStorage.setItem('dsh.sideby-note.send-shortcut', 'ctrl-enter')
    },
    fetch: async (input, init = {}) => {
      const url = String(input)
      const method = init.method || 'GET'
      calls.push({ url, method })
      return json(404, {})
    },
  })
  const exported = loaded.plugin
  // Bindings the subtests hand to each other: they run in order, as one session.
  let button, popover, reactRoot, valueSetter
  assert.deepEqual([...exported.inject], ['slots'])
  assert.equal(typeof exported.apply, 'function')

  await act(async () => { exported.apply(ctx) })

  await t.test('构建产物注册三个座位与八种语言', async () => {
    const panelSlots = ['conversation.composer.dock', 'conversation.hero.options', 'shell.overlay']
    assert.deepEqual(injected.filter(name => panelSlots.includes(name)).sort(), panelSlots)
    assert.ok(injected.includes('conversation.session.header.utilities'))
    assert.deepEqual(registered.map(entry => entry.meta.name).sort(), injected.sort())
    assert.equal(ctx.locale.namespaceCount, 1, 'the bundle registers one locale namespace')
    assertEightLocaleParity(ctx.locale.getNamespace('dsh-sideby-note'))
  })

  await t.test('宿主不可用时启动保留既有便笺且不切换', async () => {
    const seeded = JSON.parse(window.localStorage.getItem('dsh.sideby-note'))
    assert.equal(seeded.sessions['session-1'].items[0].text, '旧便笺')
    assert.equal(window.localStorage.getItem('dsh.sideby-note.send-shortcut'), 'ctrl-enter')
    assert.equal(window.localStorage.getItem('dsh.sideby-note.storage-mode'), null, 'no mode marker is written')
    assert.equal(window.localStorage.getItem('dsh.sideby-note.migrated'), null, 'no legacy marker is written')
  })

  await t.test('only one stylesheet is injected', async () => {
    const styles = document.querySelectorAll('style[data-dsh-plugin="dsh-sideby-note"]')
    assert.equal(styles.length, 1, 'exactly one document-level stylesheet is injected')
    assert.match(styles[0].textContent, /\.dsh-an-popover\{/)
  })

  await t.test('header 入口挂进宿主工具行并显示未完成数', async () => {
    // Render the session capture the shell would mount, then let its effect seat
    // the header entry into the host-owned utilities row.
    const capture = captureWithFrame(React, registered)
    const container = document.createElement('div')
    document.body.appendChild(container)
    reactRoot = ReactDOMClient.createRoot(container)
    await act(async () => {
      reactRoot.render(React.createElement(capture, { sessionId: 'session-1' }))
    })

    assert.equal(container.childElementCount, 0, 'the composer slot captures context without rendering a chip')
    button = document.querySelector('._headerUtilities > .dsh-an-headerBtn')
    assert.ok(button, 'the header entry must be injected into the host utilities row')
    assert.equal(button.dataset.sessionId, 'session-1')
    assert.match(button.getAttribute('aria-label'), /边记部/)
    // The seeded note is open, so the entry already shows a count.
    assert.equal(button.querySelector('.dsh-an-headerCount').textContent, '1')
  })

  await t.test('点击入口打开面板并渲染标题', async () => {
    // Open the panel from that entry and write a note through the real form.
    await act(async () => { button.click() })
    popover = document.querySelector('.dsh-an-popover')
    assert.ok(popover, 'clicking the header entry must open the panel')
    assert.equal(popover.querySelector('.dsh-an-popTitle').textContent, '边记部', 'the panel title is the product name')
  })

  await t.test('经表单新增便笺写入存储并刷新角标', async () => {
    const addField = popover.querySelector('.dsh-an-input')
    assert.ok(addField, 'the panel must render the add field')
    assert.equal(addField.getAttribute('placeholder'), '随手记一条')
    assert.ok(addField.form.querySelector('.dsh-an-destination') == null, 'the composer never renders a visible second hint line above the textarea')
    const standaloneDestination = document.getElementById(addField.getAttribute('aria-describedby'))
    assert.equal(standaloneDestination?.hidden, true)
    assert.equal(standaloneDestination?.textContent, '记到 未归属',
      'the standalone composer keeps the destination in a hidden accessible description')
    const addButton = popover.querySelector('.dsh-an-addBtn')
    assert.equal(addButton.disabled, true)
    assert.equal(addButton.getAttribute('aria-label'), '添加')
    assert.equal(addButton.textContent, '', 'the submit button shows only the icon')
    assert.ok(addButton.querySelector('svg[aria-hidden="true"] path'), 'the submit button renders a decorative icon')
    const formCopy = addField.form.cloneNode(true)
    formCopy.querySelector('.dsh-an-composerTools').remove()
    formCopy.querySelectorAll('[hidden]').forEach(node => node.remove())
    assert.equal(formCopy.textContent.trim(), '', 'the composer has no visible hint text outside the textarea placeholder')
    // Set the value through the prototype setter so React's value tracker sees a
    // change, then dispatch the input event React listens for. fireEvent would
    // resolve the prototype in the Node realm, not this jsdom one.
    valueSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    await act(async () => {
      valueSetter.call(addField, '新的一条')
      addField.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    assert.equal(addField.placeholder, '', 'the placeholder hides once the composer has text')
    assert.equal(addButton.disabled, false, 'the add button enables once the draft has text')
    await act(async () => { addButton.click() })
    assert.equal(addField.placeholder, '随手记一条', 'clearing the draft restores the placeholder')
    const written = browserWorkspaceItems(window)
    assert.equal(written[0].text, '新的一条')
    assert.equal(written.length, 2)
    assert.deepEqual(JSON.parse(window.localStorage.getItem('dsh.sideby-note')).sessions, {})
    // The entry refreshes on a rAF after the store write; give jsdom one frame.
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 40)) })
    assert.equal(document.querySelector('.dsh-an-headerCount').textContent, '2')
  })

  await t.test('正常面板底部不渲染存储按钮与说明', async () => {
    assert.ok((popover.querySelector('.dsh-an-popFoot, details.dsh-an-footerDetails, summary.dsh-an-storageToggle, .dsh-an-storageBlock')) == null)
    assert.ok((popover.querySelector('.dsh-an-settingsBtn, .dsh-an-settings, .dsh-an-settingsViewport')) == null)
    assert.equal(popover.hasAttribute('data-settings'), false)
    assert.ok((popover.querySelector('.dsh-an-updateDetails, .dsh-an-updateCheck')) == null)
    assert.ok((popover.querySelector('#dsh-an-forward-prefix, input[type="radio"]')) == null)
  })

  await t.test('使用面板不会上报统计', async () => {
    assert.ok((popover.querySelector('#dsh-an-analytics-hint, input[role="switch"]')) == null)
    assert.equal(window.localStorage.getItem('dsh.sideby-note.analytics'), null)
    const allowed = new Set(['/dsh-sideby-note/store'])
    assert.deepEqual(calls.filter(call => call.method !== 'GET' || !allowed.has(call.url)), [],
      'opening the panel only reads the storage snapshot endpoint')
  })

  let addField = popover.querySelector('.dsh-an-input')
  const openRows = () => [...popover.querySelectorAll('.dsh-an-listSection:first-child .dsh-an-row')]
  const openTexts = () => openRows().map(node => node.querySelector('.dsh-an-text').textContent)
  const storedTexts = () => browserWorkspaceItems(window).map(item => item.text)

  await t.test('键盘调整待续排序并保留焦点', async () => {
    assert.ok(popover.querySelector('.dsh-an-check') == null, 'notes are no longer completed by hand')
    assert.deepEqual(openTexts(), ['新的一条', '旧便笺'])
    const firstInsert = openRows()[0].querySelector('.dsh-an-leading .dsh-an-insert')
    assert.ok(firstInsert, 'Insert leads the note content')
    assert.equal(openRows()[0].querySelector('.dsh-an-workspaceName').textContent, '未归属')
    assert.ok(openRows()[0].querySelector('.dsh-an-workspaceJump') == null)
    assert.equal(firstInsert.getAttribute('aria-label'), '填入')
    assert.equal(firstInsert.getAttribute('aria-keyshortcuts'), null, 'automatic sorting does not offer manual moves')
    await chooseOrder(act, popover, 'open', 'manual')
    assert.equal(firstInsert.getAttribute('aria-keyshortcuts'), 'ArrowUp ArrowDown')
    firstInsert.focus()
    const press = async (node, key) => {
      await act(async () => {
        node.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      })
    }
    await press(firstInsert, 'ArrowDown')
    assert.deepEqual(openTexts(), ['旧便笺', '新的一条'], 'ArrowDown moves the note down')
    assert.deepEqual(storedTexts(), ['旧便笺', '新的一条'], 'the new order is stored')
    assert.ok(document.activeElement === firstInsert, 'the moved note keeps focus on Insert')
    await press(firstInsert, 'ArrowDown')
    assert.deepEqual(storedTexts(), ['旧便笺', '新的一条'], 'the last note cannot move further down')
    await press(firstInsert, 'ArrowUp')
    assert.deepEqual(storedTexts(), ['新的一条', '旧便笺'], 'ArrowUp moves it back')
  })

  await t.test('归档便笺与清除归档需二次确认', async () => {
    // 填入 needs a composer on screen; without one nothing changes.
    const composer = document.querySelector('[data-composer-input]')
    const insertButton = text => openRows()
      .find(node => node.querySelector('.dsh-an-text').textContent === text)
      .querySelector('.dsh-an-iconBtn[aria-label="填入"]')
    await act(async () => { insertButton('新的一条').click() })
    assert.equal(composer.value, '', 'a hidden composer receives nothing')
    assert.ok(storedTexts().length === 2 && browserWorkspaceItems(window).every(item => item.done === false), 'a failed insert keeps the note open')

    // With the composer visible the note lands there and is archived in one step.
    composer.getBoundingClientRect = () => ({
      width: 320, height: 24, top: 0, left: 0, right: 320, bottom: 24, x: 0, y: 0, toJSON: () => ({}),
    })
    await act(async () => { insertButton('新的一条').click() })
    assert.equal(composer.value, '新的一条', 'the note goes into the chat composer as plain text')
    const inserted = browserWorkspaceItems(window).find(item => item.text === '新的一条')
    assert.equal(inserted.done, true, 'putting the note into the chat archives it')
    assert.ok(Number.isFinite(inserted.completedAt), 'the archive time is stamped')
    assert.equal(window.localStorage.getItem('dsh.sideby-note.forwarded'), null, 'no forward marks are written')
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 40)) })
    assert.equal(document.querySelector('.dsh-an-headerCount').textContent, '1')
    assert.deepEqual(openTexts(), ['旧便笺'])

    // The archive is collapsed by default.
    const archiveToggle = popover.querySelector('.dsh-an-doneHead .dsh-an-doneToggle')
    assert.match(archiveToggle.textContent, /归档/)
    await act(async () => { archiveToggle.click() })
    let archivedRow = popover.querySelector('.dsh-an-rowArchived')
    assert.ok(archivedRow, 'the archived note renders in the archive')
    assert.equal(archivedRow.hasAttribute('data-sortable'), false, 'archived rows retain archive order')
    assert.ok(archivedRow.querySelector('.dsh-an-leading'), 'the text keeps the shared edge')
    assert.ok(archivedRow.querySelector('.dsh-an-insert') == null, 'an archived note cannot be inserted again')
    assert.ok(archivedRow.querySelector('.dsh-an-more') == null, 'rows no longer carry a 更多 menu')
    assert.ok(rowButton(archivedRow, '退回'), 'an archived note can still be taken back')
    assert.ok(rowButton(archivedRow, '取消归档'), 'an archived note can be reopened inline')
    const actionLabels = [...archivedRow.querySelectorAll('.dsh-an-actions button')].map(node => node.getAttribute('aria-label'))
    assert.equal(actionLabels.at(-1), '取消归档', 'the archive toggle closes the row')

    const copied = []
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async text => { copied.push(text) } },
    })

    // Unarchiving reopens the note without touching the clipboard; archiving a text note copies and archives it.
    await pressRowButton(act, archivedRow, '取消归档')
    assert.deepEqual(copied, [], 'unarchiving does not overwrite the clipboard')
    const reopened = browserWorkspaceItems(window).find(item => item.text === '新的一条')
    assert.equal(reopened.done, false, 'unarchiving moves the note back to the open list')
    assert.equal('completedAt' in reopened, false, 'the archive stamp goes with it')
    assert.deepEqual(openTexts(), ['新的一条', '旧便笺'], 'a manually ordered note returns to its slot')
    assert.ok(popover.querySelector('.dsh-an-rowArchived') == null)
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 40)) })
    assert.equal(document.querySelector('.dsh-an-headerCount').textContent, '2')
    const archiveByHand = openRows().find(node => node.querySelector('.dsh-an-text').textContent === '新的一条')
    await pressRowButton(act, archiveByHand, '复制并归档')
    assert.deepEqual(copied, ['新的一条'], 'archiving an open text note copies its text in the same click')
    const archivedByHand = browserWorkspaceItems(window).find(item => item.text === '新的一条')
    assert.equal(archivedByHand.done, true, 'the inline button archives an open note')
    assert.ok(Number.isFinite(archivedByHand.completedAt), 'archiving by hand stamps the time')
    assert.equal(composer.value, '新的一条', 'archiving by hand leaves the chat composer alone')
    assert.deepEqual(openTexts(), ['旧便笺'])
    archivedRow = popover.querySelector('.dsh-an-rowArchived')
    assert.equal(archivedRow.querySelector('.dsh-an-text').textContent, '新的一条')
    const clearButton = popover.querySelector('.dsh-an-clear')
    assert.ok(clearButton, 'the archive must offer clear')
    assert.equal(clearButton.textContent, '清空归档')
    await act(async () => { clearButton.click() })
    assert.ok(popover.querySelector('.dsh-an-clearConfirm'), 'clearing asks for a second click')
    await act(async () => { popover.querySelector('.dsh-an-miniDanger').click() })
    const afterClear = browserWorkspaceItems(window)
    assert.equal(afterClear.length, 1)
    assert.equal(afterClear[0].done, false)
  })

  await t.test('退回顶部输入框后可续写并持久化', async () => {
    // 退回 is the only way back into the composer: it moves the remaining note
    // into the top input and clears the row. A non-empty draft is never replaced.
    const recallRow = popover.querySelector('.dsh-an-row')
    await act(async () => {
      valueSetter.call(addField, '未发送的草稿')
      addField.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await pressRowButton(act, recallRow, '退回')
    const blocked = browserWorkspaceItems(window)
    assert.equal(blocked.length, 1, 'a non-empty composer blocks 退回')
    assert.equal(addField.value, '未发送的草稿', 'the existing draft is left untouched')
    await act(async () => {
      valueSetter.call(addField, '')
      addField.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await pressRowButton(act, recallRow, '退回')
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 40)) })
    const afterRecall = browserWorkspaceItems(window)
    assert.equal(afterRecall.length, 0, '退回 removes the row')
    assert.equal(addField.value, '旧便笺', 'the note text lands in the top composer')
    assert.ok(popover.querySelector('.dsh-an-editInput') == null, 'there is no inline editor')
    const empty = popover.querySelector('.dsh-an-empty')
    assert.ok(empty, 'the list falls back to the empty state')
    assert.match(empty.textContent, /边记摸鱼中\.\./)
    assert.match(empty.textContent, /趁智能体工作时，异步记下你的想法/)

    // Submitting the recalled text adds it back as a fresh open note.
    await act(async () => {
      valueSetter.call(addField, '改过的便笺')
      addField.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await act(async () => { popover.querySelector('.dsh-an-addBtn').click() })
    const afterReturn = browserWorkspaceItems(window)
    assert.equal(afterReturn[0].text, '改过的便笺')
    assert.equal(afterReturn[0].done, false)
    assert.equal(addField.value, '', 'the composer clears after adding the recalled note')
  })

  await t.test('左下角把手支持键盘调整宽高并双击复位', async () => {
    const resizeHandle = popover.querySelector('.dsh-an-resizeHandle')
    assert.ok(resizeHandle, 'a right-side panel exposes the bottom-left resize handle')
    assert.ok(popover.querySelector('.dsh-an-resizeHandleBottom') == null)
    const widthBefore = Number(window.localStorage.getItem('dsh.sideby-note.panel-width')) || 360
    await act(async () => { resizeHandle.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })) })
    assert.ok(Number(window.localStorage.getItem('dsh.sideby-note.panel-width')) > widthBefore)
    await act(async () => { resizeHandle.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })) })
    assert.ok(Number(window.localStorage.getItem('dsh.sideby-note.panel-height')) > 0)
    assert.ok(popover.style.height)
    await act(async () => { resizeHandle.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true })) })
    assert.equal(Number(window.localStorage.getItem('dsh.sideby-note.panel-width')), 360)
    assert.equal(window.localStorage.getItem('dsh.sideby-note.panel-height'), null)
    assert.equal(popover.style.height, '')
  })

  await t.test('the top composer uses Enter, the command chord and Shift+Enter', async () => {
    // Enter behaves like the main composer: plain Enter adds, Shift+Enter only
    // breaks the line, and the stale shortcut preference does not change that.
    await act(async () => {
      valueSetter.call(addField, '回车提交')
      addField.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await act(async () => {
      addField.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    const viaEnter = browserWorkspaceItems(window)
    assert.equal(viaEnter[0].text, '回车提交', 'Enter must add the note')
    assert.equal(addField.value, '', 'Enter clears the composer after adding')
    // The main composer also sends on the command chord; so does this one.
    await act(async () => {
      valueSetter.call(addField, '组合键提交')
      addField.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await act(async () => {
      addField.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    const viaChord = browserWorkspaceItems(window)
    assert.equal(viaChord[0].text, '组合键提交', 'the command chord submits like the main composer')
    await act(async () => {
      valueSetter.call(addField, '换行草稿')
      addField.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await act(async () => {
      addField.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }))
    })
    const afterShift = browserWorkspaceItems(window)
    assert.equal(
      afterShift.length,
      viaChord.length,
      'Shift+Enter must not add a note',
    )
    assert.equal(addField.value, '换行草稿', 'Shift+Enter leaves the draft in the composer')

    const keyDown = (key, options = {}) => {
      const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
      addField.dispatchEvent(event)
      return event
    }
    await act(async () => {
      addField.focus()
      addField.setSelectionRange(1, 3)
      addField.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }))
      assert.equal(keyDown('Escape', { isComposing: true }).defaultPrevented, false)
      addField.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true }))
      assert.equal(keyDown('Enter').defaultPrevented, false, 'the IME closing Enter stays with the browser')
    })
    assert.equal(addField.value, '换行草稿')
    assert.equal(browserWorkspaceItems(window).length, viaChord.length)
    await new Promise(resolve => window.setTimeout(resolve, 12))
    await act(async () => { assert.equal(keyDown('Escape').defaultPrevented, true) })
    assert.ok(document.activeElement === button)
    await act(async () => { button.click() })
    popover = document.querySelector('.dsh-an-popover')
    addField = popover.querySelector('.dsh-an-input')
    assert.ok(document.activeElement === addField, 'reopening on desktop focuses the composer')
    assert.deepEqual([addField.selectionStart, addField.selectionEnd], [1, 3])
  })

  await t.test('删除最后一条后回到空状态', async () => {
    const clearDraft = async () => {
      await act(async () => {
        valueSetter.call(addField, '')
        addField.dispatchEvent(new window.Event('input', { bubbles: true }))
      })
    }
    await clearDraft()
    for (const text of ['组合键提交', '回车提交', '改过的便笺']) {
      const row = openRows().find(node => node.querySelector('.dsh-an-text').textContent === text)
      await pressRowButton(act, row, '退回')
      assert.ok(addField.value === text)
      await clearDraft()
    }
    assert.deepEqual(storedTexts(), [])
    const empty = popover.querySelector('.dsh-an-empty')
    assert.ok(empty, 'the list falls back to the empty state')
    assert.match(empty.textContent, /边记摸鱼中\.\./)
    assert.match(empty.textContent, /趁智能体工作时，异步记下你的想法/)
  })

  await t.test('分区折叠状态持久化', async () => {
    // Section collapse is remembered.
    await act(async () => { popover.querySelector('.dsh-an-sectionHead .dsh-an-doneToggle').click() })
    const sections = JSON.parse(window.localStorage.getItem('dsh.sideby-note.sections'))
    assert.equal(sections.open, false)
  })

  await t.test('Escape returns focus from the resize handle to the panel entry', async () => {
    await act(async () => { popover.querySelector('.dsh-an-popClose').click() })
    assert.ok(document.querySelector('.dsh-an-popover') == null, 'the close button removes the panel')
    await act(async () => { button.click() })
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 20)) })
    assert.equal(document.querySelector('.dsh-an-popover .dsh-an-sectionHead .dsh-an-doneToggle').getAttribute('aria-expanded'), 'false')
    const handle = document.querySelector('.dsh-an-popover .dsh-an-resizeHandle')
    handle.focus()
    assert.ok(document.activeElement === handle)
    await act(async () => {
      handle.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    assert.ok(document.querySelector('.dsh-an-popover') == null)
    assert.ok(document.activeElement === button)
  })

  await t.test('点击面板外收起且保留目标操作与草稿', async () => {
    const outside = document.querySelector('[data-composer-input]')
    const mouseClick = target => target.dispatchEvent(new window.MouseEvent('click', {
      bubbles: true, cancelable: true, detail: 1,
    }))
    const finishClick = () => new Promise(resolve => window.setTimeout(resolve, 0))
    await act(async () => { mouseClick(button) })
    const panel = document.querySelector('.dsh-an-popover')
    const field = panel.querySelector('.dsh-an-input')
    await act(async () => {
      valueSetter.call(field, '关闭后继续写')
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
      mouseClick(field)
      await finishClick()
    })
    assert.ok(document.querySelector('.dsh-an-popover') === panel, 'an inside click leaves the panel open')

    await act(async () => {
      field.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true }))
      mouseClick(document.body)
      await finishClick()
    })
    assert.ok(document.querySelector('.dsh-an-popover') === panel, 'a gesture that started inside does not dismiss')

    let targetClicks = 0
    outside.addEventListener('click', event => {
      targetClicks++
      outside.focus()
      event.stopPropagation()
    }, { once: true })
    await act(async () => {
      outside.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true }))
      assert.equal(mouseClick(outside), true, 'outside click defaults are not canceled')
      await finishClick()
    })
    assert.equal(targetClicks, 1)
    assert.ok(document.activeElement === outside)
    assert.ok(document.querySelector('.dsh-an-popover') == null)
    assert.equal(button.getAttribute('aria-expanded'), 'false')

    await act(async () => { mouseClick(button) })
    assert.equal(document.querySelector('.dsh-an-popover .dsh-an-input').value, '关闭后继续写')
    await act(async () => {
      mouseClick(button.querySelector('svg') ?? button)
      await finishClick()
    })
    assert.ok(document.querySelector('.dsh-an-popover') == null, 'the opener still toggles the panel closed')
  })

  await t.test('卸载时移除注入的样式', async () => {
    await act(async () => { reactRoot.unmount() })
    await dispose()
    assert.ok(!document.querySelector('style[data-dsh-plugin="dsh-sideby-note"]'),
      'the stylesheet must be removed when the plugin is disposed')
  })

})

test('workspace notes share a list and global actions preserve ownership', async t => {
  const workspaceStarts = []
  const sessionStarts = []
  let finishWorkspaceOpen
  const uiWorkspace = {
    openSession(id) {
      sessionStarts.push(id)
    },
    openWorkspace(id, beforeOpen) {
      workspaceStarts.push(id)
      finishWorkspaceOpen?.()
      return new Promise(resolve => {
        finishWorkspaceOpen = sessionId => {
          if (sessionId) beforeOpen(sessionId)
          finishWorkspaceOpen = undefined
          resolve()
        }
      })
    },
  }
  const sessionListSnapshot = {
    phase: 'ready',
    byId: {
      'session-1': { displayTitle: 'Talk 1' },
      'session-2': { displayTitle: 'Talk 2' },
      'session-3': { displayTitle: 'Talk 3' },
      'session-4': { blank: true },
      'session-5': { displayTitle: 'Talk 5' },
    },
  }
  const sessions = {
    scope: () => undefined,
    list: {
      getSnapshot: () => sessionListSnapshot,
      subscribe: () => () => {},
    },
  }
  const { window, document, React, ReactDOMClient, act, loaded, ctx, registered, dispose } = await loadBundleForTest(t, {
    html: '<!doctype html><html><body>' +
      '<div class="_headerUtilities"></div>' +
      '<div data-conversation-session="session-1"><textarea data-composer-input></textarea></div>' +
      '<div data-conversation-session="session-2"><textarea data-composer-input></textarea></div>' +
    '</body></html>',
    services: { uiWorkspace, sessions },
    prepare: win => {
      // The second workspace already copied one legacy note at an earlier upgrade.
      // Its original session still has that note and a newer, distinct item.
      win.localStorage.setItem('dsh.sideby-note', JSON.stringify({
        version: 1,
        sessions: {
          'session-1': { items: [{ id: 'seed-1', text: '会话一的事项', done: false, createdAt: 1, updatedAt: 1 }] },
          'session-2': { items: [{ id: 'seed-2', text: '会话二的事项', done: false, createdAt: 2, updatedAt: 2 }] },
          'session-3': { items: [
            { id: 'seed-2', text: '另一工作区的旧事项', done: false, createdAt: 3, updatedAt: 3 },
            { id: 'seed-3', text: '先前未并入的事项', done: false, createdAt: 4, updatedAt: 4 },
          ] },
        },
      }))
      win.localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
        version: 1,
        workspaces: {
          'ws-2': {
            workspaceId: 'ws-2',
            items: [{ id: 'seed-2', text: '另一工作区的旧事项', done: false, createdAt: 3, updatedAt: 3 }],
            seededSessionIds: ['session-3'],
          },
        },
      }))
      win.localStorage.setItem('dsh.sideby-note.drafts', JSON.stringify({
        version: 1,
        add: '会话一的旧草稿',
        edits: { 'seed-1': '旧编辑草稿' },
      }))
    },
    fetch: async (_, init) => init.body && JSON.parse(init.body).op === 'workspace.check'
      ? { ok: true, status: 200, json: async () => ({ ok: true, available: true }) }
      : { ok: false, status: 404, json: async () => ({}) },
  })
  const exported = loaded.plugin
  await act(async () => { exported.apply(ctx) })

  const capture = captureWithFrame(React, registered)
  const workspace = {
    workspaceId: 'ws-1',
    path: '/repo',
    title: '共享工作区',
    sessionIds: ['session-1', 'session-2'],
    createdAt: '',
    updatedAt: '',
  }
  // Stand-in for the global standard prop ui-workspace publishes on every slot.
  const otherWorkspace = { ...workspace, workspaceId: 'ws-2', path: '/other', title: '另一工作区', sessionIds: ['session-3'] }
  const useWorkspaces = selector => selector({ items: [workspace, otherWorkspace], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null })

  // Cross-subtest bindings: the flow is one session, each step seeds the next.
  let header, popover, firstRoot, secondPopover, secondRoot

  await t.test('首次见到工作区时一次性并入成员会话便笺', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    firstRoot = ReactDOMClient.createRoot(host)
    const pendingWorkspaces = selector => selector({ phase: 'pending', state: 'loading', items: [] })
    await act(async () => {
      firstRoot.render(React.createElement(capture, { sessionId: 'session-1', useWorkspaces: pendingWorkspaces }))
    })
    assert.ok(JSON.parse(window.localStorage.getItem('dsh.sideby-note')).sessions['session-1'])
    assert.deepEqual(browserWorkspaceItems(window, UNASSIGNED), [], 'pending workspace membership cannot trigger migration')
    const button = document.querySelector('.dsh-an-headerBtn')
    await act(async () => { button.click() })
    const pendingPanel = document.querySelector('.dsh-an-popover')
    assert.ok(pendingPanel.querySelector('.dsh-an-destination') == null)
    assert.equal(pendingPanel.querySelector('.dsh-an-scopePending .dsh-an-scopeCount').textContent, '—')
    assert.ok((pendingPanel.querySelector('[data-scope-mode="workspace"]')) == null)
    assert.ok(button.querySelector('.dsh-an-headerCount') == null, 'pending membership hides the badge')
    const pendingField = pendingPanel.querySelector('textarea')
    assert.equal(pendingField.value, '会话一的旧草稿')
    assert.equal(pendingField.placeholder, '', 'pending membership still hides the placeholder when a draft has content')
    const pendingDescription = document.getElementById(pendingField.getAttribute('aria-describedby'))
    assert.equal(pendingDescription?.hidden, true)
    assert.equal(pendingDescription?.textContent, '正在确认工作区归属')
    assert.equal(pendingPanel.querySelector('.dsh-an-addBtn').disabled, true, 'pending membership also prevents writing the draft')
    await act(async () => {
      firstRoot.render(React.createElement(capture, { sessionId: 'session-1', useWorkspaces }))
    })
    assert.ok(document.querySelector('.dsh-an-popover') === pendingPanel, 'workspace resolution keeps the open panel')
    assert.ok(pendingPanel.querySelector('.dsh-an-scopePending') == null)

    const sessionStore = JSON.parse(window.localStorage.getItem('dsh.sideby-note'))
    assert.equal(sessionStore.version, 1, 'the session key keeps its original shape')
    assert.deepEqual(sessionStore.sessions, {}, 'legacy browser rows are removed after both moves')
    assert.equal(sessionStore.workspaces, undefined, 'workspace data stays under the workspace key')
    const workspaceStore = JSON.parse(window.localStorage.getItem('dsh.sideby-note.workspaces'))
    assert.equal(workspaceStore.version, 1)
    const shared = workspaceStore.workspaces['ws-1']
    assert.ok(shared, 'the workspace list must be created on first sight')
    assert.deepEqual(shared.items.map(item => item.text).sort(), ['会话二的事项', '会话一的事项'].sort())
    assert.deepEqual(shared.seededSessionIds.sort(), ['session-1', 'session-2'])
    assert.deepEqual(browserWorkspaceItems(window, 'ws-2').map(item => item.id).sort(), ['seed-2', 'seed-3'],
      'a previously seeded session still contributes distinct IDs without repeating copied IDs')
    assert.equal(window.localStorage.getItem('dsh.sideby-note.migrated'), null,
      'the fold is recorded in the store, not with a second marker key')
  })

  await t.test('面板默认工作区范围且不显示页脚存储按钮', async () => {
    header = document.querySelector('.dsh-an-headerBtn')
    popover = document.querySelector('.dsh-an-popover')
    assert.ok(popover, 'the shared list is visible after the workspace resolves')
    const scopeButtons = () => [...popover.querySelectorAll('.dsh-an-scopeBtn')]
    assert.deepEqual(scopeButtons().map(node => node.querySelector('.dsh-an-scopeCount').textContent), ['4', '2'])
    assert.equal(scopeButtons()[1].querySelector('.dsh-an-scopeName').textContent, '共享工作区')
    assert.equal(scopeButtons()[1].getAttribute('aria-label'), '当前工作区：共享工作区 · 2 条待续')
    assert.ok(scopeButtons()[1].querySelector('.dsh-an-scopeIcon'))
    assert.ok(popover.querySelector('.dsh-an-popMeta') == null)
    assert.equal(popover.querySelector('[data-scope-mode="workspace"]').getAttribute('aria-pressed'), 'true',
      'the workspace list is the default scope')
    assert.ok((popover.querySelector('.dsh-an-popFoot, details.dsh-an-footerDetails, summary.dsh-an-storageToggle')) == null)
  })

  const inputOf = root => root.querySelector('.dsh-an-input')
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
  const typeInto = async (node, text) => {
    await act(async () => {
      setter.call(node, text)
      node.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }

  await t.test('全局草稿从单条记录恢复', async () => {
    const stored = JSON.parse(window.localStorage.getItem('dsh.sideby-note.drafts'))
    assert.equal(stored.add, '会话一的旧草稿')
    assert.equal(stored.sessions, undefined, 'the draft is stored as one record, not a keyed map')
    assert.equal(inputOf(popover).value, '会话一的旧草稿', 'the global draft restores its text')
  })

  await t.test('排序默认按时间，工作区排序将本工作区的当前会话便笺置顶', async () => {
    const original = window.localStorage.getItem(WORKSPACE_KEY)
    const store = JSON.parse(original)
    store.workspaces['ws-1'].items.find(item => item.id === 'seed-1').linkedSessionId = 'session-1'
    store.workspaces['ws-2'].items.find(item => item.id === 'seed-2').linkedSessionId = 'session-1'
    const archive = (id, createdAt, completedAt, linkedSessionId) => ({
      id, text: id, done: true, createdAt, updatedAt: completedAt, completedAt, linkedSessionId,
    })
    store.workspaces['ws-1'].items.push(archive('当前会话归档', 30, 5, 'session-1'), archive('同工作区归档', 10, 7, 'session-2'))
    store.workspaces['ws-2'].items.push(archive('跨工作区绑定归档', 20, 9, 'session-1'))
    const update = async raw => act(async () => {
      window.localStorage.setItem(WORKSPACE_KEY, raw)
      window.dispatchEvent(new window.StorageEvent('storage', { key: WORKSPACE_KEY }))
    })
    const openToggle = popover.querySelector('.dsh-an-sectionHead .dsh-an-doneToggle')
    const archiveToggle = () => popover.querySelector('.dsh-an-doneHead .dsh-an-doneToggle')
    const texts = selector => [...popover.querySelectorAll(`${selector} .dsh-an-text`)].map(node => node.textContent)
    const openTexts = () => texts('.dsh-an-listSection:first-child .dsh-an-rows')
    const doneTexts = () => texts('.dsh-an-doneRows')
    await update(JSON.stringify(store))
    await act(async () => {
      popover.querySelector('[data-scope-mode="global"]').click()
      archiveToggle().click()
    })
    assert.deepEqual(openTexts(), ['先前未并入的事项', '另一工作区的旧事项', '会话二的事项', '会话一的事项'])
    assert.deepEqual(doneTexts(), ['跨工作区绑定归档', '同工作区归档', '当前会话归档'])
    const openSort = orderPicker(popover)
    const archiveSort = orderPicker(popover, 'done')
    assert.equal(openSort.getAttribute('aria-label'), '待续排序方式')
    assert.equal(archiveSort.getAttribute('aria-label'), '归档排序方式')
    assert.deepEqual([...archiveSort.options].map(option => option.value), ['time', 'workspace'])
    openSort.focus()
    await chooseOrder(act, popover, 'open', 'workspace')
    assert.ok(document.activeElement === openSort)
    assert.deepEqual(openTexts(), ['会话一的事项', '会话二的事项', '先前未并入的事项', '另一工作区的旧事项'])
    assert.equal(archiveSort.value, 'time', 'the two sections select their orders independently')
    assert.equal(openToggle.getAttribute('aria-expanded'), 'true')
    await chooseOrder(act, popover, 'done', 'workspace')
    assert.deepEqual(doneTexts(), ['当前会话归档', '同工作区归档', '跨工作区绑定归档'])
    assert.equal(window.localStorage.getItem(WORKSPACE_KEY), JSON.stringify(store), 'changing a sort never rewrites notes')
    for (const [section, toggle, otherSection] of [
      ['open', openToggle, 'done'],
      ['done', archiveToggle(), 'open'],
    ]) {
      await act(async () => { toggle.click() })
      assert.equal(toggle.getAttribute('aria-expanded'), 'false')
      assert.ok(!orderPicker(popover, section), `${section} has no sort control while collapsed`)
      assert.equal(orderPicker(popover, otherSection).value, 'workspace', 'the other section is unaffected')
      await act(async () => { toggle.click() })
      assert.equal(toggle.getAttribute('aria-expanded'), 'true')
      assert.equal(orderPicker(popover, section).value, 'workspace', 'reopening keeps the selected order')
    }
    await chooseOrder(act, popover, 'open', 'time')
    await chooseOrder(act, popover, 'done', 'time')
    await act(async () => {
      archiveToggle().click()
      popover.querySelector('[data-scope-mode="workspace"]').click()
    })
    await update(original)
  })

  await t.test('全局范围汇总各工作区便笺', async () => {
    const workspaceRows = [...popover.querySelectorAll('.dsh-an-row')]
    const workspaceRow = workspaceRows.find(row => row.querySelector('.dsh-an-text').textContent === '会话二的事项')
    assert.equal(workspaceRow.dataset.rowId, 'seed-2')
    assert.ok(workspaceRow.querySelector('.dsh-an-workspaceJump') == null)
    await act(async () => { popover.querySelector('[data-scope-mode="global"]').click() })
    const rows = [...popover.querySelectorAll('.dsh-an-row')]
    assert.deepEqual(rows.map(row => row.querySelector('.dsh-an-text').textContent), [
      '先前未并入的事项', '另一工作区的旧事项', '会话二的事项', '会话一的事项',
    ], 'Global defaults to newest creation first across workspaces')
    const duplicateRows = rows.filter(row => ['会话二的事项', '另一工作区的旧事项'].includes(row.querySelector('.dsh-an-text').textContent))
    const ids = duplicateRows.map(row => row.dataset.rowId)
    assert.equal(new Set(ids).size, 2, 'equal raw IDs in different workspaces get distinct row IDs')
    assert.ok(ids.every(id => id && id !== 'seed-2'))
    const currentStatic = popover.querySelector('.dsh-an-workspaceStatic')
    const otherJump = popover.querySelector('button[aria-label="只看 另一工作区 的便笺"]')
    assert.ok(currentStatic)
    assert.equal(currentStatic.getAttribute('aria-current'), 'location')
    assert.equal(currentStatic.textContent, '• 共享工作区')
    assert.equal(otherJump.getAttribute('aria-current'), null)
    assert.equal(otherJump.querySelector('.dsh-an-workspaceGlyph').textContent, '↗')
    const workspaceLine = otherJump.closest('.dsh-an-rowWorkspace')
    const otherName = otherJump.querySelector('.dsh-an-workspaceName')
    assert.equal(otherName.textContent, '另一工作区')
    const body = workspaceLine.previousElementSibling
    assert.ok(body.matches('.dsh-an-rowBody'), 'the workspace link follows the draggable note content')
    assert.ok(body.querySelector('.dsh-an-text'))
    assert.ok(body.previousElementSibling.querySelector('.dsh-an-insert'))
    await act(async () => { currentStatic.querySelector('.dsh-an-workspaceName').click() })
    assert.deepEqual(workspaceStarts, [], 'clicking the static current workspace never starts a session')
    assert.ok(document.querySelector('.dsh-an-popover') === popover)
    await act(async () => { otherName.click() })
    assert.deepEqual(workspaceStarts, [], 'clicking another workspace filters instead of creating a session')
    assert.equal(popover.querySelector('.dsh-an-scopeWorkspace').getAttribute('data-visiting'), 'true')
    await act(async () => { popover.querySelector('[data-scope-mode="global"]').click() })
    assert.equal(window.localStorage.getItem('dsh.sideby-note.scope-mode'), 'global')
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 40)) })
    assert.equal(header.querySelector('.dsh-an-headerCount').textContent, '2',
      'the entry badge counts the current workspace even when Global is selected')
    assert.match(header.title, /当前工作区：共享工作区 · 2 条待续/)
    assert.deepEqual([...popover.querySelectorAll('.dsh-an-scopeCount')].map(node => node.textContent), ['4', '2'])
  })

  await t.test('切回工作区恢复共享清单并记住选择', async () => {
    // Switching back restores the shared list and remembers the choice.
    await act(async () => { popover.querySelector('[data-scope-mode="workspace"]').click() })
    assert.equal(window.localStorage.getItem('dsh.sideby-note.scope-mode'), 'workspace')
    assert.deepEqual(
      [...popover.querySelectorAll('.dsh-an-text')].map(node => node.textContent).sort(),
      ['会话二的事项', '会话一的事项'].sort(),
    )
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 40)) })
    assert.equal(header.querySelector('.dsh-an-headerCount').textContent, '2')
  })

  await t.test('草稿在范围切换后保留', async () => {
    // The one global draft stays available across both filters.
    await typeInto(inputOf(popover), '工作区草稿')
    const sharedDrafts = JSON.parse(window.localStorage.getItem('dsh.sideby-note.drafts'))
    assert.equal(sharedDrafts.add, '工作区草稿')
    assert.equal(sharedDrafts.workspaceId, 'ws-1')
    assert.equal(sharedDrafts.sessions, undefined, 'the global draft stays a single record')
    assert.equal(sharedDrafts.edits, undefined, 'retired inline edit drafts are dropped on write')
    await act(async () => { popover.querySelector('[data-scope-mode="global"]').click() })
    assert.equal(inputOf(popover).value, '工作区草稿', 'the draft survives the scope switch')
    await act(async () => { popover.querySelector('[data-scope-mode="workspace"]').click() })
    assert.equal(inputOf(popover).value, '工作区草稿', 'and comes back with the workspace list')
  })

  await t.test('退回形成的草稿在范围切换后保留', async () => {
    const composer = inputOf(popover)
    await typeInto(composer, '')
    const seedRow = [...popover.querySelectorAll('.dsh-an-row')]
      .find(node => node.querySelector('.dsh-an-text')?.textContent === '会话一的事项')
    await pressRowButton(act, seedRow, '退回')
    assert.equal(composer.value, '会话一的事项')
    await typeInto(composer, '会话一的事项 · 改')
    await act(async () => { popover.querySelector('[data-scope-mode="global"]').click() })
    assert.equal(composer.value, '会话一的事项 · 改')
    await act(async () => { popover.querySelector('[data-scope-mode="workspace"]').click() })
    assert.equal(composer.value, '会话一的事项 · 改')
    await typeInto(composer, '会话一的事项')
    await act(async () => { popover.querySelector('.dsh-an-addBtn').click() })
    const workspace = JSON.parse(window.localStorage.getItem('dsh.sideby-note.workspaces')).workspaces['ws-1']
    assert.equal(workspace.items.filter(item => item.text === '会话一的事项').length, 1)
  })

  await t.test('工作区范围新增便笺默认仅归属工作区', async () => {
    await typeInto(inputOf(popover), '新增的共享事项')
    await act(async () => { popover.querySelector('.dsh-an-addBtn').click() })
    const afterAdd = JSON.parse(window.localStorage.getItem('dsh.sideby-note.workspaces'))
    assert.equal(afterAdd.workspaces['ws-1'].items.length, 3)
    const sessionAfterAdd = JSON.parse(window.localStorage.getItem('dsh.sideby-note'))
    assert.deepEqual(sessionAfterAdd.sessions, {}, 'the removed session rows stay removed')
    assert.deepEqual(JSON.parse(window.localStorage.getItem('dsh.sideby-note.drafts')), { version: 1 },
      'submitting the global draft consumes it')
    assert.equal(inputOf(popover).value, '')
    assert.equal(inputOf(popover).placeholder, '关于共享工作区...')
  })

  await t.test('未提交草稿留在全局缓冲', async () => {
    // Leave an unsaved draft behind before the conversation switch.
    await typeInto(inputOf(popover), '跨会话草稿')
    assert.equal(
      JSON.parse(window.localStorage.getItem('dsh.sideby-note.drafts')).add,
      '跨会话草稿',
      'the last typing lives in the global buffer',
    )
  })

  await t.test('另一个会话打开同一工作区读到同一清单', async () => {
    await act(async () => { popover.querySelector('.dsh-an-popClose').click() })
    await act(async () => { firstRoot.unmount() })

    // Open the same workspace from session-2: it reads the same list.
    const secondHost = document.createElement('div')
    document.body.appendChild(secondHost)
    secondRoot = ReactDOMClient.createRoot(secondHost)
    await act(async () => {
      secondRoot.render(React.createElement(capture, { sessionId: 'session-2', useWorkspaces }))
    })
    await act(async () => { document.querySelector('.dsh-an-headerBtn').click() })
    secondPopover = document.querySelector('.dsh-an-popover')
    assert.ok(secondPopover, 'the panel opens in the second session')
    const texts = [...secondPopover.querySelectorAll('.dsh-an-text')].map(node => node.textContent).sort()
    assert.deepEqual(texts, ['会话二的事项', '会话一的事项', '新增的共享事项'].sort())
  })

  await t.test('草稿跨会话与跨范围可见', async () => {
    // The draft typed in session-1 is visible from session-2 in both scopes: the
    // single global buffer never strands it across conversations.
    assert.equal(inputOf(secondPopover).value, '跨会话草稿',
      'the unsaved draft stays visible after switching conversations')
    await act(async () => { secondPopover.querySelector('[data-scope-mode="global"]').click() })
    assert.equal(inputOf(secondPopover).value, '跨会话草稿',
      'the global draft stays visible in Global too')
    assert.equal(window.localStorage.getItem('dsh.sideby-note.scope-mode'), 'global')
    await act(async () => { secondPopover.querySelector('[data-scope-mode="workspace"]').click() })
    assert.ok((secondPopover.querySelector('.dsh-an-popFoot, details.dsh-an-footerDetails')) == null)
  })

  const workspaceItems = () => JSON.parse(window.localStorage.getItem('dsh.sideby-note.workspaces')).workspaces['ws-1'].items

  await t.test('递入只写当前可见会话且归档到原工作区', async () => {
    // 填入 writes into session-2's composer only: session-1's stays empty,
    // proving the shared note follows the conversation currently on screen.
    const row = [...secondPopover.querySelectorAll('.dsh-an-row')]
      .find(node => node.querySelector('.dsh-an-text').textContent === '新增的共享事项')
    const insert = row.querySelector('.dsh-an-iconBtn[aria-label="填入"]')
    assert.ok(insert, 'the open note offers 填入')
    await act(async () => { insert.click() })
    const composers = [...window.document.querySelectorAll('[data-conversation-session]')]
    const valueOf = id => composers
      .find(node => node.getAttribute('data-conversation-session') === id)
      .querySelector('[data-composer-input]').value
    assert.equal(valueOf('session-2'), '新增的共享事项', 'the note lands in the visible composer as plain text')
    assert.equal(valueOf('session-1'), '', 'the hidden session composer is untouched')
    assert.equal(workspaceItems().find(item => item.text === '新增的共享事项').done, true,
      'the shared note is archived for every conversation of the workspace')
  })

  const Pointer = window.PointerEvent || window.MouseEvent
  const pointer = (node, type, clientY, pointerType = 'mouse') => node.dispatchEvent(new Pointer(type, {
    bubbles: true, cancelable: true, button: 0, pointerId: 1, clientY, pointerType,
  }))
  const openList = () => secondPopover.querySelector('.dsh-an-listSection:first-child .dsh-an-rows')

  await t.test('拖动调整排序且 Escape 取消拖动', async () => {
    await chooseOrder(act, secondPopover, 'open', 'manual')
    const openOrder = () => [...openList().querySelectorAll('.dsh-an-text')].map(node => node.textContent)
    const storedOpen = () => workspaceItems().filter(item => !item.done).map(item => item.text)
    const before = openOrder()
    assert.equal(before.length, 2)
    assert.deepEqual(storedOpen(), before)
    const insert = openList().querySelector('.dsh-an-insert')
    await act(async () => {
      pointer(insert, 'pointerdown', 0)
      pointer(insert, 'pointermove', 60)
      assert.equal(openList().dataset.dragging, undefined, 'Insert does not start a drag')
      pointer(insert, 'pointerup', 60)
    })
    assert.deepEqual(storedOpen(), before)

    const trail = openList().querySelector('.dsh-an-trail')
    await act(async () => {
      pointer(trail, 'pointerdown', 0, 'touch')
      pointer(trail, 'pointermove', 60, 'touch')
      assert.equal(openList().dataset.dragging, undefined, 'a swipe in the side column can scroll')
      pointer(trail, 'pointerup', 60, 'touch')
    })

    let text = openList().querySelector('.dsh-an-text')
    await act(async () => {
      pointer(text, 'pointerdown', 0)
      pointer(text, 'pointermove', 3)
      assert.equal(openList().dataset.dragging, undefined, 'small pointer movement leaves the row in place')
      pointer(text, 'pointermove', 60)
    })
    assert.equal(openList().dataset.dragging, 'true', 'the list marks the drag')
    assert.equal(text.closest('.dsh-an-row').dataset.dragging, 'true', 'dragging the text lifts the row')
    await act(async () => { pointer(text, 'pointerup', 60) })
    const after = [...before.slice(1), before[0]]
    assert.deepEqual(openOrder(), after, 'the drop reorders the rendered list')
    assert.deepEqual(storedOpen(), after, 'the drop is stored')
    assert.equal(openList().dataset.dragging, undefined, 'the drag mark is cleared')
    assert.ok(secondPopover.querySelector('.dsh-an-row[data-dragging]') == null)

    // Escape cancels a drag in flight without closing the panel or moving anything.
    text = openList().querySelector('.dsh-an-text')
    await act(async () => {
      pointer(text, 'pointerdown', 0)
      pointer(text, 'pointermove', 60)
      document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      pointer(text, 'pointerup', 60)
    })
    assert.ok(document.querySelector('.dsh-an-popover'), 'Escape during a drag keeps the panel open')
    assert.deepEqual(storedOpen(), after, 'a cancelled drag stores nothing')
    assert.deepEqual([...openList().querySelectorAll('.dsh-an-row')].map(node => node.style.transform), ['', ''],
      'every row returns to its own slot')
  })

  await t.test('全局范围新增便笺写入当前工作区', async () => {
    const secondInput = inputOf(secondPopover)
    await typeInto(secondInput, '第二个会话的草稿')
    const sharedAgain = JSON.parse(window.localStorage.getItem('dsh.sideby-note.drafts'))
    assert.equal(sharedAgain.add, '第二个会话的草稿',
      'session-2 types into the single global draft')
    const otherBefore = browserWorkspaceItems(window, 'ws-2')
    await act(async () => { secondPopover.querySelector('[data-scope-mode="global"]').click() })
    assert.equal(secondInput.value, '第二个会话的草稿', 'the draft follows the workspace across conversations')
    await act(async () => { secondPopover.querySelector('.dsh-an-addBtn').click() })
    assert.equal(workspaceItems().find(item => item.text === '第二个会话的草稿')?.linkedSessionId, undefined,
      'manual drafts default to workspace-only even across session switches')
    assert.deepEqual(browserWorkspaceItems(window, 'ws-2'), otherBefore)
    assert.deepEqual(JSON.parse(window.localStorage.getItem('dsh.sideby-note')).sessions, {})
    assert.deepEqual(JSON.parse(window.localStorage.getItem('dsh.sideby-note.drafts')), { version: 1 },
      'the global draft is consumed by the save')
    assert.equal(document.getElementById(secondInput.getAttribute('aria-describedby'))?.textContent, '记到 共享工作区')
  })

  await t.test('全局范围操作更新便笺所属工作区', async () => {
    const rowByText = text => [...secondPopover.querySelectorAll('.dsh-an-row')]
      .find(row => row.querySelector('.dsh-an-text').textContent === text)
    const currentBefore = workspaceItems()
    const scopeCounts = () => [...secondPopover.querySelectorAll('.dsh-an-scopeCount')].map(node => Number(node.textContent))
    const [globalBefore, workspaceBefore] = scopeCounts()
    const otherText = '另一工作区的旧事项'
    await act(async () => { rowByText(otherText).querySelector('.dsh-an-insert').click() })
    assert.equal(document.querySelector('[data-conversation-session="session-2"] textarea').value,
      `新增的共享事项\n${otherText}`)
    assert.equal(browserWorkspaceItems(window, 'ws-2').find(item => item.id === 'seed-2').done, true)
    assert.deepEqual(workspaceItems(), currentBefore, 'archiving a matching raw ID leaves the current workspace alone')
    assert.deepEqual(scopeCounts(), [globalBefore - 1, workspaceBefore])

    await act(async () => { secondPopover.querySelector('.dsh-an-doneHead .dsh-an-doneToggle').click() })
    await chooseOrder(act, secondPopover, 'done', 'workspace')
    assert.deepEqual([...secondPopover.querySelectorAll('.dsh-an-doneRows .dsh-an-groupHead')].map(node => node.textContent),
      ['• 共享工作区1', '另一工作区1'])
    assert.ok(secondPopover.querySelector('.dsh-an-doneRows .dsh-an-groupBtn[aria-label="只看 另一工作区 的便笺"]'))
    assert.deepEqual([...secondPopover.querySelectorAll('.dsh-an-rowArchived .dsh-an-text')].map(node => node.textContent),
      ['新增的共享事项', otherText], 'the current workspace archive appears before a newer archive from another workspace')
    assert.ok(!rowByText(otherText).querySelector('.dsh-an-workspaceJump'), 'grouped rows omit redundant workspace tags')
    await chooseOrder(act, secondPopover, 'done', 'time')
    const archivedRow = rowByText(otherText)
    assert.ok(archivedRow.querySelector('button[aria-label="只看 另一工作区 的便笺"]'))
    assert.ok(!archivedRow.querySelector('.dsh-an-insert'))
    await act(async () => { secondPopover.querySelector('.dsh-an-clear').click() })
    assert.match(secondPopover.querySelector('.dsh-an-clearConfirm').textContent, /清空所有工作区中这 2 条归档便笺/)
    await act(async () => { secondPopover.querySelector('.dsh-an-clearConfirmActions button').click() })
    await pressRowButton(act, rowByText(otherText), '退回')
    assert.equal(inputOf(secondPopover).value, otherText)
    assert.ok(secondPopover.querySelector('.dsh-an-destination') == null)
    assert.equal(inputOf(secondPopover).placeholder, '')
    const recalledDestination = document.getElementById(inputOf(secondPopover).getAttribute('aria-describedby'))
    assert.equal(recalledDestination?.hidden, true)
    assert.equal(recalledDestination?.textContent, '记到 另一工作区')
    assert.ok(!browserWorkspaceItems(window, 'ws-2').some(item => item.id === 'seed-2'))
    assert.deepEqual(workspaceItems(), currentBefore)

    await typeInto(inputOf(secondPopover), '另一工作区改过的事项')
    await act(async () => { secondPopover.querySelector('.dsh-an-addBtn').click() })
    assert.ok(browserWorkspaceItems(window, 'ws-2').some(item => item.text === '另一工作区改过的事项' && !item.done))
    assert.deepEqual(workspaceItems(), currentBefore, 'resubmitting the recalled note keeps its ownership')

    await act(async () => { rowByText('另一工作区改过的事项').querySelector('.dsh-an-insert').click() })
    await act(async () => { secondPopover.querySelector('.dsh-an-clear').click() })
    await act(async () => { secondPopover.querySelector('.dsh-an-miniDanger').click() })
    assert.ok(workspaceItems().every(item => !item.done), 'global clear reaches the current workspace')
    assert.ok(browserWorkspaceItems(window, 'ws-2').every(item => !item.done), 'global clear reaches other workspaces')
  })

  await t.test('面板内跳转绑定会话时保持面板打开', async t => {
    const openTarget = { id: 'seed-2', text: '目标工作区的待续便笺', done: false, createdAt: 8, updatedAt: 8, linkedSessionId: 'session-3' }
    const archivedTarget = { id: 'archive-jump', text: '共享工作区的归档便笺', done: true, createdAt: 9, updatedAt: 9, completedAt: 9, linkedSessionId: 'session-1' }
    const store = JSON.parse(window.localStorage.getItem(WORKSPACE_KEY))
    store.workspaces['ws-2'].items.push(openTarget)
    store.workspaces['ws-1'].items.push(archivedTarget)
    const sameWsNote = store.workspaces['ws-1'].items.find(item => item.text === '第二个会话的草稿')
    sameWsNote.linkedSessionId = 'session-5'
    await act(async () => {
      window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify(store))
      window.dispatchEvent(new window.StorageEvent('storage', { key: WORKSPACE_KEY }))
    })
    const rowByText = text => [...secondPopover.querySelectorAll('.dsh-an-row')]
      .find(row => row.querySelector('.dsh-an-text').textContent === text)
    const highlightedRows = () => [...secondPopover.querySelectorAll('[data-jump-highlight]')]
    const rowOffsets = new Map([
      [JSON.stringify(['ws-2', openTarget.id]), 340],
      [JSON.stringify(['ws-1', archivedTarget.id]), 640],
    ])
    t.mock.getter(window.HTMLElement.prototype, 'offsetTop', function () {
      return rowOffsets.get(this.dataset.rowId) ?? 0
    })
    t.mock.getter(window.HTMLElement.prototype, 'offsetHeight', function () {
      return this.dataset.rowId === JSON.stringify(['ws-1', archivedTarget.id]) ? 360 : 48
    })
    const setTimeout = window.setTimeout.bind(window)
    let expireHighlight
    t.mock.method(window, 'setTimeout', (callback, delay, ...args) => {
      if (delay !== 2500) return setTimeout(callback, delay, ...args)
      expireHighlight = callback
      return setTimeout(callback, 60000, ...args)
    })

    const draftsKey = 'dsh.sideby-note.drafts'
    const originalDraft = '原工作区的草稿\n第二行'
    t.mock.getter(window.Element.prototype, 'scrollHeight', function () {
      return this.matches('.dsh-an-input') && this.value === originalDraft ? 118 : 0
    })
    await typeInto(inputOf(secondPopover), originalDraft)
    const fieldBeforeJump = inputOf(secondPopover)
    const list = secondPopover.querySelector('.dsh-an-listArea')
    const listRect = list.getBoundingClientRect()
    list.getBoundingClientRect = () => ({ ...listRect, height: 320, bottom: listRect.top + 320 })
    Object.defineProperty(list, 'clientHeight', {
      get: () => inputOf(secondPopover).style.height === '120px' ? 200 : 320,
    })
    list.scrollTop = 32
    const targetRow = rowByText(openTarget.text)
    const jump = targetRow.querySelector('.dsh-an-leading .dsh-an-jump')
    assert.equal(jump.getAttribute('aria-label'), '打开绑定的会话 — Talk 3')
    await act(async () => {
      jump.focus()
      jump.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 0 }))
    })
    assert.equal(sessionStarts.at(-1), 'session-3')
    assert.ok(document.querySelector('.dsh-an-popover') === secondPopover)
    assert.equal(fieldBeforeJump.value, originalDraft)
    assert.deepEqual(highlightedRows(), [])
    assert.equal(list.scrollTop, 32, 'the source list stays in place until the target session appears')

    const itemsBeforeJump = workspaceItems()
    const draggedText = openList().querySelector('.dsh-an-text')
    await act(async () => {
      pointer(draggedText, 'pointerdown', 0)
      pointer(draggedText, 'pointermove', 60)
    })
    assert.equal(openList().dataset.dragging, 'true', 'a drag can start while the session opens')

    const utilities = document.querySelector('._headerUtilities')
    const useBlankSessions = selector => selector({ byId: { 'session-3': { blank: false }, 'session-4': { blank: true } } })
    await act(async () => {
      utilities.remove()
      secondRoot.render(React.createElement(capture, { sessionId: 'session-3', useWorkspaces, useSessions: useBlankSessions }))
    })
    assert.ok(document.querySelector('.dsh-an-popover') === secondPopover, 'the same panel stays open while the header is absent')
    assert.ok(secondPopover.querySelector('.dsh-an-listArea') === list)
    assert.equal(list.scrollTop, 252, 'the note is centered in the space left after the draft grows')
    assert.equal(inputOf(secondPopover).value, originalDraft,
      'the global draft follows the panel across the session jump')
    assert.ok(document.activeElement === targetRow, 'keyboard activation moves focus to the revealed note')
    assert.equal(document.getElementById(inputOf(secondPopover).getAttribute('aria-describedby'))?.textContent,
      '记到 共享工作区', 'the draft keeps the destination from when typing started')
    assert.equal(openList().firstElementChild.dataset.groupWorkspace, 'ws-2',
      'the target workspace group moves to the front as soon as the panel follows the jump')
    assert.equal(openList().firstElementChild.querySelector('.dsh-an-groupName')?.textContent, '• 另一工作区')
    assert.deepEqual(highlightedRows(), [targetRow], 'only the clicked note is outlined, even with a duplicate ID in another workspace')
    await act(async () => { pointer(draggedText, 'pointerup', 60) })
    assert.deepEqual(workspaceItems(), itemsBeforeJump, 'the old drop position must not reorder the workspace after the jump')
    assert.equal(openList().dataset.dragging, undefined, 'the drag ends when the list is reordered by the jump')

    const corner = document.createElement('div')
    corner.className = '_headerCorner'
    const confirmedWorkspaces = selector => useWorkspaces(snapshot => selector({
      ...snapshot,
      items: [workspace, { ...otherWorkspace, sessionIds: [...otherWorkspace.sessionIds, 'session-4'] }],
    }))
    await act(async () => {
      document.body.append(corner)
      secondRoot.render(React.createElement(capture, { sessionId: 'session-4', useWorkspaces: confirmedWorkspaces, useSessions: useBlankSessions }))
    })
    const newEntry = corner.querySelector('.dsh-an-headerBtn')
    assert.equal(newEntry.getAttribute('aria-expanded'), 'true')
    assert.ok(document.querySelector('.dsh-an-popover') === secondPopover)
    const targetInput = inputOf(secondPopover)
    await typeInto(targetInput, '')
    assert.equal(targetInput.value, '')
    assert.equal(targetInput.placeholder, '关于另一工作区...')
    await typeInto(targetInput, '目标工作区的新草稿')
    assert.equal(targetInput.placeholder, '')
    const saved = JSON.parse(window.localStorage.getItem(draftsKey))
    assert.equal(saved.add, '目标工作区的新草稿')
    assert.equal(saved.workspaceId, 'ws-2')
    assert.equal(saved.sessions, undefined)
    await act(async () => { expireHighlight() })
    assert.deepEqual(highlightedRows(), [], 'the outline disappears after the reveal interval')
    assert.equal(list.scrollTop, 252, 'clearing the outline does not scroll again')

    const archivedToggle = secondPopover.querySelector('.dsh-an-doneHead .dsh-an-doneToggle')
    await act(async () => { archivedToggle.click() })
    await act(async () => {
      rowByText(archivedTarget.text).querySelector('.dsh-an-sessionJump').click()
      archivedToggle.click()
    })
    assert.equal(archivedToggle.getAttribute('aria-expanded'), 'false')
    assert.equal(sessionStarts.at(-1), 'session-1')
    await act(async () => {
      corner.replaceWith(utilities)
      secondRoot.render(React.createElement(capture, { sessionId: 'session-1', useWorkspaces: confirmedWorkspaces }))
    })
    assert.equal(archivedToggle.getAttribute('aria-expanded'), 'true', 'the target archive is reopened when necessary')
    assert.equal(list.scrollTop, 616, 'a tall note starts just below the sticky archive header')
    assert.deepEqual(highlightedRows(), [rowByText(archivedTarget.text)])

    const sameWorkspaceRow = rowByText('第二个会话的草稿')
    await act(async () => { sameWorkspaceRow.querySelector('.dsh-an-leading .dsh-an-jump').click() })
    assert.equal(sessionStarts.at(-1), 'session-5')
    await act(async () => {
      secondRoot.render(React.createElement(capture, { sessionId: 'session-5', useWorkspaces: confirmedWorkspaces }))
    })
    assert.ok(document.querySelector('.dsh-an-popover') === secondPopover, 'another session in the same workspace keeps the panel open')
    assert.equal(inputOf(secondPopover).value, '目标工作区的新草稿')
    assert.deepEqual(highlightedRows(), [sameWorkspaceRow])

    await act(async () => { targetRow.querySelector('.dsh-an-leading .dsh-an-jump').click() })
    assert.equal(sessionStarts.at(-1), 'session-3')
    const sessionEntry = document.createElement('button')
    document.body.append(sessionEntry)
    t.after(() => sessionEntry.remove())
    const selectSession = (sessionId, detail = 0) => {
      sessionEntry.onclick = () => secondRoot.render(React.createElement(capture, { sessionId, useWorkspaces: confirmedWorkspaces }))
      return act(async () => {
        if (detail) pointer(sessionEntry, 'pointerdown', 0)
        sessionEntry.focus()
        sessionEntry.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail }))
        await new Promise(resolve => window.setTimeout(resolve, 0))
      })
    }
    await selectSession('session-4')
    assert.ok(document.querySelector('.dsh-an-popover') === secondPopover, 'keyboard activation of a different session keeps the same panel open')
    assert.equal(document.querySelector('.dsh-an-headerBtn').getAttribute('aria-expanded'), 'true')
    assert.equal(inputOf(secondPopover).value, '目标工作区的新草稿')
    assert.ok(document.activeElement === sessionEntry, 'switching sessions does not pull focus into the panel')
    assert.deepEqual(highlightedRows(), [], 'an unrelated switch clears the previous note reveal')
    await selectSession('session-2')
    assert.equal(inputOf(secondPopover).value, '目标工作区的新草稿')

    await selectSession('session-4', 1)
    assert.ok(!document.querySelector('.dsh-an-popover'), 'clicking a session outside the panel dismisses it')
    assert.ok(document.activeElement === sessionEntry)
    const entry = document.querySelector('.dsh-an-headerBtn')
    assert.equal(entry.getAttribute('aria-expanded'), 'false')
    await act(async () => { entry.click() })
    assert.equal(inputOf(document.querySelector('.dsh-an-popover')).value, '目标工作区的新草稿', 'the clicked session still opens')
  })

  await act(async () => { secondRoot.unmount() })
  await dispose()
})

test('a blank new session opens a usable notes panel from the header corner', async t => {
  const React = await import('react')
  // The real host seeds the shared Tooltip; this clone keeps its label
  // inspectable without building the portal and hover machinery in jsdom.
  const Tooltip = ({ label, children }) => React.cloneElement(children, { 'data-tooltip': label })
  const { window, document, ReactDOMClient, act, loaded, ctx, registered, dispose } = await loadBundleForTest(t, {
    html: '<!doctype html><html><body>' +
      '<div class="_headerCorner"><button type="button" id="host-rightbar">rightbar</button></div>' +
      '<div data-conversation-session="session-new"><textarea data-composer-input></textarea></div>' +
    '</body></html>',
    primitives: { ...menuPrimitives(React), Tooltip },
    prepare: win => {
      // A note written before the workspace list existed is folded in when the
      // new session first captures the workspace.
      win.localStorage.setItem('dsh.sideby-note', JSON.stringify({
        version: 1,
        sessions: {
          'session-new': { items: [{ id: 'seed-new', text: '新会话前的事项', done: false, createdAt: 1, updatedAt: 1 }] },
        },
      }))
    },
  })
  const exported = loaded.plugin
  await act(async () => { exported.apply(ctx) })

  const hero = captureWithFrame(React, registered, 'conversation.hero.options')
  const workspace = {
    workspaceId: 'ws-new',
    path: '/repo/new',
    title: '新会话工作区',
    sessionIds: ['session-new'],
    createdAt: '',
    updatedAt: '',
  }
  const useWorkspaces = selector => selector({
    items: [workspace], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  })
  let sessionsSnapshot = { byId: { 'session-new': { id: 'session-new', blank: true } } }
  const sessionListeners = new Set()
  const useSessions = selector => React.useSyncExternalStore(
    callback => {
      sessionListeners.add(callback)
      return () => { sessionListeners.delete(callback) }
    },
    () => selector(sessionsSnapshot),
    () => selector(sessionsSnapshot),
  )

  // Cross-subtest bindings: the entry moves and the panel stays open between cases.
  let button, popover, input, setter, root, scopeButtons
  await t.test('空白新会话把入口挂在右上角并显示工作区计数', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    root = ReactDOMClient.createRoot(host)
    await act(async () => {
      root.render(React.createElement(hero, { sessionId: 'session-new', useWorkspaces, useSessions }))
    })

    assert.equal(host.innerHTML, '',
      'the hero seat only captures context; the visible entry stays the single header button')

    button = document.querySelector('.dsh-an-headerBtn')
    assert.ok(button, 'the blank new session must show the notes entry')
    const corner = document.querySelector('[class*="_headerCorner"]')
    assert.ok(button.parentElement === corner, 'the entry uses the header corner when there are no utilities')
    assert.ok(corner.firstElementChild === button, 'the host right-sidebar button stays rightmost')
    assert.equal(button.dataset.anchor, 'corner')
    assert.equal(button.dataset.scope, 'workspace')
    assert.equal(button.querySelector('.dsh-an-headerCount').textContent, '1',
      'the corner entry counts the workspace notes')
  })

  await t.test('空白会话可切换筛选、在仅工作区与未绑定间切换并降级已有会话绑定', async () => {
    await act(async () => { button.click() })
    popover = document.querySelector('.dsh-an-popover')
    assert.ok(popover, 'the corner entry opens the panel')
    const composerToggle = popover.querySelector('form .dsh-an-bindingToggle')
    const composerWsPicker = () => popover.querySelector('form .dsh-an-workspacePickerBtn')
    const rowBinding = popover.querySelector('.dsh-an-row .dsh-an-sessionBinding')
    assert.equal(composerToggle.disabled, false)
    assert.equal(composerToggle.dataset.binding, 'workspace')
    assert.ok(composerWsPicker())
    assert.equal(rowBinding.disabled, false)
    assert.equal(rowBinding.dataset.binding, 'workspace')
    const composerTools = [...composerToggle.closest('.dsh-an-composerTools').children]
    const bindingContainer = composerToggle.closest('.dsh-an-composerBinding')
    const attachButton = composerTools.find(node => node.classList.contains('dsh-an-attachBtn'))
    assert.ok(attachButton, 'the composer keeps its attachment button')
    assert.ok(composerTools.indexOf(bindingContainer) < composerTools.indexOf(attachButton),
      'the binding control precedes the attachment button')
    // Blank workspace composer toggles between workspace and none (never offers session).
    await act(async () => { composerToggle.click() })
    assert.equal(composerToggle.dataset.binding, 'none')
    assert.ok(!composerWsPicker(), 'unassigned state shows no workspace dropdown')
    await act(async () => { composerToggle.click() })
    assert.equal(composerToggle.dataset.binding, 'workspace')
    assert.ok(composerWsPicker())
    assert.ok(browserWorkspaceItems(window, 'ws-new').every(item => item.linkedSessionId === undefined))
    scopeButtons = () => [...popover.querySelectorAll('.dsh-an-scopeBtn')]
    assert.deepEqual(scopeButtons().map(node => node.dataset.scopeMode), ['global', 'workspace'])
    assert.equal(scopeButtons()[1].querySelector('.dsh-an-scopeName').textContent, '新会话工作区')
    assert.equal(scopeButtons()[1].getAttribute('aria-pressed'), 'true',
      'a bound blank session opens on the workspace list')
    await act(async () => { scopeButtons()[0].click() })
    assert.equal(scopeButtons()[0].getAttribute('aria-pressed'), 'true')

    input = popover.querySelector('.dsh-an-input')
    setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    await act(async () => {
      setter.call(input, '新会话里记一条')
      input.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await act(async () => { popover.querySelector('.dsh-an-addBtn').click() })
    const workspaceStore = JSON.parse(window.localStorage.getItem('dsh.sideby-note.workspaces'))
    assert.ok(
      workspaceStore.workspaces['ws-new'].items.some(item => item.text === '新会话里记一条' && item.linkedSessionId === undefined),
      'a note written before the first turn lands in the workspace list',
    )

    // Simulate links created from an existing session in another tab.
    const workspaceNotes = workspaceStore.workspaces['ws-new'].items
    for (const note of workspaceNotes) note.linkedSessionId = 'session-existing'
    await act(async () => {
      const key = 'dsh.sideby-note.workspaces'
      window.localStorage.setItem(key, JSON.stringify(workspaceStore))
      window.dispatchEvent(new window.StorageEvent('storage', { key }))
    })
    const rows = () => [...popover.querySelectorAll('.dsh-an-row')]
    const rowFor = text => rows().find(row => row.querySelector('.dsh-an-text').textContent === text)
    const unlinkRow = rowFor('新会话前的事项').querySelector('.dsh-an-sessionBinding')
    assert.equal(unlinkRow.dataset.binding, 'session')
    assert.equal(unlinkRow.disabled, false)
    unlinkRow.focus()
    await act(async () => { unlinkRow.click() })
    await act(async () => { popover.querySelector('[role="menuitem"][data-menu-id="ws:ws-new"]').click() })
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)) })
    const unlinkedRow = browserWorkspaceItems(window, 'ws-new').find(item => item.id === 'seed-new')
    assert.equal(unlinkedRow.linkedSessionId, undefined)
    assert.equal(unlinkedRow.text, '新会话前的事项')
    assert.equal(rowFor(unlinkedRow.text).querySelector('.dsh-an-sessionBinding').disabled, false)
    assert.equal(rowFor(unlinkedRow.text).querySelector('.dsh-an-sessionBinding').dataset.binding, 'workspace')
    assert.ok(document.activeElement === rowFor(unlinkedRow.text).querySelector('.dsh-an-sessionBinding'))

    const recalledRow = rowFor('新会话里记一条')
    await pressRowButton(act, recalledRow, '退回')
    assert.equal(input.value, '新会话里记一条')
    assert.equal(composerToggle.dataset.binding, 'session')
    assert.ok(!composerWsPicker(), 'session-linked state hides workspace dropdown')
    assert.equal(composerToggle.disabled, false)
    composerToggle.focus()
    await act(async () => { composerToggle.click() })
    assert.ok(document.activeElement === composerToggle)
    assert.equal(input.value, '新会话里记一条')
    assert.equal(composerToggle.dataset.binding, 'workspace')
    assert.ok(composerWsPicker())
    assert.equal(composerToggle.disabled, false)
    await act(async () => { popover.querySelector('.dsh-an-addBtn').click() })
    assert.ok(browserWorkspaceItems(window, 'ws-new').some(item => item.text === '新会话里记一条' && item.linkedSessionId === undefined),
      'the recalled draft saves without its previous link')
  })

  await t.test('首轮对话后入口迁移并保留筛选', async () => {
    // The panel stays open and the header entry moves to the utilities row.
    const utilities = document.createElement('div')
    utilities.className = '_headerUtilities'
    document.body.appendChild(utilities)
    await act(async () => {
      sessionsSnapshot = { byId: { 'session-new': { id: 'session-new', blank: false } } }
      for (const listener of [...sessionListeners]) listener()
      root.render(React.createElement(hero, { sessionId: 'session-new', useWorkspaces, useSessions }))
    })

    assert.ok(document.querySelector('.dsh-an-popover'), 'the open panel survives the first turn')
    button = document.querySelector('._headerUtilities > .dsh-an-headerBtn')
    assert.ok(button, 'the entry moves into the conversation utilities row once the session starts')
    assert.ok(!document.querySelector('._headerCorner > .dsh-an-headerBtn'))
    assert.equal(button.dataset.anchor, 'utilities')
    const composerToggle = popover.querySelector('form .dsh-an-bindingToggle')
    assert.equal(composerToggle.disabled, false)
    assert.equal(composerToggle.dataset.binding, 'workspace', 'manual drafts default to workspace-only after the first turn')
    await act(async () => { composerToggle.click() })
    assert.equal(composerToggle.dataset.binding, 'session', 'session link is one click away after the first turn')
    await act(async () => { composerToggle.click() })
    assert.equal(composerToggle.dataset.binding, 'none')
    await act(async () => { composerToggle.click() })
    assert.equal(composerToggle.dataset.binding, 'workspace')
    assert.equal(popover.querySelector('.dsh-an-row .dsh-an-sessionBinding').disabled, false)
    assert.deepEqual(scopeButtons().map(node => node.dataset.scopeMode), ['global', 'workspace'])
    assert.equal(scopeButtons()[1].querySelector('.dsh-an-scopeName').textContent, '新会话工作区')
    assert.equal(scopeButtons()[0].getAttribute('aria-pressed'), 'true', 'Global stays selected across the first turn')
    await act(async () => {
      setter.call(input, '会话开始后的事项')
      input.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await act(async () => { popover.querySelector('.dsh-an-addBtn').click() })
    assert.ok(browserWorkspaceItems(window, 'ws-new').some(item => item.text === '会话开始后的事项' && item.linkedSessionId === undefined),
      'manual notes still go to the workspace without session lock after the first turn')
    assert.equal(JSON.parse(window.localStorage.getItem('dsh.sideby-note')).sessions['session-new'], undefined)
  })

  await act(async () => { popover.querySelector('.dsh-an-popClose').click() })
  await act(async () => { root.unmount() })
  await dispose()
})

test('handing notes to chat joins them on new lines, without a prefix or list marker', async t => {
  const { window, document, React, act, loaded, ctx, registered, roots, dispose } = await loadBundleForTest(t, {
    html: '<!doctype html><html><body>' +
      '<div class="_headerUtilities"></div>' +
      '<div data-conversation-session="session-1"><textarea data-composer-input></textarea></div>' +
    '</body></html>',
    prepare: win => {
      win.localStorage.setItem('dsh.sideby-note', JSON.stringify({
        version: 1,
        sessions: {
          'session-1': {
            items: ['Alpha', 'Beta', 'Gamma', 'Delta'].map((text, index) => ({
              id: `seed-${index}`, text, done: false, createdAt: index + 1, updatedAt: index + 1,
            })),
          },
        },
      }))
    },
  })
  const exported = loaded.plugin
  const locale = ctx.locale
  await act(async () => { exported.apply(ctx) })

  const capture = captureWithFrame(React, registered)
  const workspace = {
    workspaceId: 'ws-1',
    path: '/repo',
    title: '工作区',
    sessionIds: ['session-1'],
    createdAt: '',
    updatedAt: '',
  }
  const useWorkspaces = selector => selector({ items: [workspace], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null })

  await roots.mountAsync(React.createElement(capture, { sessionId: 'session-1', useWorkspaces }))
  const header = document.querySelector('.dsh-an-headerBtn')
  await act(async () => { header.click() })
  const popover = document.querySelector('.dsh-an-popover')
  assert.ok(popover, 'the notes panel must open')

  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
  const composer = document.querySelector('[data-composer-input]')
  const setComposer = async text => {
    await act(async () => {
      setter.call(composer, text)
      composer.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }
  const insert = async text => {
    const row = [...popover.querySelectorAll('.dsh-an-row')]
      .find(node => node.querySelector('.dsh-an-text')?.textContent === text)
    assert.ok(row, `missing note ${text}`)
    await act(async () => { row.querySelector('.dsh-an-insert').click() })
    return composer.value
  }

  await t.test('面板文案跟随当前语言且递入保留原文', async () => {
    assert.equal(popover.querySelector('.dsh-an-popTitle').textContent, '边记部')
    assert.equal(popover.querySelector('.dsh-an-input').placeholder, '关于工作区...')
    const resizeHandle = popover.querySelector('.dsh-an-resizeHandle')
    assert.equal(resizeHandle.getAttribute('aria-label'), '调整边记部大小')
    await act(async () => { locale.setLocale('en') })
    assert.equal(popover.querySelector('.dsh-an-popTitle').textContent, 'Sideby Note')
    assert.equal(popover.querySelector('.dsh-an-input').placeholder, 'About 工作区...')
    assert.equal(resizeHandle.getAttribute('aria-label'), 'Resize Sideby Note')
    assert.equal(await insert('Alpha'), 'Alpha')
  })

  await t.test('第二条便笺另起一行追加', async () => {
    assert.equal(await insert('Beta'), 'Alpha\nBeta')
  })

  await t.test('递入保留会话现有草稿', async () => {
    await setComposer('已经写好的内容')
    assert.equal(await insert('Gamma'), '已经写好的内容\nGamma')
  })

  await t.test('草稿末尾已有换行时直接追加', async () => {
    await setComposer('上一行\n')
    assert.equal(await insert('Delta'), '上一行\nDelta')
  })

  await act(async () => { popover.querySelector('.dsh-an-popClose').click() })
  await dispose()
})

test('a damaged note store is set aside before anything overwrites it', async t => {
  // Half-written JSON is what a crashed tab or a hand-edited store looks like.
  const BROKEN = '{"version":1,"sessions":{"session-1":{"items":['
  const { window, document, React, act, loaded, ctx, registered, roots, dispose } = await loadBundleForTest(t, {
    html: '<!doctype html><html><body><div class="_headerUtilities"></div><div data-conversation-session="session-1"><textarea data-composer-input></textarea></div></body></html>',
    prepare: win => { win.localStorage.setItem('dsh.sideby-note', BROKEN) },
  })
  const exported = loaded.plugin
  await act(async () => { exported.apply(ctx) })

  const capture = captureWithFrame(React, registered)
  await roots.mountAsync(React.createElement(capture, { sessionId: 'session-1' }))

  let button, popover
  await t.test('损坏的存储先备份再继续', async () => {
    button = document.querySelector('.dsh-an-headerBtn')
    await act(async () => { button.click() })
    popover = document.querySelector('.dsh-an-popover')
    assert.ok(popover, 'a damaged store must not stop the panel from opening')
    // The raw payload is parked beside the live key before the empty store
    // takes its place, so nothing is lost by the next write.
    const backup = JSON.parse(window.localStorage.getItem('dsh.sideby-note.corrupt'))
    assert.equal(backup.raw, BROKEN, 'the unreadable payload must be kept verbatim')
    assert.ok(Number.isFinite(backup.at), 'the backup carries when it was taken')

    const field = popover.querySelector('.dsh-an-input')
    field.focus()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
      setter.call(field, '损坏后新记的一条')
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    await act(async () => { popover.querySelector('.dsh-an-addBtn').click() })
    assert.equal(browserWorkspaceItems(window).length, 1, 'the store recovers and accepts new notes')
    assert.equal(JSON.parse(window.localStorage.getItem('dsh.sideby-note.corrupt')).raw, BROKEN,
      'writing again must not overwrite the backup')
  })

  await dispose()
})

test('two tabs writing at once keep both sets of notes', async t => {
  const note = (id, text, createdAt, updatedAt = createdAt) => ({ id, text, done: false, createdAt, updatedAt })
  const { window, document, React, act, loaded, ctx, registered, roots, dispose } = await loadBundleForTest(t, {
    html: '<!doctype html><html><body><div class="_headerUtilities"></div><div data-conversation-session="session-1"><textarea data-composer-input></textarea></div></body></html>',
    prepare: win => {
      win.localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
        version: 1,
        workspaces: { [UNASSIGNED]: { workspaceId: UNASSIGNED, updatedAt: 2, items: [note('b', '乙', 2), note('a', '甲', 1)] } },
      }))
    },
  })
  const exported = loaded.plugin
  await act(async () => { exported.apply(ctx) })

  const capture = captureWithFrame(React, registered)
  await roots.mountAsync(React.createElement(capture, { sessionId: 'session-1' }))

  const button = document.querySelector('.dsh-an-headerBtn')
  await act(async () => { button.click() })
  const popover = document.querySelector('.dsh-an-popover')

  // Another tab writes without this one seeing the storage event: the panel
  // still renders its own last read, which is exactly the race to survive.
  const writeFromOtherTab = items => {
    window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify({
      version: 1,
      workspaces: { [UNASSIGNED]: { workspaceId: UNASSIGNED, updatedAt: Date.now(), items } },
    }))
  }
  const storedItems = () => browserWorkspaceItems(window)
  const typeInto = async (node, text) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
      setter.call(node, text)
      node.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }

  await t.test('另一个标签页新增的便笺不会被覆盖', async () => {
    writeFromOtherTab([note('c', '另一标签页记的', 3), note('b', '乙', 2), note('a', '甲', 1)])
    await typeInto(popover.querySelector('.dsh-an-input'), '这一页记的')
    await act(async () => { popover.querySelector('.dsh-an-addBtn').click() })
    const texts = storedItems().map(item => item.text)
    assert.ok(texts.includes('另一标签页记的'), 'the other tab’s note must survive this tab’s write')
    assert.ok(texts.includes('这一页记的'), 'this tab’s note must be stored')
    assert.equal(storedItems().length, 4)
  })

  await t.test('同一条目两端并发修改取较新版本', async () => {
    const ahead = note('a', '另一标签页改过', 1, Date.now() + 60000)
    writeFromOtherTab([note('c', '另一标签页记的', 3), note('b', '乙', 2), ahead])
    const row = [...popover.querySelectorAll('.dsh-an-row')]
      .find(node => node.querySelector('.dsh-an-text')?.textContent === '甲')
    await act(async () => { row.querySelector('.dsh-an-insert').click() })
    const kept = storedItems().find(item => item.id === 'a')
    assert.equal(kept.text, '另一标签页改过', 'the later edit wins, even when it came from the other tab')
    assert.equal(kept.done, false)
    assert.equal(document.querySelector('[data-composer-input]').value, '', 'stale content never reaches the draft')
    assert.ok(popover.textContent.includes('另一标签页改过'), 'the panel renders what was actually stored')
  })

  await t.test('本页删除不会被并发写入复活', async () => {
    writeFromOtherTab([note('d', '并发新增', 4), ...storedItems()])
    const row = [...popover.querySelectorAll('.dsh-an-row')]
      .find(node => node.querySelector('.dsh-an-text')?.textContent === '乙')
    await pressRowButton(act, row, '退回')
    assert.equal(popover.querySelector('.dsh-an-input').value, '乙')
    const ids = storedItems().map(item => item.id)
    assert.ok(!ids.includes('b'), 'the note deleted here stays deleted')
    assert.ok(ids.includes('d'), 'the note added elsewhere is kept')
  })

  await dispose()
})

test('note text rules', async t => {
  const React = await import('react')
  const { window, document, act, loaded, ctx, registered, roots, dispose } = await loadBundleForTest(t, {
    html: '<!doctype html><html><body><div class="_headerUtilities"></div><div data-conversation-session="session-1"><textarea data-composer-input></textarea></div></body></html>',
    primitives: {
      ...menuPrimitives(React),
      Toast: ({ text, tone }) => React.createElement('span', { 'data-test-toast': tone ?? 'warning' }, text),
    },
  })
  const exported = loaded.plugin
  await act(async () => { exported.apply(ctx) })

  const capture = captureWithFrame(React, registered)
  await roots.mountAsync(React.createElement(capture, { sessionId: 'session-1' }))

  const button = document.querySelector('.dsh-an-headerBtn')
  await act(async () => { button.click() })
  const popover = document.querySelector('.dsh-an-popover')
  const field = popover.querySelector('.dsh-an-input')
  const addButton = popover.querySelector('.dsh-an-addBtn')

  const type = async text => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
      setter.call(field, text)
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }
  const storedItems = () => browserWorkspaceItems(window)

  await t.test('纯空白文本不产生记录', async () => {
    await type('   \n\t  ')
    assert.equal(addButton.disabled, true, 'whitespace alone cannot be submitted')
    await act(async () => { addButton.click() })
    assert.equal(storedItems().length, 0, 'a rejected submit writes nothing')
  })

  await t.test('超出 budget 时先提示，未改动再提交一次就完整保存', async () => {
    const notice = () => document.querySelector('[data-test-toast="warning"]')?.textContent
    const pressEnter = (init = {}) => act(async () => {
      field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }))
    })
    assert.equal(field.getAttribute('maxlength'), null, 'the textarea itself does not block long input')
    // Wide and narrow text reach the budget at different lengths.
    for (const exact of ['边'.repeat(280), 'n'.repeat(560)]) {
      await type(`  ${exact}\n`)
      await pressEnter()
      assert.equal(storedItems()[0].text, exact, 'text within the budget is saved at once')
      assert.equal(notice(), undefined)
    }

    const over = '长'.repeat(281)
    await type(over)
    assert.equal(field.value, over)
    assert.equal(JSON.parse(window.localStorage.getItem('dsh.sideby-note.drafts')).add, over)
    assert.equal(addButton.disabled, false)
    await pressEnter()
    assert.equal(notice(), '这条便笺有点长，再按一次回车就保存')
    assert.equal(storedItems().length, 2, 'the first Enter only asks')
    assert.equal(field.value, over)
    await pressEnter({ repeat: true })
    assert.equal(storedItems().length, 2, 'a held Enter is not an answer')

    const longer = `${over}，还有后续`
    await type(longer)
    await pressEnter()
    assert.equal(storedItems().length, 2, 'an edited draft is asked about again')
    await act(async () => { addButton.click() })
    assert.equal(storedItems().length, 3, 'the button answers as well as Enter')
    assert.equal(storedItems()[0].text, longer)
    assert.equal(notice(), undefined, 'the notice does not outlast the save')
    assert.equal(field.value, '')

    await type(longer)
    await pressEnter()
    assert.equal(storedItems().length, 3, 'an earlier answer does not cover the next note')
    await type('')

    const store = JSON.parse(window.localStorage.getItem(WORKSPACE_KEY))
    store.workspaces[UNASSIGNED].items.unshift({
      id: 'stored-long', text: '超'.repeat(3000), done: false, createdAt: 9, updatedAt: 9,
    })
    window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify(store))
    await act(async () => {
      window.dispatchEvent(new window.StorageEvent('storage', { key: WORKSPACE_KEY }))
    })
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 60)) })
    const stored = [...popover.querySelectorAll('.dsh-an-text')].find(node => node.textContent.startsWith('超'))
    assert.equal(stored?.textContent.length, 3000, 'a long stored note is shown in full')
  })

  await dispose()
})

test('录入区内按钮聚焦时按 Enter 直接提交草稿，菜单与录入区外保持常规键位', async t => {
  const draftKey = 'dsh.sideby-note.drafts'
  const props = {
    useWorkspaces: select => select({
      phase: 'ready',
      items: [
        { workspaceId: 'ws-1', title: '工作区一', sessionIds: ['session-1'] },
        { workspaceId: 'ws-2', title: '工作区二', sessionIds: [] },
      ],
    }),
  }
  const app = await bootBundle(t, { props })
  const { window, document, act } = app
  const press = (target, key, init = {}) => {
    const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    target.dispatchEvent(event)
    return event
  }
  const typeInto = async (field, text) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, text)
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }
  const mouseDown = target => {
    const event = new window.MouseEvent('mousedown', { bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event
  }

  let popover = await app.open()
  let field = popover.querySelector('.dsh-an-input')
  const toggleBtn = popover.querySelector('form .dsh-an-bindingToggle')
  const attachBtn = popover.querySelector('form .dsh-an-attachBtn')
  const addBtn = popover.querySelector('form .dsh-an-addBtn')
  assert.equal(mouseDown(toggleBtn).defaultPrevented, true, 'clicking binding toggle keeps textarea focus')
  assert.equal(mouseDown(attachBtn).defaultPrevented, true, 'clicking attach button keeps textarea focus')

  assert.equal(toggleBtn.dataset.binding, 'workspace')
  await typeInto(field, '按钮聚焦回车提交')
  assert.equal(mouseDown(addBtn).defaultPrevented, true, 'clicking submit button keeps textarea focus')
  let event
  await act(async () => {
    toggleBtn.focus()
    event = press(toggleBtn, 'Enter')
  })
  assert.equal(event.defaultPrevented, true, 'Enter on a composer button must not activate it')
  assert.equal(toggleBtn.dataset.binding, 'workspace', 'binding level stays unchanged')
  assert.equal(field.value, '')
  assert.equal(browserWorkspaceItems(window, 'ws-1')[0].text, '按钮聚焦回车提交')

  await act(async () => {
    toggleBtn.focus()
    assert.equal(press(toggleBtn, 'Enter').defaultPrevented, true, 'empty Enter still suppresses button activation')
    assert.equal(press(toggleBtn, 'Enter', { shiftKey: true }).defaultPrevented, true, 'Shift+Enter on a button does not activate it')
  })
  assert.equal(toggleBtn.dataset.binding, 'workspace')
  assert.equal(browserWorkspaceItems(window, 'ws-1').length, 1)

  await typeInto(field, '范围按钮不提交')
  const scopeBtn = popover.querySelector('.dsh-an-scopeBtn')
  await act(async () => {
    scopeBtn.focus()
    event = press(scopeBtn, 'Enter')
  })
  assert.equal(event.defaultPrevented, false, 'controls outside the composer keep normal Enter behavior')
  assert.equal(field.value, '范围按钮不提交')
  assert.equal(browserWorkspaceItems(window, 'ws-1').length, 1)

  await app.dispose()

  const withPinnedDraft = async (text, run) => {
    const pinnedApp = await bootBundle(t, {
      props,
      prepare: win => win.localStorage.setItem(draftKey, JSON.stringify({
        version: 1, add: text, workspaceId: 'ws-2', linkedSessionId: null,
      })),
    })
    const pressPinned = (target, key, init = {}) => {
      const ev = new pinnedApp.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
      target.dispatchEvent(ev)
      return ev
    }
    const pinnedPopover = await pinnedApp.open()
    const pinnedField = pinnedPopover.querySelector('.dsh-an-input')
    const pickerBtn = pinnedPopover.querySelector('form .dsh-an-workspacePickerBtn')
    try {
      await run({ app: pinnedApp, popover: pinnedPopover, field: pinnedField, pickerBtn, press: pressPinned })
    } finally {
      await pinnedApp.dispose()
    }
  }

  await withPinnedDraft('跨区草稿回车提交', async ({ app: a, popover: p, field: f, pickerBtn, press: pr }) => {
    assert.equal(pickerBtn.getAttribute('aria-expanded'), 'false')
    let ev
    await a.act(async () => {
      pickerBtn.focus()
      ev = pr(pickerBtn, 'Enter')
    })
    assert.equal(ev.defaultPrevented, true, 'Enter on closed draft picker submits instead of opening the menu')
    assert.ok(!p.querySelector('[role="menu"]'))
    assert.equal(f.value, '')
    assert.equal(browserWorkspaceItems(a.window, 'ws-2')[0].text, '跨区草稿回车提交')
  })

  await withPinnedDraft('菜单展开不提交', async ({ app: a, popover: p, field: f, pickerBtn, press: pr }) => {
    await a.act(async () => { pickerBtn.click() })
    assert.equal(pickerBtn.getAttribute('aria-expanded'), 'true')
    const menuItem = p.querySelector('[role="menuitem"]')
    assert.ok(menuItem)
    await a.act(async () => {
      pickerBtn.focus()
      assert.equal(pr(pickerBtn, 'Enter').defaultPrevented, false, 'Enter on open popup trigger stays with the trigger')
      menuItem.focus()
      assert.equal(pr(menuItem, 'Enter').defaultPrevented, false, 'Enter inside open menu stays with the menu')
    })
    assert.equal(f.value, '菜单展开不提交')
    assert.equal(browserWorkspaceItems(a.window, 'ws-2').length, 0)
    assert.ok(a.document.querySelector('[role="menu"]'))
  })
})
