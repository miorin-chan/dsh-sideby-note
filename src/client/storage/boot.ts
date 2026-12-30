/**
 * The one-time decision: switch this browser's notes to host storage or stay
 * on localStorage.
 *
 * Rules (docs/design/host-storage-migration.md §7.1/§7.5):
 * - probe before deciding; an unavailable host means "don't switch", keep
 *   working locally, notify, and retry on the next load;
 * - migrate only after a successful open, and write the one-way marker only
 *   after the data is durable;
 * - after the switch the host is authoritative: a later outage is an error
 *   state, never a silent fallback that would fork the data.
 */
import { fetchSnapshot } from './host-client'
import { storage } from './codec'
import { migrate } from './ops'
import {
  hasLegacyData,
  hostModeMarked,
  legacyNoteCount,
  markHostMode,
  readLegacySnapshot,
  rememberStorageNotice,
  shouldNoticeStorage,
  upgradeDeviceStorage,
  upgradeLocalNotes,
} from './legacy'
import { notifyStoreError, notifyStoreNotice, notifyStoreReady } from './events'
import {
  hydrateHost,
  setStorageFailure,
  setStorageMode,
  startCrossTabSync,
  storageMode,
  type HostFailure,
  type StorageMode,
} from './state'

let booting: Promise<StorageMode> | null = null
let inFlight = false

function failureOf(error: unknown): HostFailure {
  const code = typeof (error as any)?.code === 'string' ? (error as any).code : 'STORE_FAILED'
  return {
    code,
    message: error instanceof Error ? error.message : String(error),
    status: (error as any)?.status,
  }
}

function refuse(failure: HostFailure, readOnly: boolean): StorageMode {
  const mode = readOnly || failure.code === 'STORE_IN_USE' ? 'error' : 'local'
  setStorageFailure(failure)
  setStorageMode(mode)
  notifyStoreReady()
  if (shouldNoticeStorage(failure.code)) {
    rememberStorageNotice(failure.code)
    if (mode === 'error') notifyStoreError({ code: failure.code, message: failure.message })
    else notifyStoreNotice({ kind: 'notSwitched', code: failure.code })
  }
  return mode
}

async function runBoot(): Promise<StorageMode> {
  startCrossTabSync()
  const connected = storageMode() === 'host'
  const marked = storage() !== null && hostModeMarked()
  upgradeDeviceStorage()

  let snapshot
  try {
    snapshot = await fetchSnapshot()
  } catch (error) {
    // Another tab can switch while the probe is in flight. Check again before allowing local writes.
    const readOnly = connected || storageMode() === 'error' || marked || (storage() !== null && hostModeMarked())
    const failure = failureOf(error)
    if (!readOnly && failure.code !== 'STORE_IN_USE') upgradeLocalNotes()
    return refuse(failure, readOnly)
  }

  // A completely blocked browser store cannot contribute a snapshot. An accessible store
  // with a failed key read must be retried before a partial import can become permanent.
  if (connected && !marked) markHostMode()
  if (!connected && !marked && storage() && !hostModeMarked()) {
    const legacy = readLegacySnapshot()
    const incomplete = snapshot.data.prefs?.migration?.complete === false
    const localNoteCount = legacyNoteCount(legacy)
    if ((incomplete || snapshot.empty) && hasLegacyData(legacy)) {
      // Record success before refreshing. If the refresh fails, do not reopen the browser copy.
      const result = await migrate(legacy)
      markHostMode()
      snapshot = await fetchSnapshot()
      if (result.keptLocal && localNoteCount > 0) notifyStoreNotice({ kind: 'keptLocal' })
      else if (!result.alreadyComplete && result.notesMigrated > 0) {
        notifyStoreNotice({ kind: 'migrated', count: result.notesMigrated })
      }
    } else {
      markHostMode()
      if (!incomplete && !snapshot.empty && localNoteCount > 0) notifyStoreNotice({ kind: 'keptLocal' })
    }
  }

  hydrateHost(snapshot.data)
  setStorageFailure(null)
  setStorageMode('host')
  notifyStoreReady()
  return 'host'
}

/** Decide once per page load; later callers share the same promise. */
export function bootStorage(): Promise<StorageMode> {
  if (!booting) return startBoot()
  return booting
}

/** Force a new probe from the panel's reconnect action. */
export function retryStorage(): Promise<StorageMode> {
  if (inFlight) return bootStorage()
  if (storageMode() === 'local') setStorageMode('probing')
  return startBoot()
}

function startBoot(): Promise<StorageMode> {
  inFlight = true
  booting = runBoot()
    .catch(error => refuse(failureOf(error), true))
    .finally(() => { inFlight = false })
  return booting
}
