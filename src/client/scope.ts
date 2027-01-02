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
let lastActiveWorkspaceId: string | undefined

export function bindWorkspace(sessionId: string, workspace: NoteWorkspace | null, ready: boolean, catalog: NoteWorkspace[] | null, canBind: () => boolean) {
  binding = { sessionId, workspace, ready, canBind, catalogReady: catalog !== null }
  workspaces = catalog ?? []
  if (workspace?.workspaceId) lastActiveWorkspaceId = workspace.workspaceId
}

export function syncWorkspaceCatalog(catalog: NoteWorkspace[] | null) {
  binding = { ...binding, catalogReady: catalog !== null }
  workspaces = catalog ?? []
}

export function workspaceForSession(sessionId: string) {
  return binding.sessionId === sessionId ? binding.workspace : null
}

/** Resolve the owning workspace of any catalogued session, including archived or background chats. */
export function workspaceForAnySession(sessionId: string): NoteWorkspace | null {
  if (!sessionId) return null
  return workspaces.find(workspace => workspace.sessionIds.includes(sessionId)) ?? null
}

/** Return the most recently active conversation's workspace when it is still in the catalog. */
export function recentContextWorkspace(): NoteWorkspace | null {
  if (!lastActiveWorkspaceId) return null
  return workspaceById(lastActiveWorkspaceId) ?? null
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
