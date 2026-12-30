import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import test from 'node:test'
import { registerAttachmentRoute } from '../host/attachment-route.js'
import {
  ATTACHMENT_CLIPBOARD_PATH,
  registerAttachmentClipboardRoute,
  uniqueStageNames,
} from '../host/clipboard-route.js'

const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

async function fixture(t: test.TestContext, options: {
  backend?: string
  legacyBackend?: string
  supported?: boolean
  env?: NodeJS.ProcessEnv
  writeFiles?: (paths: readonly string[]) => Promise<void>
} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'sideby-clipboard-'))
  const jsonRoot = join(root, 'store')
  const sidecarDir = join(jsonRoot, 'dsh-sideby-note-attachments')
  const routes = new Map<string, (req: any, res: any) => Promise<void>>()
  const ctx = {
    get(name: string) {
      if (name === 'connection') return {
        admit(req: any) {
          if (req.headers['sec-fetch-site'] === 'cross-site') return { rejection: 403 }
          return req.headers.cookie === 'session=fixture' ? { peer: {} } : { rejection: 401 }
        },
      }
      if (name === 'storage') return { backend: new Map([['json', { root: jsonRoot }]]) }
      if (name === 'storageDomain') return {
        config: { backend: 'default', routes: { sideby_note: options.backend ?? 'json', aside_note: options.legacyBackend } },
      }
    },
  }
  const serverFace = {
    register(route: any) {
      assert.equal(route.kind, 'exact')
      routes.set(route.path, route.handler)
      return () => routes.delete(route.path)
    },
  }
  const written: string[][] = []
  const disposeAttachments = registerAttachmentRoute(serverFace as never, ctx as never)
  const disposeClipboard = registerAttachmentClipboardRoute(serverFace as never, ctx as never, {
    env: options.env ?? {},
    supported: () => options.supported ?? true,
    writeFiles: options.writeFiles ?? (async paths => { written.push([...paths]) }),
  })

  const pending = new Set<Promise<void>>()
  const server = createServer((req, res) => {
    const handler = routes.get(new URL(req.url ?? '', 'http://localhost').pathname)
    if (!handler) return res.writeHead(404).end()
    const handled = handler(req, res)
    pending.add(handled)
    handled.finally(() => pending.delete(handled)).catch(error => res.destroy(error))
  }).listen(0, '127.0.0.1')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    await Promise.allSettled(pending)
    disposeClipboard?.()
    disposeAttachments?.()
    assert.equal(routes.has(ATTACHMENT_CLIPBOARD_PATH), false)
    await rm(root, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const address = server.address() as { port: number }
  const origin = `http://127.0.0.1:${address.port}`

  const upload = async (bytes: Buffer | string, name: string, type = 'application/octet-stream') => {
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
    const response = await fetch(`${origin}/dsh-sideby-note/attachments`, {
      method: 'POST',
      headers: { cookie: 'session=fixture', 'content-type': 'application/octet-stream' },
      body: buf,
    })
    assert.equal(response.status, 200)
    const { id } = await response.json() as { id: string }
    return { id, name, type, size: buf.length }
  }

  const getStatus = (headers: Record<string, string> = { cookie: 'session=fixture' }) =>
    fetch(`${origin}${ATTACHMENT_CLIPBOARD_PATH}`, { method: 'GET', headers })

  const copyFiles = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${origin}${ATTACHMENT_CLIPBOARD_PATH}`, {
      method: 'POST',
      headers: { cookie: 'session=fixture', 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })

  return { sidecarDir, written, upload, getStatus, copyFiles, origin }
}

test('新域改用定制后端时，旧 JSON 附件可读取与复制，新上传不写旧目录', async t => {
  const { sidecarDir, copyFiles, origin, written } = await fixture(t, { backend: 'memory', legacyBackend: 'json' })
  const bytes = Buffer.from('legacy attachment')
  const id = digest(bytes)
  await mkdir(sidecarDir, { recursive: true })
  await writeFile(join(sidecarDir, id), bytes)
  const endpoint = `${origin}/dsh-sideby-note/attachments`
  const headers = { cookie: 'session=fixture', 'content-type': 'application/octet-stream' }
  assert.deepEqual(Buffer.from(await (await fetch(`${endpoint}?id=${id}`, { headers })).arrayBuffer()), bytes)
  const res = await copyFiles({ attachments: [{ id, name: 'note.txt', type: 'text/plain', size: bytes.length }] })
  assert.equal(res.status, 200)
  assert.deepEqual(await readFile(written[0][0]), bytes)
  assert.equal((await fetch(endpoint, { method: 'POST', headers, body: 'new' })).status, 503)
  assert.deepEqual(await readFile(join(sidecarDir, id)), bytes)
})

test('uniqueStageNames sanitizes paths, reserved names and case-insensitive duplicates', () => {
  assert.deepEqual(
    uniqueStageNames([
      { name: '../../secret.txt' },
      { name: 'photo.png' },
      { name: 'Photo.PNG' },
      { name: 'CON.txt' },
      { name: '   ...   ' },
      { name: '中文 报告 (final).pdf' },
    ]),
    [
      '_.._secret.txt',
      'photo.png',
      'Photo (2).PNG',
      '_CON.txt',
      'attachment',
      '中文 报告 (final).pdf',
    ],
  )
})

test('宿主文件剪贴板按原始文件名物化多附件、独立于原件删除并裁剪旧批次', async t => {
  const { sidecarDir, written, upload, getStatus, copyFiles } = await fixture(t)
  const probe = await getStatus()
  assert.equal(probe.status, 200)
  assert.deepEqual(await probe.json(), { ok: true, supported: true })

  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
  const pdfBytes = Buffer.from('%PDF-1.7 test payload')
  const a1 = await upload(pngBytes, 'shot.png', 'image/png')
  const a2 = await upload(pngBytes, 'Shot.PNG', 'image/png')
  const a3 = await upload(pdfBytes, '报告.pdf', 'application/pdf')

  const res = await copyFiles({ attachments: [a1, a2, a3] })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { ok: true, count: 3 })
  assert.equal(written.length, 1)
  assert.deepEqual(written[0].map(p => basename(p)), ['shot.png', 'Shot (2).PNG', '报告.pdf'])
  assert.deepEqual(await readFile(written[0][0]), pngBytes)
  assert.deepEqual(await readFile(written[0][2]), pdfBytes)

  // Unlinking the original blob (as archive clear-done GC would) leaves staged files intact.
  await unlink(join(sidecarDir, a3.id))
  assert.deepEqual(await readFile(written[0][2]), pdfBytes)

  // Repeated writes keep only the newest bounded staging batches.
  for (let i = 0; i < 4; i += 1) {
    const next = await copyFiles({ attachments: [a1] })
    assert.equal(next.status, 200)
  }
  const stageRoot = join(sidecarDir, '.clipboard')
  const remainingBatches = await readdir(stageRoot)
  assert.ok(remainingBatches.length <= 3, `expected at most 3 staging batches, found ${remainingBatches.length}`)
})

test('宿主文件剪贴板拒绝未授权、代理转发、SSH、无效负载与缺失原件，写入失败时清理临时目录', async t => {
  let failWrite = false
  const { sidecarDir, upload, getStatus, copyFiles, origin } = await fixture(t, {
    writeFiles: async () => {
      if (failWrite) throw new Error('osascript failed')
    },
  })
  const att = await upload('hello', 'note.txt', 'text/plain')

  // Auth and method checks.
  assert.equal((await getStatus({})).status, 401)
  assert.equal((await copyFiles({ attachments: [att] }, { cookie: '' })).status, 401)
  assert.equal((await copyFiles({ attachments: [att] }, { 'sec-fetch-site': 'cross-site' })).status, 403)
  const putRes = await fetch(`${origin}${ATTACHMENT_CLIPBOARD_PATH}`, { method: 'PUT', headers: { cookie: 'session=fixture' } })
  assert.equal(putRes.status, 405)
  assert.equal(putRes.headers.get('allow'), 'GET, POST')

  // Forwarded / proxied traffic is treated as remote.
  const forwardedProbe = await getStatus({ cookie: 'session=fixture', 'x-forwarded-for': '203.0.113.5' })
  assert.deepEqual(await forwardedProbe.json(), { ok: true, supported: false })
  const forwardedPost = await copyFiles({ attachments: [att] }, { 'x-forwarded-for': '203.0.113.5' })
  assert.equal(forwardedPost.status, 403)
  assert.equal((await forwardedPost.json()).code, 'CLIPBOARD_REMOTE')

  // Bad requests.
  assert.equal((await copyFiles('{', { 'content-type': 'application/json' })).status, 400)
  assert.equal((await copyFiles({ attachments: [] })).status, 400)
  assert.equal((await copyFiles({ attachments: [{ ...att, id: 'not-a-hash' }] })).status, 400)
  assert.equal((await copyFiles({ attachments: Array.from({ length: 11 }, () => att) })).status, 400)

  // Missing blob or size mismatch.
  const missing = { id: digest('missing'), name: 'missing.txt', type: 'text/plain', size: 7 }
  const missingRes = await copyFiles({ attachments: [missing] })
  assert.equal(missingRes.status, 404)
  assert.equal((await missingRes.json()).code, 'ATTACHMENT_NOT_FOUND')
  assert.equal((await copyFiles({ attachments: [{ ...att, size: att.size + 1 }] })).status, 404)

  // Symlink inside sidecar must be refused.
  const linkId = digest('symlink-target')
  const outside = join(sidecarDir, '.outside')
  await writeFile(outside, 'secret')
  await symlink(outside, join(sidecarDir, linkId))
  assert.equal((await copyFiles({ attachments: [{ id: linkId, name: 'x.txt', type: 'text/plain', size: 6 }] })).status, 404)

  // Failed OS clipboard write cleans up its staging batch immediately.
  failWrite = true
  const writeFailed = await copyFiles({ attachments: [att] })
  assert.equal(writeFailed.status, 502)
  assert.equal((await writeFailed.json()).code, 'CLIPBOARD_WRITE_FAILED')
  const stageEntries = await readdir(join(sidecarDir, '.clipboard')).catch(() => [])
  assert.deepEqual(stageEntries, [], 'failed clipboard write must remove its staging directory')

  // SSH session disables local clipboard cleanly.
  const ssh = await fixture(t, { env: { SSH_CONNECTION: '1.2.3.4 1234 5.6.7.8 22' } })
  assert.deepEqual(await (await ssh.getStatus()).json(), { ok: true, supported: false })
  assert.equal((await ssh.copyFiles({ attachments: [att] })).status, 403)

  // Non-JSON store backend reports unsupported and 503 on POST.
  const mem = await fixture(t, { backend: 'memory' })
  assert.deepEqual(await (await mem.getStatus()).json(), { ok: true, supported: false })
  assert.equal((await mem.copyFiles({ attachments: [att] })).status, 503)

  // Unsupported platform reports unsupported and 503 on POST.
  const unsupported = await fixture(t, { supported: false })
  assert.deepEqual(await (await unsupported.getStatus()).json(), { ok: true, supported: false })
  assert.equal((await unsupported.copyFiles({ attachments: [att] })).status, 503)

  // Non-directory or symlinked sidecar directory must fail with 502 instead of following the link or returning 404.
  const badSidecar = await fixture(t)
  await mkdir(dirname(badSidecar.sidecarDir), { recursive: true })
  await writeFile(badSidecar.sidecarDir, 'not-a-dir')
  const nonDirRes = await badSidecar.copyFiles({ attachments: [att] })
  assert.equal(nonDirRes.status, 502)
  assert.equal((await nonDirRes.json()).code, 'CLIPBOARD_FAILED')
})
