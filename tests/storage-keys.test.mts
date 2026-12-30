import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { extname } from 'node:path'
import test, { type TestContext } from 'node:test'
import { JSDOM } from 'jsdom'

const client = new URL('../src/client/', import.meta.url).href
const resolver = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(client) && /^\.{1,2}\//.test(specifier) && !extname(specifier)) {
      return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})
test.after(() => resolver.deregister())
const { retryStorage } = await import('../src/client/storage/boot.ts')
const { readDraft, saveDraft, clearDraft } = await import('../src/client/storage/drafts.ts')
const { readPanelHeight, writePanelHeight } = await import('../src/client/storage/prefs.ts')
const { setStorageMode, storageFailure } = await import('../src/client/storage/state.ts')
const { readVisibleNotes, updateWorkspaceNotes, migrateWorkspaceNotes } = await import('../src/client/storage/workspace.ts')

const old = 'dsh.aside-note'
const current = 'dsh.sideby-note'
const note = { id: 'id', text: '旧记录', createdAt: 1, updatedAt: 1, done: false }
const notes = JSON.stringify({ version: 1, workspaces: { w: { items: [note] } } })
const offline = () => Response.json({ ok: false }, { status: 404 })
const empty = () => Response.json({ ok: true, empty: true, data: {} })

function setup(t: TestContext) {
  const { window } = new JSDOM('', { url: 'https://example.test/' })
  Object.defineProperty(globalThis, 'window', { value: window, configurable: true })
  const channel = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel')!
  Object.defineProperty(globalThis, 'BroadcastChannel', { value: undefined, configurable: true })
  setStorageMode('probing')
  t.after(() => {
    Object.defineProperty(globalThis, 'BroadcastChannel', channel)
    window.close()
    Reflect.deleteProperty(globalThis, 'window')
  })
  return window
}

test('离线启动逐键升级设备状态和浏览器清单，已有空值和无关命名空间保持原样', async t => {
  const { localStorage: local, sessionStorage: tab } = setup(t)
  t.mock.method(globalThis, 'fetch', offline)
  const data = {
    '': JSON.stringify({ version: 1, sessions: {} }),
    '.workspaces': notes,
    '.drafts': JSON.stringify({ version: 1, add: '草稿', workspaceId: 'w', linkedSessionId: null }),
    '.scope-mode': 'global', '.panel-width': '440', '.panel-height': '320',
    '.sections': '{"open":false}', '.section-order': '{"open":"manual"}',
    '.hide-header-entry': 'false', '.popover-placement': 'center',
    '.forwarded': '{"sessions":{}}', '.send-shortcut': 'ctrl-enter', '.forward-prefix': '旧前缀',
    '.storage-notice': JSON.stringify({ code: 'STORE_ROUTE_MISSING', at: Date.now() }),
    '.corrupt': 'backup', '.workspaces.corrupt': 'backup 2', '.drafts.corrupt': 'backup 3',
  }
  for (const [suffix, value] of Object.entries(data)) local.setItem(old + suffix, value)
  local.setItem(current + '.forward-prefix', '')
  local.setItem('dsh.aside-notes', 'unrelated')
  tab.setItem(old + '.archive-retries', '["receipt"]')
  assert.equal(await retryStorage(), 'local')
  for (const [suffix, value] of Object.entries(data)) {
    assert.equal(local.getItem(old + suffix), value)
    assert.equal(local.getItem(current + suffix), suffix === '.forward-prefix' ? '' : value, suffix)
  }
  assert.equal(local.getItem('dsh.sideby-notes'), null)
  assert.equal(local.getItem(current + '.archive-retries'), null)
  assert.equal(tab.getItem(current + '.archive-retries'), '["receipt"]')
  assert.equal(readDraft().linkedSessionId, null)
  assert.equal(clearDraft(), true)
  writePanelHeight(0)
  const before = await import('../src/client/storage/archiveRetries.ts?before')
  assert.equal(before.hasArchiveRetry('receipt'), true)
  before.setArchiveRetry('receipt', false)
  assert.equal(await retryStorage(), 'local')
  assert.equal(readDraft().add, '')
  assert.equal(readPanelHeight(), 0)
  const after = await import('../src/client/storage/archiveRetries.ts?after')
  assert.equal(after.hasArchiveRetry('receipt'), false)
  assert.equal(tab.getItem(old + '.archive-retries'), '["receipt"]')
  for (const [suffix, value] of Object.entries(data)) assert.equal(local.getItem(old + suffix), value)
})

test('配额不足仍能读取旧值，恢复后写入新键，已清空的新清单不会重新导入', async t => {
  const { localStorage: local, Storage } = setup(t)
  setStorageMode('local')
  local.setItem(old + '.workspaces', notes)
  local.setItem(old + '.drafts', '{"add":"原文"}')
  const blocked = t.mock.method(Storage.prototype, 'setItem', () => { throw new Error('quota') })
  assert.equal(readVisibleNotes('w')[0].text, note.text)
  assert.equal(readDraft().add, '原文')
  assert.equal(await updateWorkspaceNotes('w', () => []), false)
  assert.equal(clearDraft(), false)
  assert.equal(local.getItem(current + '.workspaces'), null)
  blocked.mock.restore()
  assert.equal(readDraft().add, '原文')
  assert.equal(local.getItem(current + '.drafts'), '{"add":"原文"}')
  assert.equal(await updateWorkspaceNotes('w', () => []), true)
  assert.deepEqual(readVisibleNotes('w'), [])
  assert.equal(local.getItem(old + '.workspaces'), notes)
})

test('旧宿主标记复制失败也不回退，不向空宿主重发旧清单，重连后补写标记', async t => {
  const { localStorage: local, Storage } = setup(t)
  local.setItem(old + '.storage-mode', 'host')
  local.setItem(old + '.workspaces', notes)
  const blocked = t.mock.method(Storage.prototype, 'setItem', () => { throw new Error('quota') })
  const fetch = t.mock.method(globalThis, 'fetch', offline)
  assert.equal(await retryStorage(), 'error')
  assert.deepEqual(readVisibleNotes('w'), [])
  assert.equal(await updateWorkspaceNotes('w', () => [note]), false)
  assert.equal(local.getItem(current + '.storage-mode'), null)
  fetch.mock.mockImplementation(empty)
  assert.equal(await retryStorage(), 'host')
  blocked.mock.restore()
  assert.equal(await retryStorage(), 'host')
  assert.equal(local.getItem(current + '.storage-mode'), 'host')
  assert.equal(local.getItem(current + '.workspaces'), null)
  assert.ok(fetch.mock.calls.every(call => call.arguments[1].method === 'GET'))
})

test('新键读失败不借旧值覆盖清单和草稿，迁移必须等到完整快照可读', async t => {
  const { localStorage: local, Storage } = setup(t)
  setStorageMode('local')
  local.setItem(old, JSON.stringify({ sessions: { s: { items: [note] } } }))
  local.setItem(old + '.workspaces', notes)
  local.setItem(current + '.workspaces', notes.replace('旧记录', '新记录'))
  local.setItem(old + '.drafts', '{"add":"旧草稿"}')
  local.setItem(current + '.drafts', '{"add":"新草稿"}')
  const get = Storage.prototype.getItem
  const blocked = t.mock.method(Storage.prototype, 'getItem', function (key: string) {
    if (key === current + '.workspaces' || key === current + '.drafts') throw new Error('denied')
    return get.call(this, key)
  })
  assert.equal(saveDraft('替换'), false)
  assert.equal(await updateWorkspaceNotes('w', () => []), false)
  await migrateWorkspaceNotes([])
  assert.equal(local.getItem(current), local.getItem(old))
  const fetch = t.mock.method(globalThis, 'fetch', empty)
  assert.equal(await retryStorage(), 'error')
  assert.equal(storageFailure()?.message, 'denied')
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(local.getItem(current + '.storage-mode'), null)
  blocked.mock.restore()
  assert.equal(readDraft().add, '新草稿')
  assert.equal(await retryStorage(), 'host')
  const post = fetch.mock.calls.find(call => call.arguments[1].method === 'POST')!
  assert.equal(JSON.parse(post.arguments[1].body).snapshot.workspaces.w.items[0].text, '新记录')
})

test('宿主标记暂时读不到时暂停切换，重试时继续使用原宿主', async t => {
  const { localStorage: local, Storage } = setup(t)
  local.setItem(old + '.storage-mode', 'host')
  local.setItem(old + '.workspaces', notes)
  const fetch = t.mock.method(globalThis, 'fetch', empty)
  const get = Storage.prototype.getItem
  const blocked = t.mock.method(Storage.prototype, 'getItem', function (key: string) {
    if (key === old + '.storage-mode') throw new Error('denied')
    return get.call(this, key)
  })
  assert.equal(await retryStorage(), 'error')
  assert.equal(storageFailure()?.message, 'denied')
  assert.equal(local.getItem(current + '.storage-mode'), null)
  blocked.mock.restore()
  assert.equal(await retryStorage(), 'host')
  assert.ok(fetch.mock.calls.every(call => call.arguments[1].method === 'GET'))
})

test('迁移已确认但回读中断时不允许重新写浏览器清单', async t => {
  const { localStorage: local } = setup(t)
  local.setItem(old + '.workspaces', notes)
  const fetch = t.mock.method(globalThis, 'fetch', offline)
  fetch.mock.mockImplementationOnce(empty)
  fetch.mock.mockImplementationOnce(() => Response.json({ ok: true, notesMigrated: 1 }), 1)
  assert.equal(await retryStorage(), 'error')
  assert.equal(storageFailure()?.code, 'STORE_ROUTE_MISSING')
  assert.equal(local.getItem(current + '.storage-mode'), 'host')
  assert.equal(await updateWorkspaceNotes('w', () => []), false)
  assert.equal(local.getItem(current + '.workspaces'), notes)
  fetch.mock.mockImplementation(empty)
  assert.equal(await retryStorage(), 'host')
  assert.equal(fetch.mock.calls.filter(call => call.arguments[1].method === 'POST').length, 1)
})

test('整个浏览器存储被禁用时可用宿主仍可打开，不上传空快照', async t => {
  const window = setup(t)
  Object.defineProperty(window, 'localStorage', { get() { throw new Error('denied') } })
  const fetch = t.mock.method(globalThis, 'fetch', empty)
  assert.equal(await retryStorage(), 'host')
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(fetch.mock.calls[0].arguments[1].method, 'GET')
})

test('归档重试回执的读取和写入先后受阻时，恢复后合并本页操作并保留其它回执', async t => {
  const { sessionStorage: tab, Storage } = setup(t)
  const suffix = '.archive-retries'
  tab.setItem(old + suffix, '["finished","kept"]')
  const blocked = t.mock.method(Storage.prototype, 'getItem', () => { throw new Error('denied') })
  const receipts = await import('../src/client/storage/archiveRetries.ts?interrupted')
  receipts.setArchiveRetry('new', true)
  receipts.setArchiveRetry('finished', false)
  assert.equal(receipts.hasArchiveRetry('new'), true)
  blocked.mock.restore()
  const full = t.mock.method(Storage.prototype, 'setItem', () => { throw new Error('quota') })
  assert.equal(receipts.hasArchiveRetry('kept'), true)
  assert.equal(receipts.hasArchiveRetry('finished'), false)
  assert.equal(tab.getItem(current + suffix), null)
  full.mock.restore()
  assert.equal(receipts.hasArchiveRetry('new'), true)
  assert.deepEqual(JSON.parse(tab.getItem(current + suffix)!), ['kept', 'new'])
  assert.equal(tab.getItem(old + suffix), '["finished","kept"]')
})

test('损坏的新记录无法备份时不覆盖，也不改用旧值，恢复后先留存原始数据', async t => {
  const { localStorage: local, Storage } = setup(t)
  setStorageMode('local')
  local.setItem(old + '.drafts', '{"add":"过期草稿"}')
  local.setItem(old + '.workspaces', notes)
  local.setItem(current + '.drafts', 'broken')
  local.setItem(current + '.workspaces', '[]')
  const write = Storage.prototype.setItem
  const full = t.mock.method(Storage.prototype, 'setItem', function (key: string, value: string) {
    if (key.endsWith('.corrupt')) throw new Error('quota')
    write.call(this, key, value)
  })
  assert.equal(readDraft().add, '')
  assert.deepEqual(readVisibleNotes('w'), [])
  assert.equal(saveDraft('继续写'), false)
  assert.equal(await updateWorkspaceNotes('w', () => [note]), false)
  assert.equal(local.getItem(current + '.drafts'), 'broken')
  assert.equal(local.getItem(current + '.workspaces'), '[]')
  full.mock.restore()
  assert.equal(saveDraft('继续写'), true)
  assert.equal(await updateWorkspaceNotes('w', () => [note]), true)
  assert.equal(JSON.parse(local.getItem(current + '.drafts.corrupt')!).raw, 'broken')
  assert.equal(JSON.parse(local.getItem(current + '.workspaces.corrupt')!).raw, '[]')
})

test('离线时把旧会话并入新工作区，清空或重新打开后不复活，保留原会话副本', async t => {
  const { localStorage: local } = setup(t)
  t.mock.method(globalThis, 'fetch', offline)
  const source = JSON.stringify({ version: 1, sessions: { s: { items: [note] } } })
  local.setItem(old, source)
  const members = [{ workspaceId: 'w', title: 'Work', sessionIds: ['s'] }]
  assert.equal(await retryStorage(), 'local')
  await migrateWorkspaceNotes(members)
  assert.deepEqual(JSON.parse(local.getItem(current)!).sessions, {})
  assert.equal(JSON.parse(local.getItem(current + '.workspaces')!).workspaces.w.items[0].text, note.text)
  assert.equal(await updateWorkspaceNotes('w', () => []), true)
  assert.equal(await retryStorage(), 'local')
  await migrateWorkspaceNotes(members)
  assert.deepEqual(readVisibleNotes('w'), [])
  assert.equal(local.getItem(old), source)
  assert.equal(local.getItem(old + '.workspaces'), null)
})
