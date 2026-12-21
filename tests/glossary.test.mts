import assert from 'node:assert/strict'
import test from 'node:test'
import { bootBundle } from './testkit/bundle.mts'

test('glossary edits use the actual note owner, allow over-long drafts, and reject stale or detached requests without speech', async t => {
  const stored = { version: 1, add: ' github ', linkedSessionId: null, workspaceId: 'target' }
  const key = 'dsh.aside-note.drafts'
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
  assert.equal(panel.querySelector('[data-voice-action]'), null)
  const original = current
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
  await app.render({ ...props, sessionId: 'session-2' })
  assert.equal(original.read(), undefined)
  assert.equal(original.replace(' GitHub ', 'wrong'), false)
  assert.equal(field.value, ' GitHub ')
  await app.dispose()
})
