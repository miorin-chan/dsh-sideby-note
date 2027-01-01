import assert from 'node:assert/strict'
import test from 'node:test'
import { bootBundle } from './testkit/bundle.mts'

const key = 'dsh.sideby-note.drafts'

function makeGlossary(matches = () => undefined) {
  const calls = []
  const subscribers = new Set()
  return {
    calls,
    notify() { for (const fn of [...subscribers]) fn() },
    service: {
      subscribe(fn) { subscribers.add(fn); return () => { subscribers.delete(fn) } },
      match(query) {
        calls.push(query)
        return matches(query)
      },
    },
  }
}

test('glossary service receives actual note owner, supports over-long drafts, pauses on IME, and resets across sessions', async t => {
  const stored = { version: 1, add: 'x'.repeat(281) + ' github ', linkedSessionId: null, workspaceId: 'target' }
  const glossary = makeGlossary(({ text }) => {
    const start = text.indexOf('github')
    if (start < 0) return undefined
    return {
      version: 'v1',
      label: '术语校对',
      patches: [{ start, end: start + 6, to: 'GitHub', preselect: true, source: 'base' }],
      sourceTitle: s => `术语校对 · ${s}`,
    }
  })
  const props = {
    useWorkspaces: select => select({ phase: 'ready', items: [
      { workspaceId: 'active', title: 'Active', sessionIds: ['session-1', 'session-2'] },
      { workspaceId: 'target', title: 'Notes', sessionIds: [] },
    ] }),
  }
  const app = await bootBundle(t, {
    props,
    services: { miorinDraftGlossary: glossary.service },
    prepare: window => window.localStorage.setItem(key, JSON.stringify(stored)),
  })
  const panel = await app.open()
  const field = panel.querySelector('.dsh-an-input')
  await app.settle(220)
  assert.ok(glossary.calls.length > 0)
  assert.equal(glossary.calls.at(-1).workspaceId, 'target')
  const trigger = panel.querySelector('[data-voice-action="glossary"]')
  assert.ok(trigger, 'proactive glossary trigger appears without speech service')
  await app.act(async () => { trigger.click() })
  assert.ok(field.value.endsWith(' GitHub '))
  assert.deepEqual(JSON.parse(app.window.localStorage.getItem(key)), { ...stored, add: field.value })

  // Switching to IME composition suppresses glossary matching until composition ends.
  const beforeIme = glossary.calls.length
  await app.act(async () => {
    field.dispatchEvent(new app.window.CompositionEvent('compositionstart', { bubbles: true }))
  })
  await app.settle(220)
  assert.equal(glossary.calls.length, beforeIme)
  await app.act(async () => {
    field.dispatchEvent(new app.window.CompositionEvent('compositionend', { bubbles: true }))
    const setter = Object.getOwnPropertyDescriptor(app.window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(field, field.value + ' ')
    field.dispatchEvent(new app.window.Event('input', { bubbles: true }))
  })
  await app.settle(220)
  assert.ok(glossary.calls.length > beforeIme)

  // Session switch resets the active review state cleanly.
  await app.render({ ...props, sessionId: 'session-2' })
  await app.settle(220)
  assert.ok(!panel.querySelector('[data-voice-review]'))
})

test('global surface preserves pinned workspace owner', async t => {
  const stored = { version: 1, add: 'github', linkedSessionId: 'session-1', workspaceId: 'notes' }
  const glossary = makeGlossary()
  const app = await bootBundle(t, {
    services: { miorinDraftGlossary: glossary.service },
    prepare: win => win.localStorage.setItem(key, JSON.stringify(stored)),
  })
  const stage = app.document.createElement('div')
  app.document.body.append(stage)
  const main = app.registered.find(entry => entry.meta.name === 'main').component
  const root = app.ReactDOMClient.createRoot(stage)
  try {
    await app.act(async () => root.render(app.React.createElement(main, {})))
    await app.settle(220)
    assert.equal(glossary.calls.at(-1)?.workspaceId, 'notes')
  } finally {
    await app.act(async () => root.unmount())
  }
})

test('unassigned notes pass null workspaceId to glossary service', async t => {
  const unassignedStored = { version: 1, add: 'github', linkedSessionId: null, workspaceId: 'sideby-note:unassigned' }
  const unassignedGlossary = makeGlossary()
  const app = await bootBundle(t, {
    services: { miorinDraftGlossary: unassignedGlossary.service },
    prepare: win => win.localStorage.setItem(key, JSON.stringify(unassignedStored)),
  })
  await app.open()
  await app.settle(220)
  assert.equal(unassignedGlossary.calls.at(-1)?.workspaceId, null)
})

test('overlay edits toggle on Enter/Space without submitting, Escape closes only the overlay, and Enter on textarea saves', async t => {
  const stored = { version: 1, add: 'github 和米奥林', workspaceId: 'sideby-note:unassigned', linkedSessionId: null }
  const glossary = makeGlossary(({ text }) => {
    const patches = []
    const gh = text.indexOf('github')
    if (gh >= 0) patches.push({ start: gh, end: gh + 6, to: 'GitHub', preselect: true, source: 'base' })
    const mi = text.indexOf('米奥林')
    if (mi >= 0) patches.push({ start: mi, end: mi + 3, to: 'Miorin', preselect: false, source: 'global' })
    return patches.length ? { version: 'v1', label: '术语校对', patches, sourceTitle: s => `术语校对 · ${s}` } : undefined
  })
  const app = await bootBundle(t, {
    services: { miorinDraftGlossary: glossary.service },
    prepare: win => win.localStorage.setItem(key, JSON.stringify(stored)),
  })
  const panel = await app.open()
  const field = panel.querySelector('.dsh-an-input')
  const press = (target, keyName, init = {}) => target.dispatchEvent(new app.window.KeyboardEvent('keydown', {
    key: keyName, cancelable: true, bubbles: true, ...init,
  }))
  await app.settle(220)
  const trigger = panel.querySelector('[data-voice-action="glossary"]')
  assert.ok(trigger)
  await app.act(async () => { trigger.click() })
  assert.equal(field.value, 'GitHub 和米奥林')
  const edits = panel.querySelectorAll('[data-voice-edit]')
  assert.equal(edits.length, 2)
  assert.equal(edits[0].getAttribute('aria-pressed'), 'true')
  assert.equal(edits[1].getAttribute('aria-pressed'), 'false')

  // Pressing Space on a focused edit toggles it without submitting the note.
  await app.act(async () => { press(edits[1], ' ') })
  assert.equal(field.value, 'GitHub 和Miorin')
  assert.ok(!panel.querySelector('.dsh-an-text'))
  await app.act(async () => { press(edits[1], ' ') })
  assert.equal(field.value, 'GitHub 和米奥林')
  assert.ok(!panel.querySelector('.dsh-an-text'))

  // Escape closes only the review overlay and keeps the floating popover open with the displayed draft.
  await app.act(async () => { press(edits[1], 'Escape') })
  assert.ok(panel.isConnected)
  assert.ok(!panel.querySelector('[data-voice-review]'))
  assert.equal(field.value, 'GitHub 和米奥林')
  assert.ok(panel.querySelector('[data-voice-action="compare"]'))

  // Pressing Enter submits the visible draft immediately.
  await app.act(async () => { press(field, 'Enter') })
  assert.equal(field.value, '')
  assert.equal(panel.querySelector('.dsh-an-text')?.textContent, 'GitHub 和米奥林')
})
