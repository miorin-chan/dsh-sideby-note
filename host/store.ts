/**
 * The host-side note store.
 *
 * This module opens the `sideby_note` domain lazily through `ctx.storageDomain`,
 * serves snapshots, and serializes mutations so two tabs editing different
 * notes cannot overwrite each other's records. DSH grants one owner per domain.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Domain, DomainFacility, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { ATTACHMENT_ID } from './attachment-metadata.js'
import { unlinkOrphanAttachments } from './attachment-route.js'
import { DOMAIN_NAME, LEGACY_DOMAIN_NAME, TABLES } from './constants.js'
import type { createSpec, ForwardedRecord, Note, Prefs, SessionRecord, StoredPrefs, WorkspaceRecord } from './store-spec.js'
import {
  newId,
  normalizeForwardedRecord,
  normalizeItems,
  normalizeSessionRecord,
  normalizeWorkspaceRecord,
} from './normalize.js'
import { moveLegacySessions, UNASSIGNED_WORKSPACE_ID, workspaceForSession, workspaceMembership } from './workspace-migration.js'

/** Stable failure vocabulary shared with the browser route. */
export class StoreError extends Error {
  readonly retryable: boolean

  constructor(readonly code: string, message: string, readonly status = 502) {
    super(message)
    this.name = 'StoreError'
    this.retryable = status === 503 || status === 502
  }
}

const OPEN_ATTEMPTS = 3
const OPEN_RETRY_MS = 80
const MAX_RECENT_MOVES = 64

type NoteSpec = ReturnType<typeof createSpec>
type NoteDomain = Domain<NoteSpec>

interface SnapshotData {
  sessions: Record<string, SessionRecord>
  workspaces: Record<string, WorkspaceRecord>
  forwarded: Record<string, ForwardedRecord>
  prefs: Partial<Prefs>
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const text = (value: unknown) => (value ? String(value) : '')

function bad(message: string): StoreError {
  return new StoreError('STORE_BAD_REQUEST', message, 400)
}

function tableObject<T>(table: Pick<KvTable<string, T>, 'entries'>): Record<string, T> {
  return Object.fromEntries(table.entries())
}

function errorProperty(error: unknown, key: 'code' | 'message'): unknown {
  if (!error || (typeof error !== 'object' && typeof error !== 'function') || !(key in error)) return undefined
  return (error as Record<typeof key, unknown>)[key]
}

function migrationEntries(value: unknown): [string, unknown][] {
  return Object.entries(value || {})
}

function publicPrefs({ domainImport: _internal, ...prefs }: StoredPrefs): Prefs {
  return prefs
}

function hasDomainData(domain: NoteDomain): boolean {
  return Object.values(TABLES).some(table => domain.table(table).size > 0)
    || Object.keys(domain.global.get()).some(key => key !== 'version')
}

async function openDomain(facility: DomainFacility, spec: NoteSpec): Promise<NoteDomain> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await facility.open(spec)
    } catch (error) {
      const code = errorProperty(error, 'code')
      if (code !== 'already-open') {
        const reason = code ?? (error instanceof Error ? error.message : 'open failed')
        throw new StoreError('STORE_OPEN_FAILED', `${spec.name}.json cannot be opened (${reason})`, 503)
      }
      // A hot re-apply can race the previous store's asynchronous close.
      if (attempt >= OPEN_ATTEMPTS) {
        throw new StoreError('STORE_IN_USE', `${spec.name}.json is already open in another plugin`, 503)
      }
      await delay(OPEN_RETRY_MS)
    }
  }
}

/** DSH has no multi-table transaction. Publish the handle only after replaying the entire checkpoint. */
async function importDomain(target: NoteDomain, openLegacy: () => Promise<NoteDomain>): Promise<void> {
  let prefs = target.global.get()
  if (!hasDomainData(target)) {
    const source = await openLegacy()
    try {
      if (!hasDomainData(source)) return
      prefs = {
        ...publicPrefs(source.global.get()),
        domainImport: {
          sessions: [...source.table(TABLES.sessions).entries()],
          workspaces: [...source.table(TABLES.workspaces).entries()],
          forwarded: [...source.table(TABLES.forwarded).entries()],
        },
      }
      await target.global.set(prefs)
    } finally {
      await source.close()
    }
  }
  const pending = prefs.domainImport
  if (!pending || pending === 'complete') return
  for (const [id, row] of pending.sessions) await putIfMissing(target.table(TABLES.sessions), id, row)
  for (const [id, row] of pending.workspaces) await putIfMissing(target.table(TABLES.workspaces), id, row)
  for (const [id, row] of pending.forwarded) await putIfMissing(target.table(TABLES.forwarded), id, row)
  await target.global.set({ ...prefs, domainImport: 'complete' })
}

/** Create the store bound to one plugin context. */
export function createStore(ctx: Pick<Context, 'get'>): Store {
  return new Store(ctx)
}

export type { Store }

class Store {
  private readonly ctx: Pick<Context, 'get'>
  private domain: NoteDomain | undefined
  private opening: Promise<NoteDomain> | undefined
  private rev = 0
  private closed = false
  /** Serializes read-modify-write mutations before they reach the domain chain. */
  private chain = Promise.resolve()
  /** Bounded idempotency log so a retried `list.move` reports the committed outcome. */
  private readonly recentMoves = new Map<string, { rev: number; fromKey: string; toKey: string; sourceId: string; noteId: string }>()

  constructor(ctx: Pick<Context, 'get'>) {
    this.ctx = ctx
  }

  /** Open (or reuse) the domain; rejects with a StoreError. */
  async ready(): Promise<NoteDomain> {
    return this.#domain()
  }

  /** Whole-domain snapshot for the browser's initial hydration. */
  async snapshot() {
    return this.#serialize(async () => {
      const domain = await this.#domain()
      await this.#migrateRegisteredSessions(domain)
      const data: SnapshotData = {
        sessions: tableObject(domain.table(TABLES.sessions)),
        workspaces: tableObject(domain.table(TABLES.workspaces)),
        forwarded: tableObject(domain.table(TABLES.forwarded)),
        prefs: publicPrefs(domain.global.get()),
      }
      return {
        rev: this.rev,
        empty: !hasDomainData(domain),
        data: structuredClone(data),
      }
    })
  }

  /** Apply one browser mutation. */
  async apply(op: unknown) {
    return this.#serialize(() => this.#apply(op))
  }

  /** Insert once even when a previous write committed before its caller saw success. */
  insertNote(workspaceId: string, note: Note) {
    return this.#serialize(async () => {
      const domain = await this.#domain()
      await this.#migrateRegisteredSessions(domain, workspaceId)
      if (domain.table(TABLES.workspaces).get(workspaceId)?.items.some(item => item.id === note.id)) return
      await this.#patchList(domain, { kind: 'workspace', listKey: workspaceId, upserts: [note], order: [note.id] })
    })
  }

  #serialize<T>(task: () => Promise<T>): Promise<T> {
    if (this.closed) throw new StoreError('STORE_UNAVAILABLE', 'the note store is closed', 503)
    const run = this.chain.then(task)
    this.chain = run.then(() => undefined, () => undefined)
    return run
  }

  /** Release the domain; safe to call repeatedly. */
  async close(): Promise<void> {
    this.closed = true
    // Drain ongoing writes and any short-lived legacy handle used by attachment cleanup.
    await this.chain
    const domain = this.domain
    this.domain = undefined
    const opening = this.opening
    this.opening = undefined
    if (domain) {
      try {
        await domain.close()
      } catch {
        // A domain already gone is not a failure to report.
      }
    } else {
      await opening?.catch(() => undefined)
    }
  }

  async #domain(): Promise<NoteDomain> {
    if (this.closed) throw new StoreError('STORE_UNAVAILABLE', 'the note store is closed', 503)
    if (this.domain) return this.domain
    if (!this.opening) {
      this.opening = this.#open().then(async domain => {
        // Disposal can land while the domain is still opening; release it
        // instead of leaking an open unit after the plugin is gone.
        if (this.closed) {
          await domain.close().catch(() => undefined)
          throw new StoreError('STORE_UNAVAILABLE', 'the note store is closed', 503)
        }
        this.domain = domain
        return domain
      }).catch(error => {
        this.opening = undefined
        throw error
      })
    }
    return this.opening
  }

  async #open(): Promise<NoteDomain> {
    const facility = typeof this.ctx?.get === 'function' ? this.ctx.get('storageDomain') : undefined
    if (!facility || typeof facility.open !== 'function') {
      throw new StoreError('STORE_UNAVAILABLE', 'storage is not mounted in this profile', 503)
    }
    // Loaded lazily so a missing schema library degrades to STORE_UNAVAILABLE
    // without taking the update routes down with it.
    let createSpec: typeof import('./store-spec.js').createSpec
    try {
      ({ createSpec } = await import('./store-spec.js'))
    } catch (error) {
      throw new StoreError('STORE_UNAVAILABLE', `note schema is unavailable (${errorProperty(error, 'message') ?? error})`, 503)
    }
    const spec = createSpec()
    const domain = await openDomain(facility, spec)
    try {
      await importDomain(domain, () => openDomain(facility, { ...spec, name: LEGACY_DOMAIN_NAME }))
      return domain
    } catch (error) {
      // A failed write may already be durable. Always retry from a fresh domain.
      await domain.close().catch(() => undefined)
      if (error instanceof StoreError) throw error
      throw new StoreError('STORE_OPEN_FAILED', `${DOMAIN_NAME} import failed`, 503)
    }
  }

  async #apply(input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw bad('operation body must be an object')
    const op = input as Record<string, unknown>
    const domain = await this.#domain()
    switch (op.op) {
      case 'list.patch':
        return this.#patchList(domain, op)
      case 'list.move':
        return this.#moveNote(domain, op)
      case 'list.ensure':
        return this.#ensureWorkspace(domain, op)
      case 'prefs.set':
        return this.#setPrefs(domain, op)
      case 'migrate':
        return this.#migrate(domain, op)
      default:
        throw bad(`unknown operation '${String(op.op)}'`)
    }
  }

  async #patchList(domain: NoteDomain, op: Record<string, unknown>) {
    const key = text(op.listKey)
    if (!key) throw bad('listKey is required')
    if (op.kind !== 'workspace') throw bad("kind must be 'workspace'")
    const table = domain.table(TABLES.workspaces)
    // Finish any staged move to this list before applying deletions or edits.
    // Otherwise a later cleanup retry could restore an item just deleted here.
    await this.#migrateRegisteredSessions(domain, key)

    const deletes = new Set((Array.isArray(op.deletes) ? op.deletes : []).map(text).filter(Boolean))
    const upserts = Array.isArray(op.upserts) ? normalizeItems(op.upserts) : []
    const order = (Array.isArray(op.order) ? op.order : []).map(text).filter(Boolean)
    const current = table.get(key)
    const byId = new Map(normalizeItems(current?.items).map(item => [item.id, item]))
    for (const id of deletes) byId.delete(id)
    for (const item of upserts) byId.set(item.id, item)

    const ordered: Note[] = []
    const seen = new Set<string>()
    for (const id of order) {
      const item = byId.get(id)
      if (!item || seen.has(id)) continue
      seen.add(id)
      ordered.push(item)
    }
    // Items another tab added while this patch was in flight are kept; the
    // sender's order only decides position, never deletion by omission.
    for (const item of byId.values()) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      ordered.push(item)
    }

    const beforeIds = collectAttachmentIds(current?.items)
    const afterIds = collectAttachmentIds(ordered)
    const removedIds = [...beforeIds].filter(id => !afterIds.has(id))

    const next = normalizeWorkspaceRecord({ ...current, items: ordered, updatedAt: Date.now() }, key)
    await writeRecord(table, key, current, next)
    if (removedIds.length > 0) await this.#cleanAttachments(domain, removedIds)
    this.rev += 1
    return { rev: this.rev, record: next }
  }

  async #cleanAttachments(domain: NoteDomain, removed: string[]): Promise<void> {
    // Both domains can reference the same blobs. A busy or unreadable source
    // must leave them intact, even when the new domain no longer needs them.
    try {
      const facility = this.ctx.get('storageDomain')
      if (!facility) return
      const { createSpec } = await import('./store-spec.js')
      const legacy = await facility.open({ ...createSpec(), name: LEGACY_DOMAIN_NAME })
      const referenced = new Set<string>()
      try {
        for (const store of [domain, legacy]) {
          for (const [, row] of store.table(TABLES.workspaces).entries()) collectAttachmentIds(row.items, referenced)
          for (const [, row] of store.table(TABLES.sessions).entries()) collectAttachmentIds(row.items, referenced)
        }
        await unlinkOrphanAttachments(this.ctx, removed, referenced)
      } finally {
        await legacy.close()
      }
    } catch {
      // Best-effort cleanup must never invalidate a saved edit.
    }
  }

  async #moveNote(domain: NoteDomain, op: Record<string, unknown>) {
    const fromKey = text(op.fromListKey)
    const toKey = text(op.toListKey)
    const noteId = text(op.noteId)
    if (!fromKey || !toKey) throw bad('fromListKey and toListKey are required')
    if (fromKey === toKey) throw bad('fromListKey and toListKey must differ')
    if (!noteId) throw bad('noteId is required')
    const expectedLink = parseOptionalSessionId(op.expectedLinkedSessionId, 'expectedLinkedSessionId')
    const nextLink = parseOptionalSessionId(op.linkedSessionId, 'linkedSessionId')
    const opId = op.opId === undefined ? undefined : parseOptionalSessionId(op.opId, 'opId')

    const table = domain.table(TABLES.workspaces)
    if (opId) {
      const recorded = this.recentMoves.get(opId)
      if (recorded && recorded.fromKey === fromKey && recorded.toKey === toKey && recorded.sourceId === noteId) {
        return {
          rev: recorded.rev,
          moved: true,
          noteId: recorded.noteId,
          fromRecord: normalizeWorkspaceRecord(table.get(fromKey), fromKey),
          toRecord: normalizeWorkspaceRecord(table.get(toKey), toKey),
        }
      }
    }

    await this.#migrateRegisteredSessions(domain, fromKey)
    await this.#migrateRegisteredSessions(domain, toKey)

    const fromCurrent = table.get(fromKey)
    const toCurrent = table.get(toKey)
    const fromItems = normalizeItems(fromCurrent?.items)
    const index = fromItems.findIndex(item => item.id === noteId && item.linkedSessionId === expectedLink)
    if (index < 0) {
      return {
        rev: this.rev,
        moved: false,
        fromRecord: normalizeWorkspaceRecord(fromCurrent, fromKey),
        toRecord: normalizeWorkspaceRecord(toCurrent, toKey),
      }
    }

    const source = fromItems[index]
    const toItems = normalizeItems(toCurrent?.items)
    const nextId = toItems.some(item => item.id === source.id) ? newId() : source.id
    const now = Date.now()
    const { linkedSessionId: _previous, ...rest } = source
    const movedNote: Note = {
      ...rest,
      id: nextId,
      updatedAt: now,
      ...(nextLink === undefined ? {} : { linkedSessionId: nextLink }),
    }
    const nextFrom = normalizeWorkspaceRecord(
      { ...fromCurrent, items: fromItems.filter((_, position) => position !== index), updatedAt: now },
      fromKey,
    )
    const nextTo = normalizeWorkspaceRecord(
      { ...toCurrent, items: [movedNote, ...toItems], updatedAt: now },
      toKey,
    )

    // Write the destination first so attachments stay referenced and a partial failure cannot drop the note.
    await writeRecord(table, toKey, toCurrent, nextTo)
    try {
      await writeRecord(table, fromKey, fromCurrent, nextFrom)
    } catch (error) {
      if (toCurrent === undefined) await table.delete(toKey).catch(() => undefined)
      else await table.update(toKey, () => toCurrent).catch(() => undefined)
      throw error
    }

    this.rev += 1
    if (opId) {
      if (this.recentMoves.size >= MAX_RECENT_MOVES) {
        const oldest = this.recentMoves.keys().next().value
        if (oldest !== undefined) this.recentMoves.delete(oldest)
      }
      this.recentMoves.set(opId, { rev: this.rev, fromKey, toKey, sourceId: noteId, noteId: nextId })
    }
    return { rev: this.rev, moved: true, noteId: nextId, fromRecord: nextFrom, toRecord: nextTo }
  }

  async #ensureWorkspace(domain: NoteDomain, op: Record<string, unknown>) {
    const workspaceId = text(op.workspaceId)
    if (!workspaceId) throw bad('workspaceId is required')
    const sessions = domain.table(TABLES.sessions)
    const workspaces = domain.table(TABLES.workspaces)
    const registry = this.ctx?.get?.('workspaceRegistry')
    const membership = workspaceMembership(registry)
    if (domain.global.get()?.migration?.complete === false || (registry && !membership && workspaceId === UNASSIGNED_WORKSPACE_ID)) {
      const record = normalizeWorkspaceRecord(workspaces.get(workspaceId), workspaceId)
      return { rev: this.rev, record, migratedSessionIds: [] }
    }

    const sessionIds = membership
      ? [...sessions.keys()].filter(id => workspaceForSession(membership, id) === workspaceId)
      : explicitMembers(op.sessionIds)
    return this.#moveSessions(sessions, workspaces, workspaceId, sessionIds)
  }

  async #moveSessions(
    sessions: KvTable<string, SessionRecord>,
    workspaces: KvTable<string, WorkspaceRecord>,
    workspaceId: string,
    sessionIds: Iterable<string>,
  ) {
    const { record, migratedSessionIds, changed } = await moveLegacySessions(sessions, workspaces, workspaceId, sessionIds)
    if (changed) this.rev += 1
    return { rev: this.rev, record, migratedSessionIds }
  }

  async #migrateRegisteredSessions(domain: NoteDomain, targetWorkspaceId?: string): Promise<void> {
    const sessions = domain.table(TABLES.sessions)
    // Resume a pending browser import with its original source rows in place.
    if (sessions.size === 0 || domain.global.get()?.migration?.complete === false) return
    const membership = workspaceMembership(this.ctx?.get?.('workspaceRegistry'))
    if (!membership) return

    const byWorkspace = new Map<string, string[]>()
    for (const id of sessions.keys()) {
      const workspaceId = workspaceForSession(membership, id)
      if (targetWorkspaceId && workspaceId !== targetWorkspaceId) continue
      const members = byWorkspace.get(workspaceId)
      if (members) members.push(id)
      else byWorkspace.set(workspaceId, [id])
    }
    const workspaces = domain.table(TABLES.workspaces)
    for (const [workspaceId, sessionIds] of byWorkspace) {
      await this.#moveSessions(sessions, workspaces, workspaceId, sessionIds)
    }
  }

  async #setPrefs(domain: NoteDomain, op: Record<string, unknown>) {
    const patch = op.patch
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw bad('patch must be an object')
    const next: StoredPrefs = { ...domain.global.get() }
    const mode = 'scopeMode' in patch ? patch.scopeMode : undefined
    if (mode !== 'workspace' && mode !== 'global') {
      throw bad("scopeMode must be 'workspace' or 'global'")
    }
    next.sidebyNoteScopeMode = mode
    await domain.global.set(next)
    this.rev += 1
    return { rev: this.rev, prefs: publicPrefs(next) }
  }

  async #migrate(domain: NoteDomain, op: Record<string, unknown>) {
    const rawSnapshot = op.snapshot
    if (!rawSnapshot || typeof rawSnapshot !== 'object' || Array.isArray(rawSnapshot)) throw bad('snapshot must be an object')
    const snapshot = rawSnapshot as Record<string, unknown>
    const current = domain.global.get()
    if (current.migration?.complete === true) {
      await this.#migrateRegisteredSessions(domain)
      return { rev: this.rev, migrated: 0, notesMigrated: 0, alreadyComplete: true }
    }
    const sessions = domain.table(TABLES.sessions)
    const workspaces = domain.table(TABLES.workspaces)
    const forwarded = domain.table(TABLES.forwarded)
    // Recheck under the store's operation queue in case the file gained data
    // since the browser fetched its snapshot.
    if (current.migration === undefined && hasDomainData(domain)) {
      return { rev: this.rev, migrated: 0, notesMigrated: 0, keptLocal: true }
    }
    const source = current.migration?.source ?? (text(op.source) || 'localStorage')
    await domain.global.set({
      ...current,
      version: 1,
      migration: { complete: false, at: Date.now(), source },
    })
    let migrated = 0
    let notesMigrated = 0

    for (const [sessionId, raw] of migrationEntries(snapshot.sessions)) {
      const key = text(sessionId)
      if (!key) continue
      const next = normalizeSessionRecord(raw, key)
      if (await putIfMissing(sessions, key, next)) {
        migrated += 1
        notesMigrated += next.items.length
      }
    }
    for (const [workspaceId, raw] of migrationEntries(snapshot.workspaces)) {
      const key = text(workspaceId)
      if (!key) continue
      const next = normalizeWorkspaceRecord(raw, key)
      if (await putIfMissing(workspaces, key, next)) {
        migrated += 1
        notesMigrated += next.items.length
      }
    }
    for (const [listKey, raw] of migrationEntries(snapshot.forwarded)) {
      if (!listKey) continue
      const next = normalizeForwardedRecord(raw)
      if (Object.keys(next).length > 0 && await putIfMissing(forwarded, listKey, next)) {
        migrated += 1
      }
    }

    const merged: StoredPrefs = { ...current }
    const prefs = snapshot.prefs && typeof snapshot.prefs === 'object' ? snapshot.prefs as Record<string, unknown> : {}
    if (current.scopeMode === undefined && (prefs.scopeMode === 'workspace' || prefs.scopeMode === 'session')) {
      merged.scopeMode = prefs.scopeMode
    }
    if (current.sidebyNoteScopeMode === undefined && prefs.scopeMode === 'global') {
      merged.sidebyNoteScopeMode = 'global'
    }
    if (current.sendShortcut === undefined && (prefs.sendShortcut === 'enter' || prefs.sendShortcut === 'ctrl-enter')) {
      merged.sendShortcut = prefs.sendShortcut
    }
    if (current.forwardPrefix === undefined && typeof prefs.forwardPrefix === 'string') {
      merged.forwardPrefix = prefs.forwardPrefix.slice(0, 80)
    }
    await domain.global.set({
      ...merged,
      migration: { complete: true, at: Date.now(), source },
    })
    this.rev += 1
    await this.#migrateRegisteredSessions(domain)
    return { rev: this.rev, migrated, notesMigrated }
  }
}

function parseOptionalSessionId(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !value.trim()) throw bad(`${field} must be a non-empty string`)
  return value
}

function explicitMembers(sessionIds: unknown): Iterable<string> {
  if (!Array.isArray(sessionIds)) return []
  return new Set((sessionIds as unknown[]).filter((id): id is string => typeof id === 'string' && id !== ''))
}

/** Leave records already persisted by an interrupted migration in place. */
async function putIfMissing<T>(table: KvTable<string, T>, key: string, value: T): Promise<boolean> {
  if (table.get(key) !== undefined) return false
  await table.put(key, value)
  return true
}

async function writeRecord<T>(table: KvTable<string, T>, key: string, current: T | undefined, next: T): Promise<void> {
  if (current === undefined) await table.put(key, next)
  else await table.update(key, () => next)
}

function collectAttachmentIds(items: readonly Note[] | undefined, into = new Set<string>()): Set<string> {
  if (!Array.isArray(items)) return into
  for (const item of items) {
    for (const attachment of item.attachments ?? []) {
      if (ATTACHMENT_ID.test(attachment.id)) into.add(attachment.id)
    }
  }
  return into
}
