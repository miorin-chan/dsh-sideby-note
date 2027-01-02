import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { extname } from 'node:path'
import test from 'node:test'
import { act, renderHook } from '@testing-library/react'
import { JSDOM } from 'jsdom'

// These source-level regressions run independently of the generated bundle.
const clientSource = new URL('../src/client/', import.meta.url).href
const resolver = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(clientSource)) {
      if (specifier === '@deepseek-ai/dsh-client-ui-primitives') {
        return next('data:text/javascript,export {}', context)
      }
      if (/^\.{1,2}\//.test(specifier) && !extname(specifier)) return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})
const { MAX_ATTACHMENT_BYTES } = await import('../src/client/domain/attachments.ts')
const { clearDraft, readDraft, saveDraft, subscribeDraftAttachments } = await import('../src/client/storage/drafts.ts')
const {
  acceptDraftUploadText, addDraftUploads, disposeDraftUploads, hasDraftUploads, readDraftUploadView,
  removeDraftAttachment, removeDraftUpload, retryDraftUpload,
} = await import('../src/client/storage/draftUploads.ts')
const { useComposerDraft } = await import('../src/client/ui/useComposerDraft.ts')
resolver.deregister()

const hostId = (n: number) => n.toString(16).padStart(64, '0')
const file = (name: string) => new File(['original-bytes'], name, { type: 'text/plain' })
const view = () => readDraftUploadView(readDraft())
const uploads = () => view()?.items.filter(item => item.kind === 'upload') ?? []
const savedNames = () => readDraft().attachments.map(attachment => attachment.name)
const settle = () => new Promise<void>(resolve => setImmediate(resolve))

function setup(t) {
  const { window } = new JSDOM('', { url: 'https://example.test/' })
  const requests: XMLHttpRequestMock[] = []
  class XMLHttpRequestMock {
    upload: { onprogress?: (event: Partial<ProgressEvent>) => void } = {}
    onload?: () => void
    onabort?: () => void
    status = 0
    responseText = ''
    aborted = false
    method = ''
    path = ''
    headers = new Map<string, string>()
    body?: File

    open(method: string, path: string) {
      this.method = method
      this.path = path
    }
    setRequestHeader(name: string, value: string) {
      this.headers.set(name, value)
    }
    send(body: File) {
      this.body = body
      requests.push(this)
    }
    abort() {
      this.aborted = true
      this.onabort?.()
    }
    progress(loaded: number, total?: number) {
      this.upload.onprogress?.({ loaded, total: total ?? 0, lengthComputable: total !== undefined })
    }
    succeed(id: string) {
      this.status = 200
      this.responseText = JSON.stringify({ ok: true, id })
      this.onload?.()
    }
    fail() {
      this.status = 502
      this.onload?.()
    }
  }
  Object.defineProperties(globalThis, {
    window: { value: window, configurable: true },
    document: { value: window.document, configurable: true },
    XMLHttpRequest: { value: XMLHttpRequestMock, configurable: true },
  })
  t.after(() => {
    disposeDraftUploads()
    window.close()
    delete globalThis.window
    delete globalThis.document
    delete globalThis.XMLHttpRequest
  })
  return { requests, window }
}

test('attachment limits reject the full invalid selection and count unresolved entries', t => {
  const { requests } = setup(t)
  const max = new File([new Uint8Array(MAX_ATTACHMENT_BYTES)], 'max-size.bin')
  const oversized = new File([max, new Uint8Array(1)], 'oversized.bin')
  const valid = file('valid.txt')
  assert.equal(addDraftUploads([valid, new File([], 'empty.txt')]), false)
  assert.equal(addDraftUploads([valid, oversized]), false)
  assert.equal(addDraftUploads(Array<File>(11).fill(valid)), false)
  assert.equal(requests.length, 0)
  assert.equal(addDraftUploads([max, ...Array<File>(9).fill(valid)]), true)
  assert.equal(requests.length, 10)
  assert.equal(addDraftUploads([valid]), false)
  removeDraftUpload(uploads()[0].id)
  assert.equal(requests[0].aborted, true)
  assert.equal(addDraftUploads([valid]), true)
  assert.equal(requests.length, 11)
})

test('independent successes are saved in selection order around failed and duplicate files', async t => {
  const { requests } = setup(t)
  const duplicate = file('duplicate.txt')
  const failed = file('failed.txt')
  const last = file('last.txt')
  assert.equal(saveDraft('draft text', [], 'recalled-owner'), true)
  assert.equal(addDraftUploads([duplicate, failed, duplicate, last]), true)
  assert.equal(requests[0].body, duplicate)
  assert.equal(requests[0].method, 'POST')
  assert.equal(requests[0].path, '/dsh-sideby-note/attachments')
  assert.equal(requests[0].headers.get('Content-Type'), 'application/octet-stream')
  const [firstCard, secondCard] = uploads()
  let changes = 0
  const unsubscribe = subscribeDraftAttachments(() => { changes += 1 })
  try {
    requests[0].progress(5)
    assert.equal(uploads()[0].loaded, 5)
    assert.equal(uploads()[0].total, null)
    requests[0].progress(9, duplicate.size)
    assert.deepEqual(uploads()[0], { ...firstCard, loaded: 9, total: duplicate.size })
    assert.equal(uploads()[1], secondCard)
    assert.equal(changes, 2)
  } finally {
    unsubscribe()
  }

  requests[3].succeed(hostId(3))
  requests[2].succeed(hostId(1))
  requests[1].fail()
  await settle()
  assert.deepEqual(savedNames(), ['duplicate.txt', 'last.txt'])
  assert.equal(readDraft().workspaceId, 'recalled-owner')
  assert.equal(readDraft().add, 'draft text')
  assert.equal(hasDraftUploads(), true)

  // Reopening the composer uses the retained queue and latest persisted refs.
  const failedCard = uploads().find(item => item.status === 'failed')
  assert.equal(failedCard?.id, secondCard.id)
  assert.equal(failedCard?.error, 'attachmentUploadFailed')
  assert.equal(failedCard?.retryable, true)
  requests[0].succeed(hostId(1))
  await settle()
  assert.deepEqual(view()?.items.map(item => item.kind === 'upload' ? item.name : item.attachment.name),
    ['duplicate.txt', 'failed.txt', 'duplicate.txt', 'last.txt'])
  assert.deepEqual(savedNames(), ['duplicate.txt', 'duplicate.txt', 'last.txt'])
  retryDraftUpload(secondCard.id)
  retryDraftUpload(secondCard.id)
  assert.equal(requests.length, 5)
  assert.equal(requests[4].body, failed)
  requests[4].succeed(hostId(2))
  await settle()
  assert.equal(hasDraftUploads(), false)
  assert.deepEqual(readDraft().attachments.map(attachment => attachment.id),
    [hostId(1), hostId(2), hostId(1), hostId(3)])
})

test('removing an upload ignores completion racing with cancellation and permits confirmed removal', async t => {
  const { requests } = setup(t)
  addDraftUploads([file('cancel.txt'), file('race.txt'), file('ready.txt'), file('still-pending.txt')])
  const [cancel, race, , stillPending] = uploads()
  const staleLoad = requests[0].onload
  removeDraftUpload(cancel.id)
  assert.equal(requests[0].aborted, true)
  requests[0].succeed(hostId(1))
  staleLoad?.()
  requests[1].succeed(hostId(2))
  removeDraftUpload(race.id)
  requests[2].succeed(hostId(3))
  await settle()
  assert.deepEqual(savedNames(), ['ready.txt'])
  assert.equal(removeDraftAttachment(0, readDraft()), undefined)
  assert.deepEqual(savedNames(), [])
  assert.deepEqual(uploads().map(item => item.id), [stillPending.id])
  removeDraftUpload(stillPending.id)
  assert.equal(requests[3].aborted, true)
  assert.equal(hasDraftUploads(), false)
})

test('cross-tab owner and draft changes guard delayed writes and retry reuses uploaded bytes', async t => {
  const { requests } = setup(t)
  const remote = { id: hostId(3), name: 'remote.txt', type: '', size: 5 }
  saveDraft('original draft', [], 'old-owner')
  addDraftUploads([file('waiting.txt')])
  saveDraft('other tab changed the draft', [remote], 'current-owner')
  requests[0].succeed(hostId(2))
  await settle()
  const [conflicted] = uploads()
  assert.equal(conflicted.error, 'attachmentDraftChanged')
  assert.deepEqual(readDraft(), {
    add: 'other tab changed the draft', attachments: [remote], workspaceId: 'current-owner',
  })
  retryDraftUpload(conflicted.id)
  assert.equal(requests.length, 1)
  assert.deepEqual(savedNames(), ['remote.txt', 'waiting.txt'])
  assert.equal(readDraft().workspaceId, 'current-owner')
  assert.equal(readDraft().add, 'other tab changed the draft')
})

test('上传完成或移除附件不覆盖草稿会话关联', async t => {
  const { requests } = setup(t)
  assert.equal(saveDraft('', undefined, undefined, 'first-session'), true)
  assert.equal(addDraftUploads([file('first.txt'), file('second.txt')]), true)
  assert.equal(saveDraft('', undefined, undefined, 'latest-session'), true)
  requests[0].succeed(hostId(1))
  await settle()
  assert.deepEqual(savedNames(), ['first.txt'])
  assert.equal(readDraft().linkedSessionId, 'latest-session')

  assert.equal(removeDraftAttachment(0, readDraft()), undefined)
  assert.deepEqual(savedNames(), [])
  assert.equal(readDraft().linkedSessionId, 'latest-session')

  assert.equal(saveDraft('', undefined, undefined, null), true)
  requests[1].succeed(hostId(2))
  await settle()
  assert.deepEqual(savedNames(), ['second.txt'])
  assert.equal(readDraft().linkedSessionId, null)
  assert.equal(hasDraftUploads(), false)
})

test('上传进行中在录入区切换三态关联不会使上传失效', async t => {
  const { requests } = setup(t)
  const { result, unmount } = renderHook(() => useComposerDraft({
    workspaceId: 'ws-1',
    getBindableSessionId: () => 'session-1',
    canUpload: true,
    storageInUse: false,
    focusOnMount: false,
    commit: async () => true,
    report: () => {},
  }))
  try {
    act(() => result.current.addFiles([file('in-flight.txt')]))
    assert.equal(result.current.binding?.level, 'workspace')
    act(() => { result.current.selectBinding({ level: 'session', workspaceId: 'ws-1', sessionId: 'session-1' }) })
    assert.equal(result.current.binding?.level, 'session')
    act(() => { result.current.selectBinding({ level: 'workspace', workspaceId: 'ws-2', sessionId: undefined }) })
    assert.equal(result.current.binding?.level, 'workspace')
    act(() => { result.current.selectBinding({ level: 'none', workspaceId: 'sideby-note:unassigned', sessionId: undefined }) })
    assert.equal(result.current.binding?.level, 'none')
    await act(async () => { requests[0].succeed(hostId(7)); await settle() })
    assert.equal(result.current.hasUnresolvedAttachments, false)
    assert.equal(readDraft().workspaceId, 'sideby-note:unassigned')
    assert.equal(readDraft().linkedSessionId, null)
    assert.equal(readDraft().attachments.length, 1)
  } finally {
    unmount()
  }
})

test('a local storage failure keeps the confirmed ref and typing preserves recalled ownership', async t => {
  const { requests, window } = setup(t)
  saveDraft('draft text', [], 'recalled-owner')
  addDraftUploads([file('confirmed.txt')])
  // Clearing local text while the request is active may prune the saved record.
  clearDraft()
  acceptDraftUploadText('', undefined)
  const fail = t.mock.method(window.Storage.prototype, 'setItem', () => { throw new Error('quota') })
  requests[0].succeed(hostId(1))
  await settle()
  assert.deepEqual(savedNames(), [])
  const [confirmed] = uploads()
  assert.equal(confirmed.error, 'saveFailed')
  assert.equal(view()?.workspaceId, 'recalled-owner')
  fail.mock.restore()
  retryDraftUpload(confirmed.id)
  assert.equal(requests.length, 1)
  assert.equal(readDraft().workspaceId, 'recalled-owner')
  assert.deepEqual(savedNames(), ['confirmed.txt'])
})

test('the hook blocks unfinished files and preserves cross-tab draft updates during submit', async t => {
  const { requests } = setup(t)
  const commit = Promise.withResolvers<boolean>()
  const submissions = []
  const original = { id: hostId(1), name: 'original.txt', type: '', size: 8 }
  const replacement = { id: hostId(2), name: 'replacement.txt', type: '', size: 11 }
  saveDraft('held text', [original], 'original-owner')
  const { result, unmount } = renderHook(() => useComposerDraft({
    workspaceId: 'mine', canUpload: true, storageInUse: false, focusOnMount: false,
    commit: (owner, update) => { submissions.push({ owner, notes: update([]) }); return commit.promise },
    report: () => {},
  }))
  try {
    act(() => result.current.addFiles([file('failed.txt')]))
    assert.equal(result.current.attachmentItems.at(-1)?.status, 'uploading')
    await act(async () => { requests[0].fail(); await settle() })
    assert.equal(result.current.attachmentItems.at(-1)?.status, 'failed')
    assert.equal(result.current.hasUnresolvedAttachments, true)
    await act(async () => { await result.current.add() })
    assert.equal(submissions.length, 0)
    const failed = result.current.attachmentItems.find(item => item.kind === 'upload')
    act(() => result.current.removeUpload(failed.id))
    assert.equal(result.current.hasUnresolvedAttachments, false)
    let submitting: Promise<void>
    act(() => { submitting = result.current.add() })
    assert.equal(submissions.length, 1)
    assert.equal(submissions[0].owner, 'original-owner')
    assert.deepEqual(submissions[0].notes[0].attachments, [original])
    act(() => { saveDraft('held text', [replacement], 'replacement-owner') })
    await act(async () => { commit.resolve(true); await submitting })
    assert.deepEqual(readDraft(), {
      add: 'held text', attachments: [replacement], workspaceId: 'replacement-owner',
    })
    assert.deepEqual(result.current.draft, readDraft())
  } finally {
    unmount()
  }
})

test('retry after local draft cleanup failure does not create a second note', async t => {
  setup(t)
  saveDraft('already saved')
  let submissions = 0
  const { result, unmount } = renderHook(() => useComposerDraft({
    workspaceId: 'mine', canUpload: true, storageInUse: false, focusOnMount: false,
    commit: async () => { submissions++; return true }, report: () => {},
  }))
  const fail = t.mock.method(window.Storage.prototype, 'setItem', () => { throw new Error('quota') })
  try {
    await act(async () => { await result.current.add() })
    assert.equal(submissions, 1)
    assert.equal(result.current.draft.add, 'already saved')
    fail.mock.restore()
    await act(async () => { await result.current.add() })
    assert.equal(submissions, 1)
    assert.equal(result.current.draft.add, '')
    assert.equal(readDraft().add, '')
  } finally {
    unmount()
  }
})

test('a full reload drops the in-memory unresolved files and restores the settled refs', async t => {
  const { requests } = setup(t)
  addDraftUploads([file('failed.txt'), file('saved.txt'), file('active.txt')])
  requests[0].fail()
  requests[1].succeed(hostId(1))
  await settle()
  assert.equal(hasDraftUploads(), true)
  disposeDraftUploads()
  assert.equal(requests[2].aborted, true)
  assert.equal(view(), undefined)
  assert.deepEqual(savedNames(), ['saved.txt'])
})

test('over-budget drafts ask once, then save in full with their attachments', async t => {
  const { requests } = setup(t)
  const reports: Array<[string, Record<string, string> | undefined]> = []
  const saved: any[] = []
  let writable = false
  const { result, unmount } = renderHook(() => useComposerDraft({
    workspaceId: 'mine', canUpload: true, storageInUse: false, focusOnMount: false,
    commit: async (_workspaceId, update) => { if (writable) saved.push(...update([])); return writable },
    report: (kind, vars) => { reports.push([kind, vars]) },
  }))
  try {
    const longText = '字'.repeat(290)
    act(() => result.current.addFiles([file('keep.txt')]))
    act(() => result.current.onDraftChange({ target: { value: longText, style: {} } }))
    await act(async () => { requests[0].succeed(hostId(9)); await settle() })
    assert.equal(result.current.draft.add, longText)
    assert.equal(readDraft().add, longText)
    assert.deepEqual(savedNames(), ['keep.txt'])
    const submit = () => act(async () => { await result.current.add() })
    await submit()
    assert.deepEqual(reports, [['overBudget', undefined]])
    assert.equal(result.current.draft.add, longText)
    assert.deepEqual(savedNames(), ['keep.txt'])

    // The answer survives a failed write, so a retry does not ask again.
    await submit()
    assert.deepEqual(reports.splice(0), [['overBudget', undefined], ['saveFailed', undefined]])
    assert.equal(result.current.draft.add, longText)
    writable = true
    await submit()
    assert.deepEqual(reports, [['saved', undefined]], 'the length notice is replaced once the note is saved')
    assert.equal(saved.length, 1)
    assert.equal(saved[0].text, longText)
    assert.deepEqual(saved[0].attachments.map(attachment => attachment.name), ['keep.txt'])
    assert.equal(result.current.draft.add, '')
  } finally {
    unmount()
  }
})
