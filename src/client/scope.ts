import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'

/** The active conversation and workspace catalog shared by the panel and badge. */
export type ScopeMode = 'global' | 'workspace'

export type NoteWorkspace = Pick<WorkspaceView, 'workspaceId' | 'title'> & {
  sessionIds: readonly string[]
}

export const UNASSIGNED_WORKSPACE = 'sideby-note:unassigned'

let binding: { sessionId: string; workspace: NoteWorkspace | null; ready: boolean; canBind: () => boolean; catalogReady: boolean } = {
  sessionId: '', workspace: null, ready: true, canBind: () => false, catalogReady: false,
}
let workspaces: NoteWorkspace[] = []

export function bindWorkspace(sessionId: string, workspace: NoteWorkspace | null, ready: boolean, catalog: NoteWorkspace[] | null, canBind: () => boolean) {
  binding = { sessionId, workspace, ready, canBind, catalogReady: catalog !== null }
  workspaces = catalog ?? []
}

export function syncWorkspaceCatalog(catalog: NoteWorkspace[] | null) {
  binding = { ...binding, catalogReady: catalog !== null }
  workspaces = catalog ?? []
}

export function workspaceForSession(sessionId: string) {
  return binding.sessionId === sessionId ? binding.workspace : null
}

export function workspaceCatalogReady() {
  return binding.catalogReady
}

export function workspaceChoices(): readonly NoteWorkspace[] {
  return workspaces
}

export function workspaceById(workspaceId: string) {
  return workspaces.find(workspace => workspace.workspaceId === workspaceId)
}

export function sessionReadyFor(sessionId: string) {
  return binding.sessionId !== sessionId || binding.ready
}

export function bindableSessionId(sessionId: string): string | undefined {
  return sessionId && binding.sessionId === sessionId && binding.ready && binding.canBind() ? sessionId : undefined
}
