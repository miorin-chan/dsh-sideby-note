import assert from 'node:assert/strict'
import test from 'node:test'
import {
  advanceCopyProgress,
  EMPTY_COPY_PROGRESS,
  planCopyArchiveStep,
  remainingNoteView,
  type ClipboardCapabilities,
} from '../src/client/domain/takeout.ts'

const att = (char: string, name: string, type: string) => ({
  id: char.repeat(64),
  name,
  type,
  size: 100,
})

const imgA = att('a', 'first.png', 'image/png')
const imgB = att('b', 'second.jpg', 'image/jpeg')
const pdf = att('c', 'report.pdf', 'application/pdf')

const LOCAL: ClipboardCapabilities = { hostFiles: true, browserImage: true }
const WEB: ClipboardCapabilities = { hostFiles: false, browserImage: true }
const FALLBACK: ClipboardCapabilities = { hostFiles: false, browserImage: false }

test('纯文本便笺在任意环境下都一次复制并归档', () => {
  const note = { text: '只是一行字', attachments: [] }
  for (const cap of [LOCAL, WEB, FALLBACK]) {
    assert.deepEqual(planCopyArchiveStep(note, undefined, cap), {
      kind: 'copy-text-and-archive',
      text: '只是一行字',
    })
  }
})

test('本机环境：正文+多附件两步走完，纯附件一步走完', () => {
  const mixed = { text: '看这几个文件', attachments: [pdf, imgA, imgB] }
  const step1 = planCopyArchiveStep(mixed, undefined, LOCAL)
  assert.deepEqual(step1, { kind: 'peel-text', text: '看这几个文件' })

  const after1 = advanceCopyProgress(undefined, step1)
  const view1 = remainingNoteView(mixed, after1)
  assert.equal(view1.text, '')
  assert.equal(view1.hasProgress, true)
  assert.deepEqual(view1.attachments.map(entry => entry.attachment), [pdf, imgA, imgB])

  const step2 = planCopyArchiveStep(mixed, after1, LOCAL)
  assert.deepEqual(step2, { kind: 'copy-files-and-archive', attachments: [pdf, imgA, imgB] })

  const pureAttachments = { text: '', attachments: [pdf, imgA] }
  assert.deepEqual(planCopyArchiveStep(pureAttachments, undefined, LOCAL), {
    kind: 'copy-files-and-archive',
    attachments: [pdf, imgA],
  })
})

test('纯浏览器环境：正文后递归逐张取图，最后一张一并归档', () => {
  const note = { text: '两张截图', attachments: [imgA, imgB] }
  const s1 = planCopyArchiveStep(note, EMPTY_COPY_PROGRESS, WEB)
  assert.deepEqual(s1, { kind: 'peel-text', text: '两张截图' })

  const p1 = advanceCopyProgress(EMPTY_COPY_PROGRESS, s1)
  const s2 = planCopyArchiveStep(note, p1, WEB)
  assert.deepEqual(s2, { kind: 'peel-image', entry: { attachment: imgA, index: 0 } })

  const p2 = advanceCopyProgress(p1, s2)
  assert.deepEqual(remainingNoteView(note, p2).attachments.map(entry => entry.attachment), [imgB])
  const s3 = planCopyArchiveStep(note, p2, WEB)
  assert.deepEqual(s3, { kind: 'copy-image-and-archive', entry: { attachment: imgB, index: 1 } })
})

test('纯浏览器环境：混有非图片文件时先剥可复制图片，仅剩非图片退化为仅归档', () => {
  const note = { text: '合同和截图', attachments: [pdf, imgA] }
  const s1 = planCopyArchiveStep(note, undefined, WEB)
  assert.deepEqual(s1, { kind: 'peel-text', text: '合同和截图' })

  const p1 = advanceCopyProgress(undefined, s1)
  // Two attachments remain (pdf + imgA), so peeling imgA leaves pdf visible instead of archiving early.
  const s2 = planCopyArchiveStep(note, p1, WEB)
  assert.deepEqual(s2, { kind: 'peel-image', entry: { attachment: imgA, index: 1 } })

  const p2 = advanceCopyProgress(p1, s2)
  const view2 = remainingNoteView(note, p2)
  assert.deepEqual(view2.attachments.map(entry => entry.attachment), [pdf])
  assert.deepEqual(planCopyArchiveStep(note, p2, WEB), { kind: 'archive-only' })
})

test('非宿主/无浏览器图片剪贴板能力时：先取正文再纯归档，纯附件直接归档', () => {
  const mixed = { text: '带图', attachments: [imgA] }
  const s1 = planCopyArchiveStep(mixed, undefined, FALLBACK)
  assert.deepEqual(s1, { kind: 'peel-text', text: '带图' })
  const p1 = advanceCopyProgress(undefined, s1)
  assert.deepEqual(planCopyArchiveStep(mixed, p1, FALLBACK), { kind: 'archive-only' })

  assert.deepEqual(planCopyArchiveStep({ text: '', attachments: [imgA] }, undefined, FALLBACK), {
    kind: 'archive-only',
  })
})

test('越界或无关的进度索引被安全忽略', () => {
  const note = { text: '', attachments: [imgA] }
  const view = remainingNoteView(note, { text: true, attachments: [-1, 5] })
  assert.equal(view.hasProgress, false)
  assert.equal(view.attachments.length, 1)
})
