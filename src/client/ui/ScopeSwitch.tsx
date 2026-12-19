/** Segmented switch with a pending-note count for each list scope. */
import React from 'react'
import { workspaceChoices, type ScopeMode } from '../scope'
import { Glyph, withTooltip } from './primitives'
import { WorkspacePicker } from './WorkspacePicker'

const h = React.createElement

export interface ScopeSwitchProps {
  say: (key: string, vars?: Record<string, string | number>) => string
  scopeMode: ScopeMode
  globalOpenCount: number | null
  workspaceOpenCount: number | null
  workspaceName: string | null
  workspaceId?: string
  sessionWorkspaceId?: string
  onWorkspaceChange: (id: string) => void
  workspacePending: boolean
  countStatus: string
  onScopeChange: (mode: ScopeMode) => void
}

function countText(count: number | null) {
  return h('span', { className: 'dsh-an-scopeCount' }, count ?? '—')
}

export function ScopeSwitch({
  say, scopeMode, globalOpenCount, workspaceOpenCount, workspaceName, workspacePending, countStatus, onScopeChange,
  workspaceId, sessionWorkspaceId, onWorkspaceChange,
}: ScopeSwitchProps) {
  const countLabel = (count: number | null) => count === null ? countStatus : say('dock.count', { n: count })
  const globalName = say('scope.global')
  const globalLabel = `${globalName} · ${countLabel(globalOpenCount)}`
  const globalContent = [h('span', null, globalName), countText(globalOpenCount)]
  const workspaceIcon = h('span', { className: 'dsh-an-scopeIcon', 'aria-hidden': true },
    h(Glyph, { name: 'IconFolderOpenOutlineRegular', size: 14 }),
  )
  const pickerRef = React.useRef<HTMLButtonElement>(null)
  const picker = workspaceChoices().some(choice => choice.workspaceId !== sessionWorkspaceId) && h(WorkspacePicker, {
    key: 'picker', buttonRef: pickerRef, say, sessionWorkspaceId, selectedId: scopeMode === 'workspace' ? workspaceId : undefined,
    onSelect: onWorkspaceChange,
  })

  if (!workspaceName) {
    return h('div', { className: workspacePending ? 'dsh-an-scope' : 'dsh-an-scopeSummary' },
      h('span', { className: 'dsh-an-srOnly' }, globalLabel),
      h('span', { className: 'dsh-an-scopeSummaryContent', title: globalLabel, 'aria-hidden': true }, ...globalContent),
      workspacePending && h('span', { className: 'dsh-an-scopePending', title: say('scope.loading'), 'aria-hidden': true },
        workspaceIcon, countText(null),
      ),
      picker,
    )
  }

  const local = workspaceId === sessionWorkspaceId
  const workspaceTitle = local ? say('item.currentWorkspace', { workspace: workspaceName }) : workspaceName
  const workspaceLabel = `${workspaceTitle} · ${countLabel(workspaceOpenCount)}`
  const scopeButton = (mode: ScopeMode, label: string, hint: string, ...content: React.ReactNode[]) => withTooltip(
    `${hint} · ${label}`,
    h('button', {
      type: 'button',
      className: mode === 'workspace' ? 'dsh-an-scopeBtn dsh-an-scopeWorkspace' : 'dsh-an-scopeBtn',
      'data-scope-mode': mode,
      'aria-label': label,
      'aria-pressed': scopeMode === mode,
      onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
        // With no session workspace, Global becomes a non-interactive summary.
        if (mode === 'global' && !sessionWorkspaceId && event.currentTarget === document.activeElement) {
          pickerRef.current?.focus({ preventScroll: true })
        }
        onScopeChange(mode)
      },
    }, ...content),
  )
  return h('div', { className: 'dsh-an-scope', role: 'group', 'aria-label': say('scope.label') },
    scopeButton('global', globalLabel, say('scope.globalHint'), ...globalContent),
    scopeButton('workspace', workspaceLabel, say(local ? 'scope.workspaceHint' : 'scope.label'),
      workspaceIcon, h('bdi', { className: 'dsh-an-scopeName' }, workspaceName), countText(workspaceOpenCount),
    ),
    picker,
  )
}
