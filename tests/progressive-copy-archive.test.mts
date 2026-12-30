import assert from 'node:assert/strict'
import test from 'node:test'
import { createStore } from '../host/store.js'
import { fakeCtx, fakeDomain } from './fake-store.mts'
import { bootBundle } from './testkit/bundle.mts'
import { pressRowButton, rowButton } from './testkit/menu.mts'

const STORE_PATH = '/dsh-sideby-note/store'
const ATTACHMENTS_PATH = '/dsh-sideby-note/attachments'
const CLIPBOARD_PATH = '/dsh-sideby-note/attachments/clipboard'
const UNASSIGNED = 'sideby-note:unassigned'

const json = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
})

const makeAttachment = (char: string, name: string, type: string, bytes: Uint8Array) => ({
  meta: { id: char.repeat(64), name, type, size: bytes.length },
  bytes,
})

const PNG_A = makeAttachment('a', 'shot-a.png', 'image/png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]))
const PNG_B = makeAttachment('b', 'shot-b.png', 'image/png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 2, 3]))
const PDF_C = makeAttachment('c', 'spec.pdf', 'application/pdf', new Uint8Array([0x25, 0x50, 0x44, 0x46]))

async function bootHostApp(t: test.TestContext, options: {
  notes: any[]
  localDesktop?: boolean
  hostClipboardSupported?: boolean
  failHostClipboard?: () => boolean
  failArchiveSave?: () => boolean
  enableBrowserImage?: boolean
  failTextCopy?: () => boolean
  failImageCopy?: () => boolean
}) {
  const domain = fakeDomain()
  const store = createStore(fakeCtx(domain, { list: () => [] }))
  t.after(() => store.close())
  await store.apply({
    op: 'list.patch',
    kind: 'workspace',
    listKey: UNASSIGNED,
    upserts: options.notes,
  })

  const blobs = new Map<string, Uint8Array>([
    [PNG_A.meta.id, PNG_A.bytes],
    [PNG_B.meta.id, PNG_B.bytes],
    [PDF_C.meta.id, PDF_C.bytes],
  ])
  const hostClipboardCalls: any[][] = []
  const copiedTexts: string[] = []
  const copiedImages: Blob[] = []

  const app = await bootBundle(t, {
    prepare(window: any) {
      window.localStorage.setItem('dsh.sideby-note.storage-mode', 'host')
      if (options.localDesktop) {
        window.dshDesktop = { protocolVersion: 1 }
      }
      const clipboard: Record<string, unknown> = {
        writeText: async (text: string) => {
          if (options.failTextCopy?.()) throw new Error('text copy denied')
          copiedTexts.push(text)
        },
      }
      if (options.enableBrowserImage) {
        class FakeClipboardItem {
          readonly items: Record<string, Blob | Promise<Blob>>
          constructor(items: Record<string, Blob | Promise<Blob>>) {
            this.items = items
          }
        }
        window.ClipboardItem = FakeClipboardItem
        globalThis.ClipboardItem = FakeClipboardItem as any
        clipboard.write = async (entries: any[]) => {
          if (options.failImageCopy?.()) throw new Error('image copy denied')
          for (const entry of entries) {
            const blob = await entry.items['image/png']
            copiedImages.push(blob)
          }
        }
      }
      Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: clipboard })
      window.URL.createObjectURL = () => 'blob:mock-preview'
      window.URL.revokeObjectURL = () => {}
    },
    fetch: async (url: string, init: any = {}) => {
      const parsed = new URL(url, 'http://localhost')
      if (parsed.pathname === STORE_PATH) {
        if ((init.method ?? 'GET') === 'GET') {
          return json(200, { ok: true, ...(await store.snapshot()) })
        }
        const body = JSON.parse(init.body)
        if (options.failArchiveSave?.() && body.op === 'list.patch') {
          return json(502, { ok: false, code: 'STORE_FAILED', message: 'disk full' })
        }
        return json(200, { ok: true, ...(await store.apply(body)) })
      }
      if (parsed.pathname === ATTACHMENTS_PATH) {
        const id = parsed.searchParams.get('id') ?? ''
        const bytes = blobs.get(id)
        if (!bytes) return json(404, { ok: false, code: 'ATTACHMENT_NOT_FOUND' })
        return {
          ok: true,
          status: 200,
          blob: async () => new Blob([bytes], { type: 'application/octet-stream' }),
        }
      }
      if (parsed.pathname === CLIPBOARD_PATH) {
        if ((init.method ?? 'GET') === 'GET') {
          return json(200, { ok: true, supported: options.hostClipboardSupported ?? Boolean(options.localDesktop) })
        }
        const body = JSON.parse(init.body)
        if (options.failHostClipboard?.()) {
          return json(502, { ok: false, code: 'CLIPBOARD_WRITE_FAILED', message: 'pasteboard failed' })
        }
        hostClipboardCalls.push(body.attachments)
        return json(200, { ok: true, count: body.attachments.length })
      }
      return json(404, {})
    },
  })
  await app.settle(30)
  return { app, store, hostClipboardCalls, copiedTexts, copiedImages }
}

const openRows = (popover: Element) => [...popover.querySelectorAll('.dsh-an-rows:not(.dsh-an-doneRows) > .dsh-an-row')]
const doneRows = (popover: Element) => [...popover.querySelectorAll('.dsh-an-doneRows > .dsh-an-row')]
const textOf = (row: Element) => row.querySelector('.dsh-an-text')?.textContent ?? ''
const attachmentCount = (row: Element) => row.querySelectorAll('.dsh-an-attachment').length

test('本机桌面端：混合便笺先复制正文再一次复制全部附件并归档，支持跨开关浮窗与一键撤销', async t => {
  let failText = false
  let failFiles = false
  let failSave = false
  const { app, store, hostClipboardCalls, copiedTexts } = await bootHostApp(t, {
    localDesktop: true,
    notes: [
      { id: 'mixed', text: '请核对附件', attachments: [PNG_A.meta, PDF_C.meta], done: false, createdAt: 2, updatedAt: 2 },
      { id: 'files-only', text: '', attachments: [PNG_A.meta, PDF_C.meta], done: false, createdAt: 1, updatedAt: 1 },
    ],
    failTextCopy: () => failText,
    failHostClipboard: () => failFiles,
    failArchiveSave: () => failSave,
  })

  await app.open()
  await app.settle(30)
  const toast = () => app.document.querySelector('[data-test-toast]')

  // Initial state: mixed note offers 复制正文 (copy icon), no undo button yet.
  let row = openRows(app.popover)[0]
  assert.equal(textOf(row), '请核对附件')
  assert.equal(attachmentCount(row), 2)
  assert.equal(row.getAttribute('data-consuming'), null)
  assert.equal(rowButton(row, '撤销'), undefined)
  assert.ok(rowButton(row, '复制正文')?.querySelector('[data-test-icon="copy"]'))

  // Step 1 failure keeps text visible and does not advance progress.
  failText = true
  await pressRowButton(app.act, row, '复制正文')
  assert.equal(textOf(openRows(app.popover)[0]), '请核对附件')
  assert.equal(rowButton(openRows(app.popover)[0], '撤销'), undefined)
  assert.equal(toast()?.textContent, '复制失败，请重试')

  // Step 1 success copies text, hides text visually, reveals Undo + 复制附件并归档, does not mutate storage.
  failText = false
  await pressRowButton(app.act, openRows(app.popover)[0], '复制正文')
  assert.deepEqual(copiedTexts, ['请核对附件'])
  assert.equal(toast()?.textContent, '已复制正文')
  row = openRows(app.popover)[0]
  assert.equal(textOf(row), '')
  assert.equal(attachmentCount(row), 2)
  assert.equal(row.getAttribute('data-consuming'), 'true')
  assert.ok(rowButton(row, '撤销'))
  assert.ok(rowButton(row, '复制附件并归档')?.querySelector('[data-test-icon="archive"]'))
  const midSnap = (await store.snapshot()).data.workspaces[UNASSIGNED].items.find((n: any) => n.id === 'mixed')
  assert.equal(midSnap.text, '请核对附件', 'storage keeps the intact text')
  assert.equal(midSnap.done, false)

  // Closing and reopening the popover keeps consumption progress intact.
  await app.act(async () => { app.button.click() })
  await app.settle(20)
  await app.open()
  row = openRows(app.popover)[0]
  assert.equal(textOf(row), '')
  assert.ok(rowButton(row, '撤销'))

  // Clicking Undo restores full text and attachments and moves keyboard focus to the archive/copy toggle.
  const undoBtn = rowButton(row, '撤销')!
  await app.act(async () => {
    undoBtn.focus()
    undoBtn.click()
  })
  await app.act(async () => { await new Promise(resolve => app.window.requestAnimationFrame(resolve)) })
  row = openRows(app.popover)[0]
  assert.equal(textOf(row), '请核对附件')
  assert.equal(attachmentCount(row), 2)
  assert.equal(row.getAttribute('data-consuming'), null)
  assert.equal(rowButton(row, '撤销'), undefined)
  assert.ok(app.window.document.activeElement === row.querySelector('.dsh-an-archive'))

  // Re-run step 1, then test host clipboard failure on step 2 (must keep note open).
  await pressRowButton(app.act, openRows(app.popover)[0], '复制正文')
  failFiles = true
  await pressRowButton(app.act, openRows(app.popover)[0], '复制附件并归档')
  assert.equal(toast()?.textContent, '复制失败，请重试')
  assert.equal(openRows(app.popover).length, 2, 'failed attachment copy keeps the note open')

  // Host clipboard succeeds, archive write fails -> reports copiedArchiveFailed and keeps note open.
  failFiles = false
  failSave = true
  await pressRowButton(app.act, openRows(app.popover)[0], '复制附件并归档')
  await app.settle(320)
  assert.equal(hostClipboardCalls.length, 1)
  assert.deepEqual(hostClipboardCalls[0].map(a => a.name), ['shot-a.png', 'spec.pdf'])
  assert.equal(toast()?.textContent, '已复制，归档失败，请重试')
  assert.equal(openRows(app.popover).length, 2)

  // Retry succeeds -> archives the intact original note (full text + all attachments).
  failSave = false
  await pressRowButton(app.act, openRows(app.popover)[0], '复制附件并归档')
  await app.settle(30)
  assert.equal(toast()?.textContent, '已复制并归档')
  assert.equal(openRows(app.popover).length, 1)

  // Expand Archived and confirm the archived note kept its full text and both attachments.
  await app.act(async () => {
    app.popover.querySelector<HTMLButtonElement>('.dsh-an-doneHead .dsh-an-doneToggle')?.click()
  })
  assert.equal(doneRows(app.popover).length, 1)
  assert.equal(textOf(doneRows(app.popover)[0]), '请核对附件')
  assert.equal(attachmentCount(doneRows(app.popover)[0]), 2)

  // Pure multi-attachment note copies all attachments and archives in one click on local desktop.
  await pressRowButton(app.act, openRows(app.popover)[0], '复制附件并归档')
  assert.equal(hostClipboardCalls.length, 3)
  assert.equal(openRows(app.popover).length, 0)
  assert.equal(doneRows(app.popover).length, 2)
  await app.dispose()
})

test('纯浏览器端：混合多图便笺递归逐件复制，撤销一键恢复，仅剩非图片退化为归档', async t => {
  const { app, store, copiedTexts, copiedImages } = await bootHostApp(t, {
    localDesktop: false,
    enableBrowserImage: true,
    notes: [
      { id: 'imgs', text: '两张图', attachments: [PNG_A.meta, PNG_B.meta], done: false, createdAt: 2, updatedAt: 2 },
      { id: 'mixed-pdf', text: '看报告', attachments: [PDF_C.meta], done: false, createdAt: 1, updatedAt: 1 },
    ],
  })

  await app.open()
  await app.settle(30)
  const toast = () => app.document.querySelector('[data-test-toast]')

  // Step 1: peel text.
  await pressRowButton(app.act, openRows(app.popover)[0], '复制正文')
  assert.deepEqual(copiedTexts, ['两张图'])
  assert.equal(textOf(openRows(app.popover)[0]), '')
  assert.equal(attachmentCount(openRows(app.popover)[0]), 2)
  assert.ok(rowButton(openRows(app.popover)[0], '复制附件')?.querySelector('[data-test-icon="copy"]'))

  // Step 2: peel first image.
  await pressRowButton(app.act, openRows(app.popover)[0], '复制附件')
  assert.equal(copiedImages.length, 1)
  assert.equal(copiedImages[0].size, PNG_A.bytes.length)
  assert.equal(toast()?.textContent, '已复制附件')
  assert.equal(attachmentCount(openRows(app.popover)[0]), 1)
  assert.ok(rowButton(openRows(app.popover)[0], '复制附件并归档')?.querySelector('[data-test-icon="archive"]'))

  // Mid-way Undo restores text AND both images in one click.
  await pressRowButton(app.act, openRows(app.popover)[0], '撤销')
  assert.equal(textOf(openRows(app.popover)[0]), '两张图')
  assert.equal(attachmentCount(openRows(app.popover)[0]), 2)
  assert.equal(rowButton(openRows(app.popover)[0], '撤销'), undefined)

  // Complete all 3 steps to archive intact note.
  await pressRowButton(app.act, openRows(app.popover)[0], '复制正文')
  await pressRowButton(app.act, openRows(app.popover)[0], '复制附件')
  await pressRowButton(app.act, openRows(app.popover)[0], '复制附件并归档')
  assert.equal(copiedImages.length, 3)
  assert.equal(toast()?.textContent, '已复制并归档')
  assert.equal(openRows(app.popover).length, 1)
  const archivedImgs = (await store.snapshot()).data.workspaces[UNASSIGNED].items.find((n: any) => n.id === 'imgs')
  assert.equal(archivedImgs.done, true)
  assert.equal(archivedImgs.text, '两张图')
  assert.equal(archivedImgs.attachments.length, 2)

  // Text + PDF on Web: step 1 peels text, remaining PDF degrades to plain 归档 without touching clipboard.
  await pressRowButton(app.act, openRows(app.popover)[0], '复制正文')
  assert.equal(textOf(openRows(app.popover)[0]), '')
  assert.equal(attachmentCount(openRows(app.popover)[0]), 1)
  assert.ok(rowButton(openRows(app.popover)[0], '归档'))
  await pressRowButton(app.act, openRows(app.popover)[0], '归档')
  assert.equal(toast()?.textContent, '已归档')
  assert.equal(openRows(app.popover).length, 0)
  const archivedPdf = (await store.snapshot()).data.workspaces[UNASSIGNED].items.find((n: any) => n.id === 'mixed-pdf')
  assert.equal(archivedPdf.done, true)
  assert.equal(archivedPdf.text, '看报告')
  assert.equal(archivedPdf.attachments.length, 1)
  await app.dispose()
})

test('消费进度进行中点退回会操作完整原便笺并清除进度', async t => {
  const { app } = await bootHostApp(t, {
    localDesktop: true,
    notes: [
      { id: 'recall-me', text: '完整正文', attachments: [PNG_A.meta], done: false, createdAt: 1, updatedAt: 1 },
    ],
  })

  await app.open()
  await app.settle(30)
  await pressRowButton(app.act, openRows(app.popover)[0], '复制正文')
  assert.equal(textOf(openRows(app.popover)[0]), '')

  await pressRowButton(app.act, openRows(app.popover)[0], '退回')
  const composer = app.popover.querySelector<HTMLTextAreaElement>('.dsh-an-input')!
  assert.equal(composer.value, '完整正文', 'recall brings back the intact original text')
  assert.equal(app.popover.querySelectorAll('.dsh-an-add .dsh-an-attachment').length, 1, 'and its attachment')
  assert.equal(openRows(app.popover).length, 0)
  await app.dispose()
})
