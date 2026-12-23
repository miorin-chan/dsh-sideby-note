import assert from 'node:assert/strict'
import test from 'node:test'
import {
  hostFileClipboardSupported,
  probeHostFileClipboard,
  resetHostFileClipboard,
} from '../src/client/domain/clipboard.ts'
import {
  advanceCopyProgress,
  planCopyArchiveStep,
  remainingNoteView,
  type ClipboardCapabilities,
} from '../src/client/domain/takeout.ts'

const att = (char: string, name: string, type: string) => ({ id: char.repeat(64), name, type, size: 100 })
const imgA = att('a', 'first.png', 'image/png')
const imgB = att('b', 'second.jpg', 'image/jpeg')
const pdf = att('c', 'report.pdf', 'application/pdf')

const LOCAL: ClipboardCapabilities = { hostFiles: true, browserImage: true }
const WEB: ClipboardCapabilities = { hostFiles: false, browserImage: true }
const FALLBACK: ClipboardCapabilities = { hostFiles: false, browserImage: false }

test('纯文本便笺在任意环境下都一次复制并归档', () => {
  const note = { text: '只是一行字', attachments: [] }
  for (const cap of [LOCAL, WEB, FALLBACK]) {
    assert.deepEqual(planCopyArchiveStep(note, undefined, cap), { kind: 'text', text: '只是一行字', archive: true })
  }
})

test('本机环境：正文+多附件两步走完，纯附件一步走完', () => {
  const mixed = { text: '看这几个文件', attachments: [pdf, imgA, imgB] }
  const s1 = planCopyArchiveStep(mixed, undefined, LOCAL)
  assert.deepEqual(s1, { kind: 'text', text: '看这几个文件', archive: false })
  const p1 = advanceCopyProgress(undefined, s1)
  const view1 = remainingNoteView(mixed, p1)
  assert.equal(view1.text, '')
  assert.equal(view1.hasProgress, true)
  assert.deepEqual(view1.attachments.map(e => e.attachment), [pdf, imgA, imgB])
  assert.deepEqual(planCopyArchiveStep(mixed, p1, LOCAL), { kind: 'files', attachments: [pdf, imgA, imgB], archive: true })
  assert.deepEqual(planCopyArchiveStep({ text: '', attachments: [pdf, imgA] }, undefined, LOCAL), {
    kind: 'files',
    attachments: [pdf, imgA],
    archive: true,
  })
})

test('纯浏览器环境：正文后递归逐张取图，混有非图片时仅剩非图片退化为归档', () => {
  const imgs = { text: '两张截图', attachments: [imgA, imgB] }
  const s1 = planCopyArchiveStep(imgs, undefined, WEB)
  assert.deepEqual(s1, { kind: 'text', text: '两张截图', archive: false })
  const p1 = advanceCopyProgress(undefined, s1)
  const s2 = planCopyArchiveStep(imgs, p1, WEB)
  assert.deepEqual(s2, { kind: 'image', attachment: imgA, index: 0, archive: false })
  const p2 = advanceCopyProgress(p1, s2)
  assert.deepEqual(planCopyArchiveStep(imgs, p2, WEB), { kind: 'image', attachment: imgB, index: 1, archive: true })

  const mixed = { text: '合同和截图', attachments: [pdf, imgA] }
  const mp1 = advanceCopyProgress(undefined, planCopyArchiveStep(mixed, undefined, WEB))
  const ms2 = planCopyArchiveStep(mixed, mp1, WEB)
  assert.deepEqual(ms2, { kind: 'image', attachment: imgA, index: 1, archive: false })
  const mp2 = advanceCopyProgress(mp1, ms2)
  assert.deepEqual(remainingNoteView(mixed, mp2).attachments.map(e => e.attachment), [pdf])
  assert.deepEqual(planCopyArchiveStep(mixed, mp2, WEB), { kind: 'none', archive: true })
})

test('非宿主/无浏览器图片能力与越界进度索引的回退', () => {
  const mixed = { text: '带图', attachments: [imgA] }
  const s1 = planCopyArchiveStep(mixed, undefined, FALLBACK)
  assert.deepEqual(s1, { kind: 'text', text: '带图', archive: false })
  const p1 = advanceCopyProgress(undefined, s1)
  assert.deepEqual(planCopyArchiveStep(mixed, p1, FALLBACK), { kind: 'none', archive: true })
  assert.deepEqual(planCopyArchiveStep({ text: '', attachments: [imgA] }, undefined, FALLBACK), { kind: 'none', archive: true })

  const view = remainingNoteView({ text: '', attachments: [imgA] }, { text: true, attachments: [-1, 5] })
  assert.equal(view.hasProgress, false)
  assert.equal(view.attachments.length, 1)
})

test('probeHostFileClipboard(true) 发起新探测且忽略过期的在途结果', async t => {
  const prevFetch = globalThis.fetch
  const prevDesktop = (globalThis as { dshDesktop?: unknown }).dshDesktop
  const first = Promise.withResolvers<Response>()
  const second = Promise.withResolvers<Response>()
  let calls = 0
  ;(globalThis as { dshDesktop?: unknown }).dshDesktop = { protocolVersion: 1 }
  globalThis.fetch = (() => {
    calls += 1
    return calls === 1 ? first.promise : second.promise
  }) as typeof fetch
  t.after(() => {
    resetHostFileClipboard()
    globalThis.fetch = prevFetch
    if (prevDesktop === undefined) delete (globalThis as { dshDesktop?: unknown }).dshDesktop
    else (globalThis as { dshDesktop?: unknown }).dshDesktop = prevDesktop
  })

  resetHostFileClipboard()
  const stale = probeHostFileClipboard()
  const fresh = probeHostFileClipboard(true)
  assert.equal(calls, 2, 'force=true must start a fresh probe instead of reusing an in-flight one')

  second.resolve({ ok: true, json: async () => ({ ok: true, supported: true }) } as Response)
  assert.equal(await fresh, true)
  assert.equal(hostFileClipboardSupported(), true)

  // Stale first probe resolving late with supported=false must not overwrite the newer result.
  first.resolve({ ok: true, json: async () => ({ ok: true, supported: false }) } as Response)
  await stale
  assert.equal(hostFileClipboardSupported(), true)
})
