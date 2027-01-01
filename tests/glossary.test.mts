import assert from 'node:assert/strict'
import test from 'node:test'
import { bootBundle } from './testkit/bundle.mts'

const key = 'dsh.sideby-note.drafts'

test('glossary edits use the actual note owner, allow over-long drafts, and reject stale or detached requests without speech', async t => {
  const stored = { version: 1, add: ' github ', linkedSessionId: null, workspaceId: 'target' }
  let current
  const props = {
    useWorkspaces: select => select({ phase: 'ready', items: [
      { workspaceId: 'active', title: 'Active', sessionIds: ['session-1', 'session-2'] },
      { workspaceId: 'target', title: 'Notes', sessionIds: [] },
    ] }),
    renderFactorySlot(name, editor, options) {
      assert.equal(name, 'dsh-draft-glossary.review')
      assert.equal(options.fallback, null)
      current = editor
      return null
    },
  }
  const app = await bootBundle(t, {
    props, prepare: window => window.localStorage.setItem(key, JSON.stringify(stored)),
  })
  const panel = await app.open()
  const field = panel.querySelector('.dsh-an-input')
  assert.ok(panel.querySelector('[data-voice-action]') == null)
  const original = current
  assert.ok(original.editor() === field)
  assert.equal(original.workspaceId, 'target')
  assert.equal(original.read(), stored.add)
  assert.equal(original.replace('github', 'wrong'), false)
  const over = 'x'.repeat(281)
  await app.act(async () => { assert.equal(original.replace(stored.add, over), true) })
  assert.equal(field.value, over)
  assert.deepEqual(JSON.parse(app.window.localStorage.getItem(key)), { ...stored, add: over })
  await app.act(async () => { assert.equal(original.replace(over, ' GitHub '), true) })
  assert.equal(field.value, ' GitHub ')
  assert.deepEqual(JSON.parse(app.window.localStorage.getItem(key)), { ...stored, add: ' GitHub ' })
  assert.equal(original.replace(stored.add, 'wrong'), false)
  field.dispatchEvent(new app.window.CompositionEvent('compositionstart', { bubbles: true }))
  assert.equal(current.read(), undefined)
  assert.equal(current.replace(' GitHub ', 'wrong'), false)
  field.dispatchEvent(new app.window.CompositionEvent('compositionend', { bubbles: true }))
  await app.settle(20)
  assert.equal(current.read(), ' GitHub ')
  assert.equal(current.onReviewChange, original.onReviewChange)
  await app.act(async () => original.onReviewChange(true))
  await app.render({ ...props, sessionId: 'session-2' })
  assert.notEqual(current.contextId, original.contextId)
  assert.ok(!original.editor())
  assert.ok(current.editor() === field)
  assert.equal(original.read(), undefined)
  assert.equal(original.replace(' GitHub ', 'wrong'), false)
  await app.act(async () => original.onReviewChange(true))
  assert.ok(panel.querySelector('.dsh-an-addBtn:enabled'), 'a retired review cannot block the next one')
  assert.equal(field.value, ' GitHub ')
  await app.dispose()
  assert.ok(!current.editor())
})

test('the global view reviews its own textarea and preserves the pinned note destination', async t => {
  const stored = { version: 1, add: 'github', linkedSessionId: 'session-1', workspaceId: 'notes' }
  const app = await bootBundle(t, { prepare: win => win.localStorage.setItem(key, JSON.stringify(stored)) })
  const stage = app.document.createElement('div')
  app.document.body.append(stage)
  const main = app.registered.find(entry => entry.meta.name === 'main').component
  const root = app.ReactDOMClient.createRoot(stage)
  let current
  try {
    await app.act(async () => root.render(app.React.createElement(main, {
      renderFactorySlot(_, request) { current = request; return null },
    })))
    const field = stage.querySelector('.dsh-an-input')
    assert.ok(field && current.editor() === field)
    assert.equal(current.workspaceId, stored.workspaceId)
    await app.act(async () => { assert.equal(current.replace(stored.add, 'GitHub'), true) })
    assert.equal(field.value, 'GitHub')
    assert.deepEqual(JSON.parse(app.window.localStorage.getItem(key)), { ...stored, add: 'GitHub' })
  } finally {
    await app.act(async () => root.unmount())
  }
  assert.ok(!current.editor())
})

test('inline term controls keep their keys, block saving and restore the multiline editor on exit', async t => {
  const stored = { version: 1, add: 'github\napi', workspaceId: 'sideby-note:unassigned', linkedSessionId: null }
  let current, open = false
  const app = await bootBundle(t, {
    prepare: win => win.localStorage.setItem(key, JSON.stringify(stored)),
    props: {
      renderFactorySlot(_, request) {
        current = request
        const h = app.React.createElement
        return h(app.React.Fragment, null,
          h('button', { type: 'button', 'aria-controls': open ? 'review' : undefined, 'aria-expanded': open }),
          open && h('div', { id: 'review', 'data-term-review': '' }, h('button', { type: 'button' })))
      },
    },
  })
  const panel = await app.open()
  const field = panel.querySelector('.dsh-an-input')
  const trigger = panel.querySelector('.dsh-an-composerTools button[aria-expanded=false]:not([aria-haspopup])')
  const submit = panel.querySelector('.dsh-an-addBtn')
  const press = (target, key, init = {}) => target.dispatchEvent(new app.window.KeyboardEvent('keydown', {
    key, cancelable: true, bubbles: true, ...init,
  }))
  Object.defineProperty(field, 'scrollHeight', { get: () => open ? 0 : 60 })
  await app.act(async () => { open = true; current.onReviewChange(true) })
  const chip = panel.querySelector('[data-term-review] button')
  assert.ok(submit.disabled)
  await app.act(async () => {
    assert.ok(press(chip, 'Enter'))
    assert.ok(press(chip, ' '))
    assert.ok(press(trigger, 'Enter'))
    press(field, 'Enter', { ctrlKey: true })
    field.form.dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }))
    press(chip, 'Escape')
  })
  assert.ok(panel.isConnected)
  assert.ok(!panel.querySelector('.dsh-an-text'))
  assert.deepEqual(JSON.parse(app.window.localStorage.getItem(key)), stored)
  await app.act(async () => { assert.equal(current.replace(stored.add, 'GitHub\napi'), true) })
  await app.act(async () => { open = false; current.onReviewChange(false) })
  assert.ok(!submit.disabled)
  assert.ok(current.editor() === field)
  assert.equal(field.style.height, '62px')
  await app.act(async () => {
    assert.ok(press(trigger, ' '))
    assert.ok(!press(trigger, 'Enter'))
  })
  assert.equal(field.value, '')
  assert.equal(panel.querySelector('.dsh-an-text')?.textContent, 'GitHub\napi')
})
