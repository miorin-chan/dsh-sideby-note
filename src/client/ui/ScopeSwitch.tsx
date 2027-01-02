/** Segmented list-filter switch with open-note counts; keeps its pill shape across surfaces. */
import React from 'react'
import { UNASSIGNED_WORKSPACE, workspaceById, workspaceChoices, type ScopeMode } from '../scope'
import { BindingGlyph, Glyph, withTooltip } from './primitives'
import { ScopePicker } from './WorkspacePicker'

const h = React.createElement

export interface ScopeSwitchProps {
  say: (key: string, vars?: Record<string, string | number>) => string
  scopeMode: ScopeMode
  activeFilterId: string | null
  pinnedFilterId: string | null
  globalOpenCount: number | null
  unassignedOpenCount: number | null
  workspaceOpenCount: (id: string) => number | null
  sessionWorkspaceId?: string
  workspacePending: boolean
  countStatus: string
  onScopeChange: (mode: ScopeMode, targetId?: string) => void
  onFilterSelect: (target: 'global' | string) => void
}

function countText(count: number | null) {
  return h('span', { className: 'dsh-an-scopeCount' }, count ?? '—')
}

export function ScopeSwitch({
  say, scopeMode, activeFilterId, pinnedFilterId, globalOpenCount, unassignedOpenCount,
  workspaceOpenCount, sessionWorkspaceId, workspacePending, countStatus, onScopeChange, onFilterSelect,
}: ScopeSwitchProps) {
  const countLabel = (count: number | null) => count === null ? countStatus : say('dock.count', { n: count })
  const globalName = say('scope.global')
  const globalLabel = `${globalName} · ${countLabel(globalOpenCount)}`
  const globalContent = [h('span', null, globalName), countText(globalOpenCount)]
  const pickerRef = React.useRef<HTMLButtonElement>(null)

  const secondId = scopeMode === 'workspace' && activeFilterId
    ? activeFilterId
    : sessionWorkspaceId ?? pinnedFilterId ?? undefined
  const secondValid = secondId === UNASSIGNED_WORKSPACE || Boolean(secondId && workspaceById(secondId))
  const resolvedSecondId = secondValid ? secondId : undefined

  const choices = workspaceChoices()
  const hasExtraChoices = choices.length > 0 && (
    !resolvedSecondId
    || choices.some(choice => choice.workspaceId !== resolvedSecondId)
    || (resolvedSecondId !== UNASSIGNED_WORKSPACE && (unassignedOpenCount ?? 0) > 0)
  )
  const picker = hasExtraChoices && h(ScopePicker, {
    key: 'picker',
    buttonRef: pickerRef,
    say,
    selectedId: scopeMode === 'global' ? 'global' : (activeFilterId ?? 'global'),
    sessionWorkspaceId,
    globalOpenCount,
    unassignedOpenCount,
    workspaceOpenCount,
    onSelect: onFilterSelect,
  })

  const scopeButton = (
    mode: ScopeMode,
    label: string,
    hint: string,
    extraProps: Record<string, unknown>,
    ...content: React.ReactNode[]
  ) => withTooltip(
    `${hint} · ${label}`,
    h('button', {
      type: 'button',
      className: mode === 'workspace' ? 'dsh-an-scopeBtn dsh-an-scopeWorkspace' : 'dsh-an-scopeBtn',
      'data-scope-mode': mode,
      'aria-label': label,
      'aria-pressed': scopeMode === mode,
      ...extraProps,
    }, ...content),
  )

  if (!resolvedSecondId && !picker) {
    return h('div', { className: workspacePending ? 'dsh-an-scope' : 'dsh-an-scopeSummary' },
      h('span', { className: 'dsh-an-srOnly' }, globalLabel),
      h('span', { className: 'dsh-an-scopeSummaryContent', title: globalLabel, 'aria-hidden': true }, ...globalContent),
      workspacePending && h('span', { className: 'dsh-an-scopePending', title: say('scope.loading'), 'aria-hidden': true },
        h('span', { className: 'dsh-an-scopeIcon' }, h(Glyph, { name: 'IconFolderOpenOutlineRegular', size: 14 })),
        countText(null),
      ),
    )
  }

  if (!resolvedSecondId) {
    return h('div', { className: 'dsh-an-scope', role: 'group', 'aria-label': say('scope.label') },
      scopeButton('global', globalLabel, say('scope.globalHint'), {
        onClick: () => onScopeChange('global'),
      }, ...globalContent),
      workspacePending && h('span', { className: 'dsh-an-scopePending', title: say('scope.loading'), 'aria-hidden': true },
        h('span', { className: 'dsh-an-scopeIcon' }, h(Glyph, { name: 'IconFolderOpenOutlineRegular', size: 14 })),
        countText(null),
      ),
      picker,
    )
  }

  const isUnassigned = resolvedSecondId === UNASSIGNED_WORKSPACE
  const isLocal = !isUnassigned && resolvedSecondId === sessionWorkspaceId
  const secondName = isUnassigned
    ? say('scope.unassigned')
    : workspaceById(resolvedSecondId)?.title || say('scope.workspace')
  const secondTitle = isLocal ? say('item.currentWorkspace', { workspace: secondName }) : secondName
  const secondCount = isUnassigned ? unassignedOpenCount : workspaceOpenCount(resolvedSecondId)
  const secondLabel = `${secondTitle} · ${countLabel(secondCount)}`
  const secondIcon = h('span', { className: 'dsh-an-scopeIcon', 'aria-hidden': true },
    isUnassigned
      ? h(BindingGlyph, { size: 13, level: 'none' })
      : h(Glyph, { name: 'IconFolderOpenOutlineRegular', size: 14 }),
  )

  return h('div', { className: 'dsh-an-scope', role: 'group', 'aria-label': say('scope.label') },
    scopeButton('global', globalLabel, say('scope.globalHint'), {
      onClick: () => onScopeChange('global'),
    }, ...globalContent),
    scopeButton('workspace', secondLabel, say(isLocal ? 'scope.workspaceHint' : 'scope.label'), {
      'data-visiting': !isLocal ? 'true' : undefined,
      onClick: () => onScopeChange('workspace', resolvedSecondId),
    }, secondIcon, h('bdi', { className: 'dsh-an-scopeName' }, secondName), countText(secondCount)),
    picker,
  )
}
