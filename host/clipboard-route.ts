/**
 * Local-only host endpoint for copying one or more saved attachments onto the
 * operating system's native file clipboard (identical to Finder / Explorer copy).
 *
 * Attachments live on disk as extensionless SHA-256 blobs; before updating the
 * clipboard, each file is cloned (CoW when supported, copying otherwise) into a
 * bounded `.clipboard/<batch>/` staging folder with its sanitized original name
 * so receiving apps keep filenames and extensions and immediate archive cleanup
 * cannot break a freshly populated clipboard.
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
import {
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  normalizeAttachments,
  type NoteAttachment,
} from './attachment-metadata.js'
import { ATTACHMENT_SIDECAR } from './attachment-route.js'
import { BodyError, JSON_BODY_LIMIT, readJsonBody, requestRejection, sendJson } from './http.js'
import { resolveStoreFile } from './store-route.js'

const execFileAsync = promisify(execFile)

export const ATTACHMENT_CLIPBOARD_PATH = '/dsh-sideby-note/attachments/clipboard'
const CLIPBOARD_STAGE_DIR = '.clipboard'
const MAX_CLIPBOARD_BATCHES = 3
const CLIPBOARD_TIMEOUT_MS = 5000
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu

const MACOS_JXA_SCRIPT = [
  "ObjC.import('AppKit');",
  'function run(argv) {',
  '  const pb = $.NSPasteboard.generalPasteboard;',
  "  if (!pb || pb.isNil()) throw new Error('NSPasteboard unavailable');",
  '  const before = Number(pb.changeCount);',
  '  pb.clearContents;',
  '  const urls = $.NSMutableArray.array;',
  '  for (const p of argv) urls.addObject($.NSURL.fileURLWithPath($(p)));',
  "  if (!pb.writeObjects(urls)) throw new Error('NSPasteboard writeObjects failed');",
  "  if (Number(pb.changeCount) === before) throw new Error('NSPasteboard did not update');",
  '}',
].join('\n')

const WINDOWS_PS_SCRIPT = [
  '[Console]::InputEncoding = [System.Text.Encoding]::UTF8',
  '$items = @([Console]::In.ReadToEnd() | ConvertFrom-Json)',
  'if ($items.Count -eq 0) { exit 1 }',
  'Set-Clipboard -Path $items',
].join('; ')

class ClipboardRouteError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

export interface AttachmentClipboardOptions {
  readonly platform?: NodeJS.Platform
  readonly env?: NodeJS.ProcessEnv
  readonly supported?: () => boolean
  readonly writeFiles?: (paths: readonly string[]) => Promise<void>
}

function isFsError(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

function findExecutableOnPath(binary: string, pathValue: string | undefined): string | undefined {
  if (!pathValue) return undefined
  for (const entry of pathValue.split(delimiter)) {
    if (!entry) continue
    const candidate = join(entry, binary)
    try {
      accessSync(candidate, fsConstants.X_OK)
      return candidate
    } catch {
      /* keep searching PATH */
    }
  }
  return undefined
}

function resolveLinuxTool(env: NodeJS.ProcessEnv): { command: string; args: readonly string[] } | undefined {
  if (env.WAYLAND_DISPLAY) {
    const wlCopy = findExecutableOnPath('wl-copy', env.PATH)
    if (wlCopy) return { command: wlCopy, args: ['--type', 'text/uri-list'] }
  }
  if (env.DISPLAY) {
    const xclip = findExecutableOnPath('xclip', env.PATH)
    if (xclip) return { command: xclip, args: ['-selection', 'clipboard', '-t', 'text/uri-list', '-i'] }
  }
  return undefined
}

function spawnWithStdin(
  command: string,
  args: readonly string[],
  input: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env,
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
    })
    let settled = false
    const done = (error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve()
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* best-effort kill on timeout */ }
      done(new Error('Clipboard command timed out'))
    }, CLIPBOARD_TIMEOUT_MS)
    child.once('error', error => done(error))
    child.once('close', code => {
      if (code === 0) done()
      else done(new Error(`Clipboard command exited with code ${code ?? 'unknown'}`))
    })
    child.stdin.once('error', () => { /* close/error listener settles the promise */ })
    child.stdin.end(input, 'utf8')
  })
}

function defaultSupported(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): boolean {
  if (platform === 'darwin' || platform === 'win32') return true
  if (platform === 'linux') return resolveLinuxTool(env) !== undefined
  return false
}

async function defaultWriteFiles(
  paths: readonly string[],
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  if (paths.length === 0) throw new Error('At least one file path is required')
  if (platform === 'darwin') {
    await execFileAsync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MACOS_JXA_SCRIPT, '--', ...paths], {
      timeout: CLIPBOARD_TIMEOUT_MS,
      env,
    })
    return
  }
  if (platform === 'win32') {
    await spawnWithStdin(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-Command', WINDOWS_PS_SCRIPT],
      JSON.stringify(paths),
      env,
    )
    return
  }
  if (platform === 'linux') {
    const tool = resolveLinuxTool(env)
    if (!tool) throw new Error('No Linux clipboard tool available')
    const uriList = `${paths.map(file => pathToFileURL(file).href).join('\r\n')}\r\n`
    await spawnWithStdin(tool.command, tool.args, uriList, env)
    return
  }
  throw new Error(`Unsupported platform: ${platform}`)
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
  return attachments.map(attachment => {
    const cleaned = attachment.name
      .replace(/[<>:"/\\|?*\x00-\x1f]/gu, '_')
      .replace(/^[. ]+|[. ]+$/gu, '')
    let base = cleaned || 'attachment'
    const dot = base.lastIndexOf('.')
    let stem = dot > 0 && dot < base.length - 1 ? base.slice(0, dot) : base
    const ext = dot > 0 && dot < base.length - 1 ? base.slice(dot) : ''
    if (WINDOWS_RESERVED.test(stem)) stem = `_${stem}`
    const maxStem = Math.max(1, 200 - ext.length)
    if (stem.length > maxStem) stem = stem.slice(0, maxStem)
    base = `${stem}${ext}`
    let candidate = base
    let suffix = 2
    while (seen.has(candidate.toLowerCase())) {
      candidate = `${stem} (${suffix})${ext}`
      suffix += 1
    }
    seen.add(candidate.toLowerCase())
    return candidate
  })
}

function parseAttachmentsBody(body: unknown): NoteAttachment[] {
  if (!body || typeof body !== 'object' || !('attachments' in body) || !Array.isArray(body.attachments)) {
    throw new ClipboardRouteError(400, 'CLIPBOARD_BAD_REQUEST', 'attachments array is required')
  }
  const raw = body.attachments
  if (raw.length === 0 || raw.length > MAX_ATTACHMENTS) {
    throw new ClipboardRouteError(400, 'CLIPBOARD_BAD_REQUEST', `expected 1 to ${MAX_ATTACHMENTS} attachments`)
  }
  const validated: NoteAttachment[] = []
  for (const item of raw) {
    const [normalized] = normalizeAttachments([item])
    if (!normalized) {
      throw new ClipboardRouteError(400, 'CLIPBOARD_BAD_REQUEST', 'invalid attachment metadata')
    }
    validated.push(normalized)
  }
  return validated
}

async function pruneOldBatches(stageRoot: string, keepBatch: string): Promise<void> {
  try {
    const entries = await readdir(stageRoot, { withFileTypes: true })
    const dated = await Promise.all(
      entries
        .filter(entry => entry.isDirectory() && entry.name !== keepBatch)
        .map(async entry => {
          const full = join(stageRoot, entry.name)
          const info = await lstat(full).catch(() => undefined)
          return { full, mtimeMs: info?.mtimeMs ?? 0 }
        }),
    )
    dated.sort((a, b) => b.mtimeMs - a.mtimeMs)
    const stale = dated.slice(Math.max(0, MAX_CLIPBOARD_BATCHES - 1))
    await Promise.all(stale.map(entry => rm(entry.full, { recursive: true, force: true }).catch(() => {})))
  } catch {
    /* best-effort pruning never fails a completed clipboard write */
  }
}

async function stageAttachments(
  sidecarDir: string,
  attachments: readonly NoteAttachment[],
): Promise<{ batchDir: string; stageRoot: string; batchId: string; paths: string[] }> {
  const dirStat = await lstat(sidecarDir).catch(error => {
    if (isFsError(error, 'ENOENT')) throw new ClipboardRouteError(404, 'ATTACHMENT_NOT_FOUND', 'attachment not found')
    throw error
  })
  if (!dirStat.isDirectory()) throw new ClipboardRouteError(502, 'CLIPBOARD_FAILED', 'attachment sidecar is not a directory')

  for (const attachment of attachments) {
    const source = join(sidecarDir, attachment.id)
    const info = await lstat(source).catch(error => {
      if (isFsError(error, 'ENOENT') || isFsError(error, 'ELOOP')) {
        throw new ClipboardRouteError(404, 'ATTACHMENT_NOT_FOUND', 'attachment not found')
      }
      throw error
    })
    if (!info.isFile() || info.size !== attachment.size || info.size < 1 || info.size > MAX_ATTACHMENT_BYTES) {
      throw new ClipboardRouteError(404, 'ATTACHMENT_NOT_FOUND', 'attachment not found')
    }
  }

  const stageRoot = join(sidecarDir, CLIPBOARD_STAGE_DIR)
  const batchId = randomUUID()
  const batchDir = join(stageRoot, batchId)
  await mkdir(batchDir, { recursive: true, mode: 0o700 })
  try {
    const names = uniqueStageNames(attachments)
    const paths: string[] = []
    for (let index = 0; index < attachments.length; index += 1) {
      const source = join(sidecarDir, attachments[index].id)
      const destination = join(batchDir, names[index])
      await copyFile(source, destination, fsConstants.COPYFILE_FICLONE)
      paths.push(destination)
    }
    return { batchDir, stageRoot, batchId, paths }
  } catch (error) {
    await rm(batchDir, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

/** Register the local-only attachment file clipboard endpoint on the host web server. */
export function registerAttachmentClipboardRoute(
  server: Pick<WebServer, 'register'>,
  ctx: Context,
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
      const rejected = requestRejection(ctx, request, peer)
      if (rejected !== undefined) {
        sendJson(response, rejected, { ok: false, code: 'CLIPBOARD_FORBIDDEN', message: 'forbidden' })
        return
      }
      if (request.method !== 'GET' && request.method !== 'POST') {
        response.setHeader('allow', 'GET, POST')
        sendJson(response, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'use GET or POST' })
        return
      }
      if (request.method === 'GET') {
        const { path } = resolveStoreFile(ctx)
        const supported = Boolean(path) && isLocalClipboardRequest(request, env) && isSupported()
        sendJson(response, 200, { ok: true, supported })
        return
      }
      if (!isLocalClipboardRequest(request, env)) {
        sendJson(response, 403, {
          ok: false,
          code: 'CLIPBOARD_REMOTE',
          message: 'local file clipboard is only available on the host machine',
        })
        return
      }
      const contentType = String(request.headers['content-type'] || '')
      if (!contentType.includes('application/json')) {
        sendJson(response, 400, { ok: false, code: 'CLIPBOARD_BAD_REQUEST', message: 'content-type must be application/json' })
        return
      }
      let body: unknown
      try {
        body = await readJsonBody(request, JSON_BODY_LIMIT)
      } catch (error) {
        if (error instanceof BodyError) {
          sendJson(response, error.code === 'BODY_TOO_LARGE' ? 413 : 400, {
            ok: false,
            code: error.code === 'BODY_TOO_LARGE' ? 'CLIPBOARD_TOO_LARGE' : 'CLIPBOARD_BAD_REQUEST',
            message: error.message,
          })
          return
        }
        sendJson(response, 502, { ok: false, code: 'CLIPBOARD_FAILED', message: 'could not read clipboard request' })
        return
      }
      try {
        const attachments = parseAttachmentsBody(body)
        const { path } = resolveStoreFile(ctx)
        if (!path) {
          throw new ClipboardRouteError(503, 'ATTACHMENT_UNAVAILABLE', 'attachments require a JSON note store')
        }
        if (!isSupported()) {
          throw new ClipboardRouteError(503, 'CLIPBOARD_UNAVAILABLE', 'local file clipboard is unavailable')
        }
        const sidecarDir = join(dirname(path), ATTACHMENT_SIDECAR)
        const staged = await stageAttachments(sidecarDir, attachments)
        try {
          await writeFiles(staged.paths)
        } catch {
          await rm(staged.batchDir, { recursive: true, force: true }).catch(() => {})
          throw new ClipboardRouteError(502, 'CLIPBOARD_WRITE_FAILED', 'failed to write attachments to system clipboard')
        }
        await pruneOldBatches(staged.stageRoot, staged.batchId)
        sendJson(response, 200, { ok: true, count: staged.paths.length })
      } catch (error) {
        if (response.destroyed) return
        if (response.headersSent) {
          response.destroy()
          return
        }
        const { status, code, message } = error instanceof ClipboardRouteError
          ? error
          : new ClipboardRouteError(502, 'CLIPBOARD_FAILED', 'attachment clipboard failed')
        sendJson(response, status, { ok: false, code, message })
      }
    },
  })
}
