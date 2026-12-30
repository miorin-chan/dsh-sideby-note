/**
 * Local-only host endpoint for copying saved attachments onto the OS file clipboard.
 *
 * Blobs live on disk under extensionless SHA-256 names; each batch is CoW-cloned
 * (or copied) into `.clipboard/<batch>/` with sanitized, deduplicated filenames
 * so receiving apps keep names/extensions even if archived notes are cleared.
 */
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { accessSync, constants as fsConstants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, rm } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { delimiter, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import type { WebServer } from '@deepseek-ai/dsh-host-webserver'
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, normalizeAttachments, type NoteAttachment } from './attachment-metadata.js'
import { ATTACHMENT_SIDECAR } from './attachment-route.js'
import { BodyError, JSON_BODY_LIMIT, readJsonBody, requestRejection, sendJson } from './http.js'
import { attachmentReadPath } from './store-route.js'

const execFileAsync = promisify(execFile)

export const ATTACHMENT_CLIPBOARD_PATH = '/dsh-sideby-note/attachments/clipboard'
const STAGE_DIR = '.clipboard'
const MAX_BATCHES = 3
const TIMEOUT_MS = 5000
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu

const MACOS_JXA = [
  "ObjC.import('AppKit');",
  'function run(argv) {',
  '  const pb = $.NSPasteboard.generalPasteboard;',
  "  if (!pb || pb.isNil()) throw new Error('NSPasteboard unavailable');",
  '  const before = Number(pb.changeCount);',
  '  pb.clearContents;',
  '  const urls = $.NSMutableArray.array;',
  '  for (const p of argv) urls.addObject($.NSURL.fileURLWithPath($(p)));',
  "  if (!pb.writeObjects(urls) || Number(pb.changeCount) === before) throw new Error('NSPasteboard write failed');",
  '}',
].join('\n')

const WINDOWS_PS = '[Console]::InputEncoding=[System.Text.Encoding]::UTF8;$i=@([Console]::In.ReadToEnd()|ConvertFrom-Json);if(!$i.Count){exit 1};Set-Clipboard -Path $i'

class RouteError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}

export interface AttachmentClipboardOptions {
  readonly platform?: NodeJS.Platform
  readonly env?: NodeJS.ProcessEnv
  readonly supported?: () => boolean
  readonly writeFiles?: (paths: readonly string[]) => Promise<void>
}

const isFsError = (error: unknown, ...codes: string[]) =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' && codes.includes(error.code)

function findExecutable(binary: string, pathValue: string | undefined): string | undefined {
  for (const dir of (pathValue ?? '').split(delimiter)) {
    if (!dir) continue
    const full = join(dir, binary)
    try { accessSync(full, fsConstants.X_OK); return full } catch { /* next */ }
  }
  return undefined
}

function linuxTool(env: NodeJS.ProcessEnv) {
  if (env.WAYLAND_DISPLAY) {
    const cmd = findExecutable('wl-copy', env.PATH)
    if (cmd) return { cmd, args: ['--type', 'text/uri-list'] }
  }
  if (env.DISPLAY) {
    const cmd = findExecutable('xclip', env.PATH)
    if (cmd) return { cmd, args: ['-selection', 'clipboard', '-t', 'text/uri-list', '-i'] }
  }
  return undefined
}

function runWithStdin(cmd: string, args: readonly string[], input: string, env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, signal: AbortSignal.timeout(TIMEOUT_MS) })
    child.once('error', reject)
    child.once('close', code => code === 0 ? resolve() : reject(new Error(`clipboard command exited ${code}`)))
    child.stdin.once('error', () => {})
    child.stdin.end(input, 'utf8')
  })
}

const defaultSupported = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv) =>
  platform === 'darwin' || platform === 'win32' || (platform === 'linux' && linuxTool(env) !== undefined)

async function defaultWriteFiles(paths: readonly string[], platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Promise<void> {
  if (platform === 'darwin') {
    await execFileAsync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MACOS_JXA, '--', ...paths], { timeout: TIMEOUT_MS, env })
    return
  }
  if (platform === 'win32') {
    await runWithStdin('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', WINDOWS_PS], JSON.stringify(paths), env)
    return
  }
  const tool = platform === 'linux' ? linuxTool(env) : undefined
  if (!tool) throw new Error(`unsupported clipboard platform: ${platform}`)
  await runWithStdin(tool.cmd, tool.args, `${paths.map(p => pathToFileURL(p).href).join('\r\n')}\r\n`, env)
}

/** Accept only direct local loopback traffic from a non-SSH host session. */
export function isLocalClipboardRequest(request: IncomingMessage, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return false
  if (request.headers['x-forwarded-for'] || request.headers.forwarded || request.headers['x-real-ip']) return false
  const remote = request.socket?.remoteAddress
  return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
}

/** Sanitize and case-insensitively deduplicate attachment filenames for one staging batch. */
export function uniqueStageNames(attachments: readonly Pick<NoteAttachment, 'name'>[]): string[] {
  const seen = new Set<string>()
  return attachments.map(({ name }) => {
    const clean = name.replace(/[<>:"/\\|?*\x00-\x1f]/gu, '_').replace(/^[. ]+|[. ]+$/gu, '') || 'attachment'
    const dot = clean.lastIndexOf('.')
    const hasExt = dot > 0 && dot < clean.length - 1
    let stem = hasExt ? clean.slice(0, dot) : clean
    const ext = hasExt ? clean.slice(dot) : ''
    if (WINDOWS_RESERVED.test(stem)) stem = `_${stem}`
    stem = stem.slice(0, Math.max(1, 200 - ext.length))
    let candidate = `${stem}${ext}`
    for (let suffix = 2; seen.has(candidate.toLowerCase()); suffix += 1) candidate = `${stem} (${suffix})${ext}`
    seen.add(candidate.toLowerCase())
    return candidate
  })
}

function parseAttachments(body: unknown): NoteAttachment[] {
  const raw = body && typeof body === 'object' && 'attachments' in body && Array.isArray(body.attachments) ? body.attachments : null
  if (!raw || raw.length === 0 || raw.length > MAX_ATTACHMENTS) {
    throw new RouteError(400, 'CLIPBOARD_BAD_REQUEST', `expected 1 to ${MAX_ATTACHMENTS} attachments`)
  }
  return raw.map(item => {
    const [normalized] = normalizeAttachments([item])
    if (!normalized) throw new RouteError(400, 'CLIPBOARD_BAD_REQUEST', 'invalid attachment metadata')
    return normalized
  })
}

async function stageAttachments(sidecarDir: string, attachments: readonly NoteAttachment[]) {
  const dirInfo = await lstat(sidecarDir).catch(error => {
    if (isFsError(error, 'ENOENT')) throw new RouteError(404, 'ATTACHMENT_NOT_FOUND', 'attachment not found')
    throw error
  })
  if (!dirInfo.isDirectory()) throw new RouteError(502, 'CLIPBOARD_FAILED', 'attachment sidecar is not a directory')

  const stageRoot = join(sidecarDir, STAGE_DIR)
  const batchId = `${Date.now().toString(36).padStart(10, '0')}-${randomUUID().slice(0, 8)}`
  const batchDir = join(stageRoot, batchId)
  const names = uniqueStageNames(attachments)
  const paths: string[] = []
  let created = false
  try {
    for (let i = 0; i < attachments.length; i += 1) {
      const source = join(sidecarDir, attachments[i].id)
      const info = await lstat(source).catch(error => {
        if (isFsError(error, 'ENOENT', 'ELOOP')) throw new RouteError(404, 'ATTACHMENT_NOT_FOUND', 'attachment not found')
        throw error
      })
      if (!info.isFile() || info.size !== attachments[i].size || info.size < 1 || info.size > MAX_ATTACHMENT_BYTES) {
        throw new RouteError(404, 'ATTACHMENT_NOT_FOUND', 'attachment not found')
      }
      if (!created) {
        await mkdir(batchDir, { recursive: true, mode: 0o700 })
        created = true
      }
      const dest = join(batchDir, names[i])
      await copyFile(source, dest, fsConstants.COPYFILE_FICLONE)
      paths.push(dest)
    }
    return { stageRoot, batchId, batchDir, paths }
  } catch (error) {
    if (created) await rm(batchDir, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

async function pruneOldBatches(stageRoot: string, keep: string): Promise<void> {
  try {
    const others = (await readdir(stageRoot)).filter(name => name !== keep).sort()
    const excess = others.length - (MAX_BATCHES - 1)
    if (excess <= 0) return
    await Promise.all(others.slice(0, excess).map(name => rm(join(stageRoot, name), { recursive: true, force: true }).catch(() => {})))
  } catch { /* best-effort */ }
}

/** Register the local-only attachment file clipboard endpoint on the host web server. */
export function registerAttachmentClipboardRoute(
  server: Pick<WebServer, 'register'>,
  ctx: Pick<Context, 'get'>,
  options: AttachmentClipboardOptions = {},
) {
  if (typeof server?.register !== 'function') return undefined
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const isSupported = options.supported ?? (() => defaultSupported(platform, env))
  const writeFiles = options.writeFiles ?? (paths => defaultWriteFiles(paths, platform, env))

  return server.register({
    kind: 'exact',
    path: ATTACHMENT_CLIPBOARD_PATH,
    async handler(request, response, peer?: unknown) {
      try {
        const rejected = requestRejection(ctx, request, peer)
        if (rejected !== undefined) throw new RouteError(rejected, 'CLIPBOARD_FORBIDDEN', 'forbidden')
        if (request.method !== 'GET' && request.method !== 'POST') {
          response.setHeader('allow', 'GET, POST')
          throw new RouteError(405, 'METHOD_NOT_ALLOWED', 'use GET or POST')
        }
        const local = isLocalClipboardRequest(request, env)
        const path = attachmentReadPath(ctx)
        if (request.method === 'GET') {
          sendJson(response, 200, { ok: true, supported: Boolean(path) && local && isSupported() })
          return
        }
        if (!local) throw new RouteError(403, 'CLIPBOARD_REMOTE', 'local file clipboard is only available on the host machine')
        if (!String(request.headers['content-type'] || '').includes('application/json')) {
          throw new RouteError(400, 'CLIPBOARD_BAD_REQUEST', 'content-type must be application/json')
        }
        const body = await readJsonBody(request, JSON_BODY_LIMIT).catch(error => {
          if (error instanceof BodyError) {
            throw new RouteError(error.code === 'BODY_TOO_LARGE' ? 413 : 400, error.code === 'BODY_TOO_LARGE' ? 'CLIPBOARD_TOO_LARGE' : 'CLIPBOARD_BAD_REQUEST', error.message)
          }
          throw error
        })
        const attachments = parseAttachments(body)
        if (!path) throw new RouteError(503, 'ATTACHMENT_UNAVAILABLE', 'attachments require a JSON note store')
        if (!isSupported()) throw new RouteError(503, 'CLIPBOARD_UNAVAILABLE', 'local file clipboard is unavailable')
        const staged = await stageAttachments(join(dirname(path), ATTACHMENT_SIDECAR), attachments)
        try {
          await writeFiles(staged.paths)
        } catch {
          await rm(staged.batchDir, { recursive: true, force: true }).catch(() => {})
          throw new RouteError(502, 'CLIPBOARD_WRITE_FAILED', 'failed to write attachments to system clipboard')
        }
        await pruneOldBatches(staged.stageRoot, staged.batchId)
        sendJson(response, 200, { ok: true, count: staged.paths.length })
      } catch (error) {
        if (response.destroyed) return
        if (response.headersSent) { response.destroy(); return }
        const { status, code, message } = error instanceof RouteError
          ? error
          : new RouteError(502, 'CLIPBOARD_FAILED', 'attachment clipboard failed')
        sendJson(response, status, { ok: false, code, message })
      }
    },
  })
}
