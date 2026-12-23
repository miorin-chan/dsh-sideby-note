import assert from 'node:assert/strict'
import test from 'node:test'
import {
  attachmentExtension,
  attachmentUrl,
  dragSourceFor,
  saveMediaTypeFor,
} from '../src/client/domain/attachments.ts'

test('attachmentExtension extracts safe trailing suffixes and rejects extensionless or hidden names', () => {
  assert.equal(attachmentExtension('report.pdf'), 'pdf')
  assert.equal(attachmentExtension('notes.md'), 'md')
  assert.equal(attachmentExtension('archive.tar.gz'), 'gz')
  assert.equal(attachmentExtension('file_v2.c_1'), 'c_1')
  assert.equal(attachmentExtension('Makefile'), undefined)
  assert.equal(attachmentExtension('.env'), undefined)
  assert.equal(attachmentExtension('trailing.'), undefined)
  assert.equal(attachmentExtension('weird.ex t'), undefined)
})

test('saveMediaTypeFor keeps concrete MIME types while protecting extensions from generic fallback rewriting', () => {
  assert.equal(saveMediaTypeFor({ name: 'report.pdf', type: 'application/pdf' }), 'application/pdf')
  assert.equal(saveMediaTypeFor({ name: 'clip.mp4', type: 'video/mp4' }), 'video/mp4')
  assert.equal(saveMediaTypeFor({ name: 'notes.md', type: 'text/plain' }), '')
  assert.equal(saveMediaTypeFor({ name: 'script.py', type: 'text/plain' }), '')
  assert.equal(saveMediaTypeFor({ name: 'notes.md', type: 'application/octet-stream' }), '')
  assert.equal(saveMediaTypeFor({ name: 'Makefile', type: 'application/octet-stream' }), '')
  assert.equal(saveMediaTypeFor({ name: 'README', type: 'text/plain' }), 'text/plain')
  assert.equal(saveMediaTypeFor({ name: 'scan', type: 'application/pdf' }), 'application/pdf')
})

test('dragSourceFor preserves original suffix and MIME while avoiding .bin suffix on extensionless files', async () => {
  const mdBlob = new Blob(['# doc'], { type: 'text/plain' })
  const mdSource = dragSourceFor({ name: 'notes.md', type: 'text/plain' }, mdBlob)
  assert.equal(mdSource.kind, 'blob')
  assert.equal(mdSource.name, 'notes.md')
  assert.equal(mdSource.mediaType, 'text/plain')
  assert.equal(mdSource.outputExtension, 'md')
  assert.equal(mdSource.blob.type, 'text/plain')
  assert.equal(await mdSource.blob.text(), '# doc')

  const makeBlob = new Blob(['all:'], { type: 'application/octet-stream' })
  const makeSource = dragSourceFor({ name: 'Makefile', type: 'application/octet-stream' }, makeBlob)
  assert.equal(makeSource.name, 'Makefile')
  assert.equal(makeSource.mediaType, '')
  assert.equal(makeSource.outputExtension, undefined)
  assert.equal(makeSource.blob.type, '')
  assert.equal(await makeSource.blob.text(), 'all:')

  const pdfBlob = new Blob(['%PDF'], { type: 'application/pdf' })
  const pdfSource = dragSourceFor({ name: 'scan', type: 'application/pdf' }, pdfBlob)
  assert.equal(pdfSource.name, 'scan')
  assert.equal(pdfSource.mediaType, 'application/pdf')
  assert.equal(pdfSource.outputExtension, undefined)
  assert.equal(pdfSource.blob.type, 'application/pdf')
})

test('attachmentUrl builds an absolute URL even without browser document/location globals', () => {
  const id = 'a'.repeat(64)
  assert.equal(attachmentUrl(id), `http://localhost/dsh-sideby-note/attachments?id=${id}`)
})
