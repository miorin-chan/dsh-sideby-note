/** Three-state note binding model: workspace (default) / session (explicit) / none. */
import type { PanelKey } from '../i18n/panel/zh'
import { UNASSIGNED_WORKSPACE } from '../scope'
import { normalizeLinkedSessionId } from './id'

export type BindingLevel = 'session' | 'workspace' | 'none'

export type NoteBinding =
  | { level: 'session'; workspaceId: string; sessionId: string }
  | { level: 'workspace'; workspaceId: string; sessionId: undefined }
  | { level: 'none'; workspaceId: typeof UNASSIGNED_WORKSPACE; sessionId: undefined }

export interface BindingContext {
  /** Active session's real workspace ID, or null when standalone or still resolving. */
  workspaceId: string | null
  /** True while workspace membership has not resolved yet. */
  pending: boolean
  /** Active session ID when started and bindable; undefined for blank or non-conversation views. */
  sessionId: string | undefined
}

export interface DraftBindingPatch {
  /** Explicit workspace override, or null to clear the override and follow the active workspace. */
  workspaceId: string | null
  /** Explicit session ID, null to unlink, or 'reset' to clear overrides back to the workspace-only default. */
  linkedSessionId: string | null | 'reset'
}

export function bindingContextOf(workspaceId: string | null, sessionId: string | undefined): BindingContext {
  return {
    workspaceId: workspaceId && workspaceId !== UNASSIGNED_WORKSPACE ? workspaceId : null,
    pending: workspaceId === null,
    sessionId: normalizeLinkedSessionId(sessionId),
  }
}

/** Classify a stored workspace owner and optional session reference into one binding state. */
export function classifyBinding(workspaceId: string, linkedSessionId?: string | null): NoteBinding {
  const sessionId = normalizeLinkedSessionId(linkedSessionId)
  const owner = workspaceId || UNASSIGNED_WORKSPACE
  if (sessionId) return { level: 'session', workspaceId: owner, sessionId }
  if (owner !== UNASSIGNED_WORKSPACE) return { level: 'workspace', workspaceId: owner, sessionId: undefined }
  return { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined }
}

/**
 * Resolve the effective binding of a composer draft in the current context.
 * Manual drafts default to workspace-only (or unassigned when no workspace exists);
 * a session link is present only when explicitly chosen or preserved by recall.
 */
export function resolveDraftBinding(
  draft: { workspaceId?: string; linkedSessionId?: string | null },
  ctx: BindingContext,
): NoteBinding | null {
  const owner = draft.workspaceId ?? (ctx.pending ? null : ctx.workspaceId ?? UNASSIGNED_WORKSPACE)
  if (!owner) return null
  const linkedSessionId = draft.linkedSessionId ? normalizeLinkedSessionId(draft.linkedSessionId) : undefined
  return classifyBinding(owner, linkedSessionId)
}

/** Map a target binding to the minimal composer draft override fields. */
export function draftStorageForBinding(
  target: NoteBinding,
  ctx: BindingContext,
  hasContent: boolean,
): DraftBindingPatch {
  const defaultOwner = ctx.workspaceId ?? UNASSIGNED_WORKSPACE
  // A draft with content remembers its destination across context switches;
  // an empty draft keeps only explicit overrides and follows the current context.
  const workspaceId = hasContent
    ? target.workspaceId
    : target.workspaceId === defaultOwner ? null : target.workspaceId
  if (target.level === 'session') {
    return {
      workspaceId,
      linkedSessionId: target.sessionId,
    }
  }
  if (target.level === 'workspace') {
    const matchesDefault = !hasContent && target.workspaceId === defaultOwner
    return {
      workspaceId,
      linkedSessionId: matchesDefault ? 'reset' : null,
    }
  }
  const matchesStandaloneDefault = !hasContent && defaultOwner === UNASSIGNED_WORKSPACE
  return {
    workspaceId,
    linkedSessionId: matchesStandaloneDefault ? 'reset' : null,
  }
}

export function bindingStateKey(level: BindingLevel): PanelKey {
  if (level === 'session') return 'binding.session'
  if (level === 'workspace') return 'binding.workspace'
  return 'binding.none'
}

/** Format compact pill text and accessible label for the current draft destination or row binding. */
export function describeDestination(
  current: NoteBinding,
  workspaceName: string | undefined,
  sessionName: string | undefined,
  say: (key: PanelKey, vars?: Record<string, string>) => string,
): { text: string; label: string } {
  if (current.level === 'none') {
    const unassigned = say('scope.unassigned')
    return { text: unassigned, label: `${say('binding.none')} · ${unassigned}` }
  }
  if (current.level === 'workspace') {
    const name = workspaceName || current.workspaceId
    return { text: name, label: `${say('binding.workspace')} · ${name}` }
  }
  const hasRealWorkspace = current.workspaceId !== UNASSIGNED_WORKSPACE
  const sessionLabel = sessionName || say('session.linked')
  const text = hasRealWorkspace && workspaceName ? `${workspaceName} · ${sessionLabel}` : sessionLabel
  return { text, label: `${say('binding.session')} · ${text}` }
}
