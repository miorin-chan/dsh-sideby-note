/** The filtered view and a serialized writer for workspace records. */
import React from 'react'
import { SESSION_STORAGE_KEY, WORKSPACE_STORAGE_KEY } from '../constants'
import { STORE_READY_LISTENERS, TODO_LISTENERS } from '../storage/events'
import { storageMode } from '../storage/state'
import { moveWorkspaceNote, readVisibleNotes, updateWorkspaceNotes } from '../storage/workspace'

export type WorkspaceNote = ReturnType<typeof readVisibleNotes>[number]

export function useMemoStore(workspaceFilter: string | null) {
  const [allItems, setAllItems] = React.useState(() => readVisibleNotes(null))
  const [syncError, setSyncError] = React.useState(false)

  React.useLayoutEffect(() => {
    setSyncError(false)
  }, [workspaceFilter])

  React.useEffect(() => {
    const refresh = () => setAllItems(readVisibleNotes(null))
    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_STORAGE_KEY || event.key === WORKSPACE_STORAGE_KEY || event.key === null) refresh()
    }
    const onReady = () => {
      refresh()
      if (storageMode() === 'host') setSyncError(false)
    }
    TODO_LISTENERS.add(refresh)
    STORE_READY_LISTENERS.add(onReady)
    window.addEventListener('storage', onStorage)
    return () => {
      TODO_LISTENERS.delete(refresh)
      STORE_READY_LISTENERS.delete(onReady)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const commit = React.useCallback(async (workspaceId: string, update: Parameters<typeof updateWorkspaceNotes>[1]) => {
    const ok = await updateWorkspaceNotes(workspaceId, update)
    setSyncError(!ok)
    if (ok) setAllItems(readVisibleNotes(null))
    return ok
  }, [])

  const moveNote = React.useCallback(async (
    fromWorkspaceId: string,
    toWorkspaceId: string,
    noteId: string,
    expectedLinkedSessionId: string | undefined,
    linkedSessionId: string | undefined,
  ) => {
    const result = await moveWorkspaceNote(fromWorkspaceId, toWorkspaceId, noteId, expectedLinkedSessionId, linkedSessionId)
    setSyncError(!result.ok)
    if (result.ok) setAllItems(readVisibleNotes(null))
    return result
  }, [])

  return { allItems, syncError, commit, moveNote }
}
