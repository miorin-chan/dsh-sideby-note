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
  /** Contextual real workspace ID, or null when standalone or still resolving. */
  workspaceId: string | null
  /** True while workspace membership has not resolved yet. */
  pending: boolean
  /** Active session ID when started and bindable; undefined for blank or non-conversation views. */
  sessionId: string | undefined
}

export interface ComposerBindingContext {
  /** Default contextual real workspace ID (6-level chain), or null when pending or 0 workspaces exist. */
  defaultWorkspaceId: string | null
  /** True while workspace catalog has not resolved yet. */
  pending: boolean
  /** Active started and unarchived session ID, or undefined. */
  activeSessionId: string | undefined
  /** Real workspace ID owning activeSessionId, or null when standalone or absent. */
  sessionWorkspaceId: string | null
  /** Whether at least one real workspace exists in the catalog. */
  hasWorkspaces: boolean
  /** Optional validator checking whether a workspaceId is still in the live catalog. */
  isKnownWorkspace?: (workspaceId: string) => boolean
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

/**
 * Advance the bottom-left composer binding toggle by one step.
 * Normal cycle: workspace -> session -> none -> workspace (or workspace <-> none without an active session).
 * Foreign/recalled session draft cycles: session -> none -> default workspace -> current session
 * (or session -> workspace when no active session exists).
 */
export function nextComposerBinding(
  current: NoteBinding | null,
  ctx: ComposerBindingContext,
): NoteBinding | null {
  if (!current || ctx.pending) return null
  if (current.level === 'workspace') {
    if (ctx.activeSessionId) {
      return {
        level: 'session',
        workspaceId: ctx.sessionWorkspaceId ?? UNASSIGNED_WORKSPACE,
        sessionId: ctx.activeSessionId,
      }
    }
    return { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined }
  }
  if (current.level === 'session') {
    if (!ctx.activeSessionId) {
      if (ctx.hasWorkspaces) {
        const keepCurrent = current.workspaceId !== UNASSIGNED_WORKSPACE
          && (ctx.isKnownWorkspace ? ctx.isKnownWorkspace(current.workspaceId) : true)
        const wsId = keepCurrent ? current.workspaceId : ctx.defaultWorkspaceId
        if (wsId) return { level: 'workspace', workspaceId: wsId, sessionId: undefined }
      }
      return { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined }
    }
    return { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined }
  }
  if (ctx.hasWorkspaces && ctx.defaultWorkspaceId) {
    return { level: 'workspace', workspaceId: ctx.defaultWorkspaceId, sessionId: undefined }
  }
  if (ctx.activeSessionId) {
    return {
      level: 'session',
      workspaceId: ctx.sessionWorkspaceId ?? UNASSIGNED_WORKSPACE,
      sessionId: ctx.activeSessionId,
    }
  }
  return null
}

export function nextBindingActionKey(next: NoteBinding | null): PanelKey | undefined {
  if (!next) return undefined
  if (next.level === 'session') return 'binding.toSession'
  if (next.level === 'workspace') return 'binding.toWorkspace'
  return 'binding.toNone'
}

/** Map a target binding to the minimal composer draft override fields. */
export function draftStorageForBinding(
  target: NoteBinding,
  ctx: BindingContext,
  hasContent: boolean,
): DraftBindingPatch {
  const defaultOwner = ctx.workspaceId ?? UNASSIGNED_WORKSPACE
  // A session-linked draft always locks its owning workspace so filter switches never drift it.
  if (target.level === 'session') {
    return {
      workspaceId: target.workspaceId,
      linkedSessionId: target.sessionId,
    }
  }
  // A draft with content remembers its destination across context switches;
  // an empty draft keeps only explicit overrides and follows the current context.
  const workspaceId = hasContent
    ? target.workspaceId
    : target.workspaceId === defaultOwner ? null : target.workspaceId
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

/** Format compact display text and accessible label, placing session before workspace when session-linked. */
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
  const text = hasRealWorkspace && workspaceName ? `${sessionLabel} · ${workspaceName}` : sessionLabel
  return { text, label: `${say('binding.session')} · ${text}` }
}
