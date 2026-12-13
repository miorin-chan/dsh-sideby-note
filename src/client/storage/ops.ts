/**
 * Host mutations.
 *
 * Notes are written as a diff (`order` + changed `upserts` + removed ids) and
 * the host applies it atomically, so two tabs editing different rows merge
 * instead of replacing each other's whole list. The scope preference is
 * optimistic and rolls back on failure.
 */
import { uid } from '../domain/id'
import type { Note } from '../domain/items'
import type { ScopeMode } from '../scope'
import { postOp, type HostOpResult } from './host-client'
import { notifyStoreError, notifyTodoChange } from './events'
import {
  applyHostPrefs,
  applyHostRecord,
  beginPending,
  broadcastHostChange,
  endPending,
  hostRecord,
  requestHostRefresh,
  isHostConnectionFailure,
  setStorageFailure,
  storageFailure,
} from './state'

const chains = new Map<string, Promise<unknown>>()

function serializeKeys<T>(keys: readonly string[], task: () => Promise<T>): Promise<T> {
  const unique = [...new Set(keys)].sort()
  const prior = Promise.all(unique.map(key => chains.get(key) ?? Promise.resolve()))
  const run = prior.then(task, task)
  const settled = run.then(() => undefined, () => undefined)
  for (const key of unique) chains.set(key, settled)
  beginPending()
  return run.finally(endPending)
}

function serialize<T>(key: string, task: () => Promise<T>): Promise<T> {
  return serializeKeys([key], task)
}

function recordFailure(error: unknown) {
  const failure = {
    code: typeof (error as any)?.code === 'string' ? (error as any).code : 'STORE_FAILED',
    message: error instanceof Error ? error.message : String(error),
  }
  const detail = { ...failure, status: (error as any)?.status }
  setStorageFailure(detail)
  if (isHostConnectionFailure(detail)) notifyTodoChange()
  return failure
}

function report(error: unknown) {
  notifyStoreError(recordFailure(error))
}

// Key order can differ between the browser normalizer and a host snapshot.
function sameNote(a: Note, b: Note) {
  return a.id === b.id && a.text === b.text && a.done === b.done
    && a.createdAt === b.createdAt && a.updatedAt === b.updatedAt && a.completedAt === b.completedAt
    && a.linkedSessionId === b.linkedSessionId
    && JSON.stringify(a.attachments) === JSON.stringify(b.attachments)
}

function toItems(record: any): any[] {
  return record && Array.isArray(record.items) ? record.items : []
}

/**
 * Persist the next ordered list for one scope.
 * @returns true when the host accepted (or nothing changed)
 */
export async function commitList(listKey: string, nextItems: Note[]): Promise<boolean> {
  if (!listKey) return false
  const table = 'workspaces'
  const current = hostRecord(table, listKey)
  const base = toItems(current)
  const baseById = new Map(base.map(item => [item.id, item]))
  const nextById = new Map(nextItems.map(item => [item.id, item]))
  const upserts = nextItems.filter(item => {
    const previous = baseById.get(item.id)
    return previous === undefined || !sameNote(previous, item)
  })
  const deletes = [...baseById.keys()].filter(id => !nextById.has(id))
  const order = nextItems.map(item => item.id)
  const sameOrder = order.length === base.length && base.every((item, index) => item.id === order[index])
  if (upserts.length === 0 && deletes.length === 0 && sameOrder) return true

  try {
    await serialize(`${table}:${listKey}`, async () => {
      const previousFailure = storageFailure()
      const result = await postOp({ op: 'list.patch', kind: 'workspace', listKey, order, upserts, deletes })
      if (storageFailure() === previousFailure && isHostConnectionFailure(previousFailure)) setStorageFailure(null)
      applyHostRecord(table, listKey, result.record)
      broadcastHostChange({ kind: 'record', name: table, key: listKey, value: result.record, rev: result.rev })
    })
    return true
  } catch (error) {
    // The caller already shows `saveFailed`; record the reason for storage details.
    recordFailure(error)
    return false
  }
}

/**
 * Atomically move one note between workspace lists on the host, updating its session link.
 * Carries an idempotency key so transient transport retries resolve to the committed move.
 */
export async function moveListNote(
  fromKey: string,
  toKey: string,
  noteId: string,
  expectedLinkedSessionId: string | undefined,
  linkedSessionId: string | undefined,
): Promise<{ ok: boolean; noteId?: string }> {
  if (!fromKey || !toKey || !noteId || fromKey === toKey) return { ok: false }
  const table = 'workspaces'
  const opId = uid()
  try {
    return await serializeKeys([`${table}:${fromKey}`, `${table}:${toKey}`], async () => {
      const previousFailure = storageFailure()
      const result = await postOp({
        op: 'list.move',
        fromListKey: fromKey,
        toListKey: toKey,
        noteId,
        opId,
        ...(expectedLinkedSessionId === undefined ? {} : { expectedLinkedSessionId }),
        ...(linkedSessionId === undefined ? {} : { linkedSessionId }),
      })
      if (storageFailure() === previousFailure && isHostConnectionFailure(previousFailure)) setStorageFailure(null)
      if (result.fromRecord !== undefined) applyHostRecord(table, fromKey, result.fromRecord)
      if (result.toRecord !== undefined) applyHostRecord(table, toKey, result.toRecord)
      if (result.moved) {
        broadcastHostChange({ kind: 'record', name: table, key: fromKey, value: result.fromRecord, rev: result.rev })
        broadcastHostChange({ kind: 'record', name: table, key: toKey, value: result.toRecord, rev: result.rev })
        return { ok: true, noteId: result.noteId ?? noteId }
      }
      return { ok: false }
    })
  } catch (error) {
    recordFailure(error)
    return { ok: false }
  }
}

/** Fold member sessions into a workspace list once, on the host. */
export async function ensureWorkspace(workspaceId: string, sessionIds: string[]): Promise<boolean> {
  if (!workspaceId) return false
  try {
    await serialize(`workspaces:${workspaceId}`, async () => {
      if (!sessionIds.some(id => hostRecord('sessions', id))) return
      const result = await postOp({ op: 'list.ensure', workspaceId, sessionIds })
      for (const id of result.migratedSessionIds ?? []) applyHostRecord('sessions', id, undefined)
      requestHostRefresh()
      applyHostRecord('workspaces', workspaceId, result.record)
      broadcastHostChange({ kind: 'record', name: 'workspaces', key: workspaceId, value: result.record, rev: result.rev })
    })
    return true
  } catch (error) {
    report(error)
    return false
  }
}

let pendingScopeWrite: { scopeMode: ScopeMode } | undefined

export function pendingHostScopeMode(): ScopeMode | undefined {
  return pendingScopeWrite?.scopeMode
}

/** Keep the latest selection visible while older writes update the durable snapshot. */
export function setHostScopeMode(scopeMode: ScopeMode) {
  const patch = { scopeMode }
  pendingScopeWrite = patch
  void serialize('prefs', async () => {
    const previousFailure = storageFailure()
    try {
      const result = await postOp({ op: 'prefs.set', patch })
      if (pendingScopeWrite === patch) pendingScopeWrite = undefined
      if (storageFailure() === previousFailure && isHostConnectionFailure(previousFailure)) setStorageFailure(null)
      applyHostPrefs(result.prefs)
      broadcastHostChange({ kind: 'prefs', prefs: result.prefs, rev: result.rev })
    } catch (error) {
      if (pendingScopeWrite !== patch) return
      pendingScopeWrite = undefined
      notifyTodoChange()
      report(error)
    }
  })
  notifyTodoChange()
}

/** Upload the pre-switch browser store; safe to re-run after an interruption. */
export async function migrate(snapshot: unknown): Promise<HostOpResult> {
  return postOp({ op: 'migrate', snapshot, source: 'localStorage' })
}
