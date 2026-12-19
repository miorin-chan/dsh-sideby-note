/** Three-state note binding model: session -> workspace -> none. */
import type { MessageKey } from '../i18n/zh'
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
  /** Active session ID when started and bindable; undefined for blank sessions. */
  sessionId: string | undefined
}

export interface DraftBindingPatch {
  /** Explicit workspace override, or null to clear the override and follow the active workspace. */
  workspaceId: string | null
  /** Explicit session ID, null to unlink, or 'reset' to follow the active session. */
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

/** Resolve the effective binding of a composer draft in the current context. */
export function resolveDraftBinding(
  draft: { workspaceId?: string; linkedSessionId?: string | null },
  ctx: BindingContext,
): NoteBinding | null {
  const owner = draft.workspaceId ?? (ctx.pending ? null : ctx.workspaceId ?? UNASSIGNED_WORKSPACE)
  if (!owner) return null
  const linkedSessionId = draft.linkedSessionId === undefined
    ? (owner === (ctx.workspaceId ?? UNASSIGNED_WORKSPACE) ? ctx.sessionId : undefined)
    : draft.linkedSessionId ?? undefined
  return classifyBinding(owner, linkedSessionId)
}

/**
 * Advance one step in the binding cycle: session -> workspace -> none -> session.
 * Levels unavailable in the current context (blank or standalone sessions) are skipped.
 */
export function nextBinding(current: NoteBinding, ctx: BindingContext): NoteBinding | null {
  switch (current.level) {
    case 'session':
      if (current.workspaceId !== UNASSIGNED_WORKSPACE) {
        return { level: 'workspace', workspaceId: current.workspaceId, sessionId: undefined }
      }
      return { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined }
    case 'workspace':
      return { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined }
    case 'none':
      if (ctx.pending) return null
      if (ctx.sessionId) {
        return { level: 'session', workspaceId: ctx.workspaceId ?? UNASSIGNED_WORKSPACE, sessionId: ctx.sessionId }
      }
      if (ctx.workspaceId) {
        return { level: 'workspace', workspaceId: ctx.workspaceId, sessionId: undefined }
      }
      return null
  }
}

/** Map a target binding to the minimal composer draft override fields. */
export function draftStorageForBinding(
  target: NoteBinding,
  ctx: BindingContext,
  hasContent: boolean,
): DraftBindingPatch {
  const defaultOwner = ctx.workspaceId ?? UNASSIGNED_WORKSPACE
  // A draft with content remembers its destination across context switches;
  // an empty draft only stores overrides and follows the current context.
  const workspaceId = hasContent
    ? target.workspaceId
    : target.workspaceId === defaultOwner ? null : target.workspaceId
  if (target.level === 'session') {
    return {
      workspaceId,
      linkedSessionId: hasContent ? target.sessionId : 'reset',
    }
  }
  if (target.level === 'workspace') {
    const matchesBlankDefault = !ctx.sessionId && !hasContent && workspaceId === null
    return {
      workspaceId,
      linkedSessionId: matchesBlankDefault ? 'reset' : null,
    }
  }
  const matchesBlankStandaloneDefault = !ctx.sessionId && !ctx.workspaceId && !hasContent && workspaceId === null
  return {
    workspaceId,
    linkedSessionId: matchesBlankStandaloneDefault ? 'reset' : null,
  }
}

export function bindingStateKey(level: BindingLevel): MessageKey {
  if (level === 'session') return 'binding.session'
  if (level === 'workspace') return 'binding.workspace'
  return 'binding.none'
}

export function bindingActionKey(current: NoteBinding, next: NoteBinding): MessageKey {
  if (next.level === 'session') return 'binding.toSession'
  if (next.level === 'workspace') {
    return current.level === 'session' ? 'binding.toWorkspaceOnly' : 'binding.toWorkspace'
  }
  return 'binding.toNone'
}

/** Format the composer button's accessible label, next-action description and tooltip. */
export function describeComposerBinding(
  current: NoteBinding,
  next: NoteBinding | null,
  targetName: string | undefined,
  say: (key: MessageKey) => string,
): { label: string; actionLabel?: string; tooltip: string } {
  const base = say(bindingStateKey(current.level))
  const label = current.level !== 'none' && targetName ? `${base} · ${targetName}` : base
  const actionLabel = next ? say(bindingActionKey(current, next)) : undefined
  return {
    label,
    actionLabel,
    tooltip: actionLabel ? `${label} · ${actionLabel}` : label,
  }
}
