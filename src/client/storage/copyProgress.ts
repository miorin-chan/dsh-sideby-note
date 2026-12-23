/**
 * In-memory progressive copy state for open notes in this browser tab.
 *
 * Keyed by `noteContentKey` so edits, recalls, moves across workspaces, or
 * replacement notes automatically discard stale takeout progress while closing
 * and reopening the popover keeps it intact.
 */
import type { CopyProgress } from '../domain/takeout'

const progressByNote = new Map<string, CopyProgress>()
const listeners = new Set<() => void>()
let revision = 0

function notify() {
  revision += 1
  for (const listener of listeners) listener()
}

export function subscribeCopyProgress(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function copyProgressRevision(): number {
  return revision
}

export function readCopyProgress(contentKey: string): CopyProgress | undefined {
  return progressByNote.get(contentKey)
}

export function writeCopyProgress(contentKey: string, progress: CopyProgress): void {
  progressByNote.set(contentKey, progress)
  notify()
}

export function clearCopyProgress(contentKey: string): void {
  if (!progressByNote.delete(contentKey)) return
  notify()
}

export function clearAllCopyProgress(): void {
  if (!progressByNote.size) return
  progressByNote.clear()
  notify()
}
