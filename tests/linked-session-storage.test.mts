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
const { DRAFT_STORAGE_KEY, GLOBAL_DRAFT_KEY, SESSION_STORAGE_KEY, WORKSPACE_STORAGE_KEY } = await import('../src/client/constants.ts')
const { clearAddDraft, migrateDraftsToGlobal, readScopeDrafts, saveAddDraft, subscribeDraftAttachments } = await import('../src/client/storage/drafts.ts')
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

test('浏览器草稿会话关联与目标归属支持保留和清除', t => {
  let unsubscribe: (() => void) | undefined
  t.after(() => unsubscribe?.())
  const local = setup(t)
  const key = GLOBAL_DRAFT_KEY
  const link = 'session:next'
  const next = 'session:changed'
  const changes: string[] = []
  unsubscribe = subscribeDraftAttachments(changed => changes.push(changed))
  assert.equal(saveAddDraft(key, 'typed', [], 'ws-1', link), true)
  assert.deepEqual(readScopeDrafts(key), { add: 'typed', attachments: [], workspaceId: 'ws-1', linkedSessionId: link })
  assert.equal(changes.at(-1), key)
  assert.equal(saveAddDraft(key, 'typed', undefined, undefined, '  '), true)
  assert.equal(readScopeDrafts(key).linkedSessionId, link, 'a blank value does not remove an existing link')
  assert.equal(saveAddDraft(key, 'typed', undefined, undefined, next), true)
  assert.equal(readScopeDrafts(key).linkedSessionId, next)
  assert.equal(changes.at(-1), key, 'changing the session link notifies listeners')
  assert.equal(saveAddDraft(key, 'typed', undefined, undefined, null), true)
  assert.deepEqual(readScopeDrafts(key), { add: 'typed', attachments: [], workspaceId: 'ws-1', linkedSessionId: null })
  assert.equal(saveAddDraft(key, 'typed', undefined, null, null), true)
  assert.deepEqual(JSON.parse(local.getItem(DRAFT_STORAGE_KEY)!).sessions[key], { add: 'typed', linkedSessionId: null })
  assert.equal(changes.at(-1), key, 'clearing workspaceId notifies listeners')
  assert.equal(saveAddDraft(key, '', undefined, 'sideby-note:unassigned', null), true)
  assert.deepEqual(JSON.parse(local.getItem(DRAFT_STORAGE_KEY)!).sessions[key], {
    workspaceId: 'sideby-note:unassigned', linkedSessionId: null,
  })
  assert.equal(clearAddDraft(key), true)
  assert.equal(JSON.parse(local.getItem(DRAFT_STORAGE_KEY)!).sessions[key], undefined)
})

test('旧工作区与会话草稿并入全局键并退役副本', t => {
  let unsubscribe: (() => void) | undefined
  t.after(() => unsubscribe?.())
  const local = setup(t)
  const changes: string[] = []
  unsubscribe = subscribeDraftAttachments(changed => changes.push(changed))
  local.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ version: 1, sessions: {
    old: { add: 'old text', edits: { n1: 'obsolete' } },
    malformed: { add: 'readable', linkedSessionId: 3 },
    'ws:original': { add: 'workspace text', linkedSessionId: 'session:original', edits: { n1: 'obsolete' } },
    'ws:other': { add: 'other text' },
    empty: { edits: { n1: 'only edits' } },
  } }))
  assert.deepEqual(readScopeDrafts('old'), { add: 'old text', attachments: [], workspaceId: undefined })
  assert.equal(readScopeDrafts('malformed').linkedSessionId, undefined)

  // The first preferred key with content wins; every legacy copy is retired.
  assert.equal(migrateDraftsToGlobal(['ws:missing', 'ws:original', 'old']), true)
  assert.deepEqual(changes, [GLOBAL_DRAFT_KEY])
  assert.deepEqual(Object.keys(JSON.parse(local.getItem(DRAFT_STORAGE_KEY)!).sessions), [GLOBAL_DRAFT_KEY])
  assert.deepEqual(readScopeDrafts(GLOBAL_DRAFT_KEY), {
    add: 'workspace text', attachments: [], workspaceId: 'original', linkedSessionId: 'session:original',
  })
  assert.equal(migrateDraftsToGlobal(['ws:other']), false, 'a global draft never gets replaced by an old copy')

  // A session key pins an unassigned owner and drops malformed link metadata.
  local.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ version: 1, sessions: {
    'session-a': { add: 'session text', linkedSessionId: 3 },
    'ws:other': { add: 'other text' },
  } }))
  assert.equal(migrateDraftsToGlobal(['session-a']), true)
  assert.deepEqual(readScopeDrafts(GLOBAL_DRAFT_KEY), {
    add: 'session text', attachments: [], workspaceId: 'sideby-note:unassigned',
  })

  // Without a preferred hit, the first non-empty legacy key in key order wins.
  local.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ version: 1, sessions: {
    'ws:b': { add: 'b' },
    'ws:a': { add: 'a' },
  } }))
  assert.equal(migrateDraftsToGlobal(['ws:missing']), true)
  assert.equal(readScopeDrafts(GLOBAL_DRAFT_KEY).add, 'a')
  assert.equal(readScopeDrafts(GLOBAL_DRAFT_KEY).workspaceId, 'a')

  // An existing global draft stays authoritative while stale legacy keys retire.
  local.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ version: 1, sessions: {
    [GLOBAL_DRAFT_KEY]: { add: 'global text', workspaceId: 'ws-global' },
    'ws:a': { add: 'stale' },
  } }))
  assert.equal(migrateDraftsToGlobal(['ws:a']), true)
  assert.deepEqual(Object.keys(JSON.parse(local.getItem(DRAFT_STORAGE_KEY)!).sessions), [GLOBAL_DRAFT_KEY])
  assert.equal(readScopeDrafts(GLOBAL_DRAFT_KEY).add, 'global text')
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
