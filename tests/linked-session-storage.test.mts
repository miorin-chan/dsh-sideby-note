import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { extname } from 'node:path'
import test, { type TestContext } from 'node:test'
import { JSDOM } from 'jsdom'

// Load the browser source without a generated client bundle.
const clientSource = new URL('../src/client/', import.meta.url).href
const resolver = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(clientSource) && /^\.{1,2}\//.test(specifier) && !extname(specifier)) {
      return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})
const { DRAFT_STORAGE_KEY, SESSION_STORAGE_KEY, WORKSPACE_STORAGE_KEY } = await import('../src/client/constants.ts')
const { clearDraft, readDraft, saveDraft, subscribeDraftAttachments } = await import('../src/client/storage/drafts.ts')
const { hydrateHost, setStorageMode, storageFailure } = await import('../src/client/storage/state.ts')
const { migrateWorkspaceNotes, moveWorkspaceNote, readVisibleNotes, readWorkspaceRecord, updateWorkspaceNotes } = await import('../src/client/storage/workspace.ts')
resolver.deregister()

function setup(t: TestContext) {
  const { window } = new JSDOM('', { url: 'https://example.test/' })
  Object.defineProperty(globalThis, 'window', { value: window, configurable: true })
  t.after(() => {
    window.close()
    Reflect.deleteProperty(globalThis, 'window')
  })
  return window.localStorage
}

const note = (id: string) => ({ id, text: id, done: false, createdAt: 1, updatedAt: 1 })

test('浏览器便笺会话关联在本地和宿主模式往返', async t => {
  const local = setup(t)
  const legacy = note('legacy')
  const attachment = { id: 'a'.repeat(64), name: 'ref.txt', type: 'text/plain', size: 5 }
  // The host schema serializes attachments after the timestamps, unlike the client normalizer.
  const linked = { ...note('linked'), attachments: [attachment], linkedSessionId: 'session:original' }
  setStorageMode('local')
  local.setItem(SESSION_STORAGE_KEY, JSON.stringify({ version: 1, sessions: { source: { items: [legacy, linked] } } }))
  await migrateWorkspaceNotes([{ workspaceId: 'w1', title: 'Workspace 1', sessionIds: ['source'] }])
  assert.deepEqual(readWorkspaceRecord('w1').items, [legacy, linked])
  assert.equal(readVisibleNotes(null).find(item => item.noteId === linked.id)?.linkedSessionId, linked.linkedSessionId)
  const updated = { ...linked, linkedSessionId: 'session:local' }
  assert.equal(await updateWorkspaceNotes('w1', () => [legacy, updated]), true)
  const localRaw = local.getItem(WORKSPACE_STORAGE_KEY)!
  assert.deepEqual(JSON.parse(localRaw).workspaces.w1.items, [legacy, updated])
  assert.deepEqual(readWorkspaceRecord('w1').items, [legacy, updated])

  const record = { updatedAt: 1, items: [legacy, linked], seededSessionIds: [] }
  hydrateHost({ sessions: {}, workspaces: { w1: record }, prefs: {} })
  setStorageMode('host')
  t.after(() => setStorageMode('local'))
  const broadcast = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel')!
  Object.defineProperty(globalThis, 'BroadcastChannel', { value: class { postMessage() {} }, configurable: true })
  t.after(() => Object.defineProperty(globalThis, 'BroadcastChannel', broadcast))
  const post = t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const { upserts, order } = JSON.parse(init.body)
    const items = new Map(record.items.map(item => [item.id, item]))
    for (const item of upserts) items.set(item.id, item)
    record.items = order.map(id => items.get(id))
    return Response.json({ ok: true, record })
  })
  assert.deepEqual(readWorkspaceRecord('w1').items, [legacy, linked])
  assert.equal(await updateWorkspaceNotes('w1', items => items), true)
  assert.equal(post.mock.callCount(), 0, 'different field order does not cause an upsert')

  const { linkedSessionId: _, ...unlinked } = linked
  const removed = await updateWorkspaceNotes('w1', () => [legacy, unlinked])
  assert.equal(removed, true, storageFailure()?.message)
  assert.equal(post.mock.callCount(), 1)
  assert.deepEqual(JSON.parse(post.mock.calls[0].arguments[1].body).upserts, [unlinked])
  assert.deepEqual(readWorkspaceRecord('w1').items, [legacy, unlinked])

  assert.equal(await updateWorkspaceNotes('w1', () => [legacy, linked]), true)
  assert.equal(post.mock.callCount(), 2)
  assert.deepEqual(JSON.parse(post.mock.calls[1].arguments[1].body).upserts, [linked])
  assert.deepEqual(readWorkspaceRecord('w1').items, [legacy, linked])
  assert.equal(local.getItem(WORKSPACE_STORAGE_KEY), localRaw, 'Host mode leaves the local copy untouched')
})

test('浏览器全局草稿会话关联与目标归属支持保留和清除', t => {
  let unsubscribe: (() => void) | undefined
  t.after(() => unsubscribe?.())
  const local = setup(t)
  const link = 'session:next'
  const next = 'session:changed'
  let changes = 0
  unsubscribe = subscribeDraftAttachments(() => { changes += 1 })
  assert.equal(saveDraft('typed', [], 'ws-1', link), true)
  assert.deepEqual(readDraft(), { add: 'typed', attachments: [], workspaceId: 'ws-1', linkedSessionId: link })
  assert.deepEqual(JSON.parse(local.getItem(DRAFT_STORAGE_KEY)!), {
    version: 1, add: 'typed', workspaceId: 'ws-1', linkedSessionId: link,
  })
  assert.equal(changes, 1)
  assert.equal(saveDraft('typed', undefined, undefined, '  '), true)
  assert.equal(readDraft().linkedSessionId, link, 'a blank value does not remove an existing link')
  assert.equal(changes, 1, 'an unchanged draft does not notify listeners')
  assert.equal(saveDraft('typed', undefined, undefined, next), true)
  assert.equal(readDraft().linkedSessionId, next)
  assert.equal(changes, 2, 'changing the session link notifies listeners')
  assert.equal(saveDraft('typed', undefined, undefined, null), true)
  assert.deepEqual(readDraft(), { add: 'typed', attachments: [], workspaceId: 'ws-1', linkedSessionId: null })
  assert.equal(saveDraft('typed', undefined, null, null), true)
  assert.deepEqual(JSON.parse(local.getItem(DRAFT_STORAGE_KEY)!), {
    version: 1, add: 'typed', linkedSessionId: null,
  })
  assert.equal(changes, 4, 'clearing workspaceId notifies listeners')
  assert.equal(saveDraft('', undefined, 'sideby-note:unassigned', null), true)
  assert.deepEqual(JSON.parse(local.getItem(DRAFT_STORAGE_KEY)!), {
    version: 1, workspaceId: 'sideby-note:unassigned', linkedSessionId: null,
  })
  assert.equal(clearDraft(), true)
  assert.deepEqual(JSON.parse(local.getItem(DRAFT_STORAGE_KEY)!), { version: 1 })
})

test('旧版按工作区或会话分键的草稿不再读取', t => {
  const local = setup(t)
  local.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ version: 1, sessions: {
    'ws:w1': { add: '旧工作区草稿' },
    session: { add: '旧会话草稿' },
  } }))
  assert.deepEqual(readDraft(), { add: '', attachments: [], workspaceId: undefined })
  assert.equal(saveDraft('新的全局草稿', [], 'ws-2'), true)
  assert.deepEqual(JSON.parse(local.getItem(DRAFT_STORAGE_KEY)!), {
    version: 1, add: '新的全局草稿', workspaceId: 'ws-2',
  })
})

test('moveWorkspaceNote 在本地和宿主模式原子跨工作区迁移并避免同 ID 覆盖', async t => {
  const local = setup(t)
  setStorageMode('local')
  const moving = { ...note('dup'), text: 'from w1', linkedSessionId: 's-1' }
  const existing = { ...note('dup'), text: 'already in unassigned' }
  local.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify({
    version: 1,
    workspaces: {
      w1: { workspaceId: 'w1', updatedAt: 1, items: [moving], seededSessionIds: [] },
      unassigned: { workspaceId: 'unassigned', updatedAt: 1, items: [existing], seededSessionIds: [] },
    },
  }))

  // Stale expected link is rejected without changing either list.
  assert.deepEqual(await moveWorkspaceNote('w1', 'unassigned', 'dup', 's-wrong', undefined), { ok: false })
  assert.equal(readWorkspaceRecord('w1').items.length, 1)

  const localMoved = await moveWorkspaceNote('w1', 'unassigned', 'dup', 's-1', undefined)
  assert.equal(localMoved.ok, true)
  assert.notEqual(localMoved.noteId, 'dup')
  assert.deepEqual(readWorkspaceRecord('w1').items, [])
  assert.equal(readWorkspaceRecord('unassigned').items.length, 2)
  assert.equal(readWorkspaceRecord('unassigned').items.find(item => item.id === localMoved.noteId)?.text, 'from w1')
  assert.equal(readWorkspaceRecord('unassigned').items.find(item => item.id === 'dup')?.text, 'already in unassigned')

  // Host mode sends list.move and updates both cached records.
  const hostFrom = { workspaceId: 'w1', updatedAt: 1, items: [moving], seededSessionIds: [] }
  const hostTo = { workspaceId: 'unassigned', updatedAt: 1, items: [], seededSessionIds: [] }
  hydrateHost({ sessions: {}, workspaces: { w1: hostFrom, unassigned: hostTo }, prefs: {} })
  setStorageMode('host')
  t.after(() => setStorageMode('local'))
  const broadcast = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel')!
  Object.defineProperty(globalThis, 'BroadcastChannel', { value: class { postMessage() {} }, configurable: true })
  t.after(() => Object.defineProperty(globalThis, 'BroadcastChannel', broadcast))
  const seenOps = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body)
    seenOps.push(body)
    const { linkedSessionId: _prev, ...rest } = moving
    const arrived = { ...rest, ...(body.linkedSessionId ? { linkedSessionId: body.linkedSessionId } : {}) }
    return Response.json({
      ok: true,
      rev: 2,
      moved: true,
      noteId: arrived.id,
      fromRecord: { ...hostFrom, items: [] },
      toRecord: { ...hostTo, items: [arrived] },
    })
  })
  const hostMoved = await moveWorkspaceNote('w1', 'unassigned', 'dup', 's-1', undefined)
  assert.deepEqual(hostMoved, { ok: true, noteId: 'dup' })
  assert.equal(seenOps.length, 1)
  assert.equal(seenOps[0].op, 'list.move')
  assert.equal(seenOps[0].expectedLinkedSessionId, 's-1')
  assert.ok(typeof seenOps[0].opId === 'string' && seenOps[0].opId.length > 0)
  assert.deepEqual(readWorkspaceRecord('w1').items, [])
  assert.equal(readWorkspaceRecord('unassigned').items[0].id, 'dup')
  assert.equal(readWorkspaceRecord('unassigned').items[0].linkedSessionId, undefined)
})
