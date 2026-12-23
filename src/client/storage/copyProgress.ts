/** In-memory progressive copy state for open notes in this browser tab. */
import type { CopyProgress } from '../domain/takeout'

const store = new Map<string, CopyProgress>()
const listeners = new Set<() => void>()
let revision = 0
const notify = () => { revision += 1; for (const listener of listeners) listener() }

export const subscribeCopyProgress = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const copyProgressRevision = () => revision
export const readCopyProgress = (key: string) => store.get(key)
export const writeCopyProgress = (key: string, progress: CopyProgress) => { store.set(key, progress); notify() }
export const clearCopyProgress = (key: string) => { if (store.delete(key)) notify() }
export const clearAllCopyProgress = () => { if (store.size) { store.clear(); notify() } }
