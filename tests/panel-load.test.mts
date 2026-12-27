/**
 * The panel lives in `client.panel.js`, which the page loads when the panel is first shown.
 * Everything else must work from the startup file alone, and a load that fails or comes too late
 * must leave the page usable.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { bootBundle, panelFade } from './testkit/bundle.mts'

const PANEL = 'client.panel.js'
const missing = new URL('./missing/client.panel.js', import.meta.url)
/** Compare elements without `assert.equal`, which prints the whole DOM when they differ. */
const same = (actual, expected, message) => assert.ok(actual === expected, message)
const press = (app, key) => app.act(async () => {
  app.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
})

test('the panel brings its file, texts and styles when it is first opened, and stopping takes them back', async t => {
  const app = await bootBundle(t)
  const sheets = () => [...app.document.querySelectorAll('style[data-dsh-plugin="dsh-sideby-note"]')].map(sheet => sheet.textContent)
  const hasTexts = () => app.ctx.locale.hasNamespace('dsh-sideby-note.panel')
  assert.deepEqual(app.loadedChunks, [])
  assert.equal(hasTexts(), false)
  assert.equal(sheets().length, 1)
  assert.match(sheets()[0], /\.dsh-an-headerBtn\{/)
  assert.doesNotMatch(sheets()[0], /\.dsh-an-row\{/, "the panel's styles wait for the panel")

  const panel = await app.open()
  same(app.document.activeElement, panel.querySelector('.dsh-an-input'), 'the panel takes the focus')
  assert.equal(panel.querySelector('.dsh-an-input').placeholder, '随手记一条')
  assert.match(sheets()[1], /\.dsh-an-row\{/)
  assert.equal(hasTexts(), true)

  await press(app, 'Escape')
  await app.open()
  assert.deepEqual(app.loadedChunks, [PANEL], 'reopening uses the loaded panel')

  await app.dispose()
  assert.equal(sheets().length, 0)
  assert.equal(hasTexts(), false)
})

test('a panel that cannot be loaded says so in its place, and loads on a second try', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const chunks = { [PANEL]: missing }
  const app = await bootBundle(t, { chunks, sharedTexts: { zh: { 'load.failed': '加载失败', retry: '重试' } } })
  const opener = app.button
  opener.focus()
  const frame = await app.open()
  assert.equal(warn.mock.callCount(), 1)
  assert.equal(frame.getAttribute('role'), 'dialog')
  assert.equal(frame.getAttribute('aria-label'), '边记部')
  assert.equal(frame.querySelector('[role="alert"]').textContent, '加载失败')
  same(app.document.activeElement, frame, 'typing must not reach the composer behind the panel')

  await press(app, 'Escape')
  same(app.document.querySelector('.dsh-an-popover'), null, 'Escape closes the frame')
  same(app.document.activeElement, opener, 'closing returns the focus, as it does for the panel')

  const again = await app.open()
  delete chunks[PANEL]
  const retry = [...again.querySelectorAll('button')].find(button => button.textContent === '重试')
  await app.act(async () => { retry.click() })
  const panel = app.document.querySelector('.dsh-an-popover')
  same(app.document.activeElement, panel.querySelector('.dsh-an-input'), 'the second try shows the panel')
})

test('a panel closed before it has loaded stays closed', async t => {
  const app = await bootBundle(t, { sharedTexts: { zh: { loading: '加载中…' } } })
  const composer = app.document.querySelector('[data-composer-input]')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  app.act(() => { app.button.click() })
  const frame = app.document.querySelector('.dsh-an-popoverWait')
  app.act(() => { t.mock.timers.tick(300) })
  assert.equal(frame.textContent, '加载中…')
  t.mock.timers.reset()

  panelFade(t, frame)
  app.act(() => { app.button.click() })
  same(app.document.querySelector('.dsh-an-popover'), null, 'there is nothing to fade out yet')
  composer.focus()
  await app.settle()
  assert.deepEqual(app.loadedChunks, [PANEL])
  same(app.document.querySelector('.dsh-an-popover'), null, 'the late panel does not show')
  same(app.document.activeElement, composer, 'the late panel does not take the focus')
})
