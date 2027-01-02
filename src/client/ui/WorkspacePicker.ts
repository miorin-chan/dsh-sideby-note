/** Single shared workspace menu kernel powering scope filtering, composer selection, unassigned insert, and row rebinding. */
import React from 'react'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { NoteBinding } from '../domain/binding'
import { UNASSIGNED_WORKSPACE, workspaceById, workspaceChoices, type NoteWorkspace } from '../scope'
import { BindingGlyph, Glyph, IconChevron, Menu, withTooltip } from './primitives'

const h = React.createElement
const visibleRows = 8

type SayFn = (key: string, vars?: Record<string, string | number>) => string

function menuRowLabel(name: string, count?: number | null) {
  const showCount = count !== undefined && count !== null
  return h('span', { className: 'dsh-an-menuRowLabel' },
    h('bdi', { className: 'dsh-an-menuRowName' }, name),
    showCount ? h('span', { className: 'dsh-an-menuRowCount', 'aria-hidden': true }, String(count)) : null,
  )
}

function menuRowAriaLabel(say: SayFn, name: string, count?: number | null) {
  if (count === undefined || count === null || count <= 0) return name
  return `${name} · ${say('dock.count', { n: count })}`
}

function buildWorkspaceEntries(options: {
  choices: readonly NoteWorkspace[]
  priorityId?: string
  excludeId?: string
  currentSessionWorkspaceId?: string
  needle: string
  say: SayFn
  idPrefix: string
  icon: React.ReactNode
  countOf?: (id: string) => number | null
}): MenuEntry[] {
  const { choices, priorityId, excludeId, currentSessionWorkspaceId, needle, say, idPrefix, icon, countOf } = options
  const matches = (text: string) => !needle || text.toLocaleLowerCase().includes(needle)
  const filtered = excludeId ? choices.filter(choice => choice.workspaceId !== excludeId) : choices
  const ordered = priorityId
    ? [
        ...filtered.filter(choice => choice.workspaceId === priorityId),
        ...filtered.filter(choice => choice.workspaceId !== priorityId),
      ]
    : filtered
  const entries: MenuEntry[] = []
  for (const { workspaceId: id, title } of ordered) {
    const baseName = title || id
    const displayName = id === currentSessionWorkspaceId ? say('item.currentWorkspace', { workspace: baseName }) : baseName
    if (!matches(displayName) && !matches(baseName)) continue
    const rawCount = countOf?.(id)
    const count = rawCount && rawCount > 0 ? rawCount : null
    entries.push({
      id: `${idPrefix}${id}`,
      label: menuRowLabel(displayName, count),
      icon,
    })
  }
  return entries
}

interface WorkspaceMenuProps {
  say: SayFn
  className: string
  align: 'start' | 'end'
  selectedId?: string
  tooltip: string
  disabled?: boolean
  buttonRef?: React.Ref<HTMLButtonElement>
  buildItems: (context: { choices: readonly NoteWorkspace[]; needle: string; matches: (text: string) => boolean }) => MenuEntry[]
  onSelect: (id: string, hadFocus: boolean, trigger: HTMLButtonElement | null) => void
  renderTrigger: (state: {
    ref: (node: HTMLButtonElement | null) => void
    open: boolean
    toggle: () => void
  }) => React.ReactElement
}

function WorkspaceMenu({
  say, className, align, selectedId, tooltip, disabled, buttonRef, buildItems, onSelect, renderTrigger,
}: WorkspaceMenuProps) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const setRef = (node: HTMLButtonElement | null) => {
    triggerRef.current = node
    if (typeof buttonRef === 'function') buttonRef(node)
    else if (buttonRef && typeof buttonRef === 'object') (buttonRef as React.MutableRefObject<HTMLButtonElement | null>).current = node
  }
  const choices = workspaceChoices()
  const close = () => {
    setOpen(false)
    setQuery('')
  }
  const searchable = choices.length > visibleRows
  const needle = searchable ? query.trim().toLocaleLowerCase() : ''
  const matches = (text: string) => !needle || text.toLocaleLowerCase().includes(needle)
  const items = open ? buildItems({ choices, needle, matches }) : []
  const toggle = () => {
    if (!disabled) {
      if (open) close()
      else setOpen(true)
    }
  }
  return h(Menu, {
    className,
    listClassName: 'dsh-an-pickerMenu',
    align,
    portal: true,
    compact: true,
    maxVisibleRows: visibleRows,
    open,
    onClose: close,
    selectedId,
    items,
    search: searchable ? {
      label: say('scope.search'),
      value: query,
      onChange: setQuery,
      emptyMessage: say('scope.noMatches'),
      skipAutoFocusOnTouch: true,
    } : undefined,
    onSelect: id => {
      const hadFocus = document.activeElement === triggerRef.current
        || Boolean(document.activeElement?.closest('[role="menu"]'))
      const trigger = triggerRef.current
      close()
      onSelect(id, hadFocus, trigger)
    },
    anchor: withTooltip(tooltip, renderTrigger({ ref: setRef, open, toggle }), { disabled: open }),
  })
}

interface ScopePickerProps {
  say: SayFn
  selectedId: string
  sessionWorkspaceId?: string
  globalOpenCount: number | null
  unassignedOpenCount: number | null
  workspaceOpenCount: (id: string) => number | null
  buttonRef?: React.Ref<HTMLButtonElement>
  onSelect: (target: 'global' | string) => void
}

/** Header filter menu listing Global, workspaces with open counts, and Unassigned. */
export function ScopePicker({
  say, selectedId, sessionWorkspaceId, globalOpenCount, unassignedOpenCount, workspaceOpenCount, buttonRef, onSelect,
}: ScopePickerProps) {
  const label = say('scope.switchWorkspace')
  return h(WorkspaceMenu, {
    say,
    className: 'dsh-an-scopePicker',
    align: 'end',
    selectedId,
    tooltip: label,
    buttonRef,
    buildItems: ({ choices, needle, matches }) => {
      const entries: MenuEntry[] = []
      const globalName = say('scope.global')
      if (matches(globalName)) {
        entries.push({
          id: 'global',
          label: menuRowLabel(globalName, globalOpenCount),
          icon: h(Glyph, { name: 'IconChecklistOutlineRegular', size: 14 }),
        })
      }
      const wsEntries = buildWorkspaceEntries({
        choices,
        priorityId: sessionWorkspaceId,
        currentSessionWorkspaceId: sessionWorkspaceId,
        needle,
        say,
        idPrefix: '',
        icon: h(Glyph, { name: 'IconFolderOpenOutlineRegular', size: 14 }),
        countOf: workspaceOpenCount,
      })
      if (wsEntries.length) {
        if (entries.length) entries.push({ type: 'separator', id: 'sep-ws' })
        entries.push(...wsEntries)
      }
      const unassignedName = say('scope.unassigned')
      if (matches(unassignedName)) {
        entries.push({ type: 'separator', id: 'sep-unassigned' })
        entries.push({
          id: UNASSIGNED_WORKSPACE,
          label: menuRowLabel(unassignedName, unassignedOpenCount && unassignedOpenCount > 0 ? unassignedOpenCount : null),
          icon: h(BindingGlyph, { size: 14, level: 'none' }),
        })
      }
      return entries
    },
    onSelect: id => {
      if (id === 'global') onSelect('global')
      else if (id === UNASSIGNED_WORKSPACE || workspaceById(id)) onSelect(id)
    },
    renderTrigger: ({ ref, open, toggle }) => h('button', {
      type: 'button',
      ref,
      className: 'dsh-an-pickerBtn',
      'aria-label': label,
      'aria-haspopup': 'menu',
      'aria-expanded': open,
      onClick: toggle,
    }, h(IconChevron)),
  })
}

export interface WorkspacePickerProps {
  say: SayFn
  selectedId: string
  workspaceName: string
  sessionWorkspaceId?: string
  disabled?: boolean
  buttonRef?: React.Ref<HTMLButtonElement>
  onSelect: (workspaceId: string, hadFocus: boolean) => void
}

/** Pure workspace dropdown paired with the composer toggle when binding level is 'workspace'. */
export function WorkspacePicker({
  say, selectedId, workspaceName, sessionWorkspaceId, disabled, buttonRef, onSelect,
}: WorkspacePickerProps) {
  const label = `${workspaceName} · ${say('add.changeWorkspace')}`
  return h(WorkspaceMenu, {
    say,
    className: 'dsh-an-workspacePicker',
    align: 'start',
    selectedId,
    tooltip: label,
    disabled,
    buttonRef,
    buildItems: ({ choices, needle, matches }) => {
      const entries: MenuEntry[] = []
      if (selectedId === 'keep-ws') {
        const removedLabel = say('scope.removed')
        if (matches(removedLabel)) {
          entries.push({
            id: 'keep-ws',
            label: removedLabel,
            icon: h(BindingGlyph, { size: 14, level: 'workspace' }),
            disabled: true,
          })
        }
      }
      const wsEntries = buildWorkspaceEntries({
        choices,
        priorityId: sessionWorkspaceId,
        currentSessionWorkspaceId: sessionWorkspaceId,
        needle,
        say,
        idPrefix: '',
        icon: h(BindingGlyph, { size: 14, level: 'workspace' }),
      })
      if (entries.length && wsEntries.length) entries.push({ type: 'separator', id: 'sep-ws' })
      entries.push(...wsEntries)
      return entries
    },
    onSelect: (id, hadFocus) => {
      if (id !== 'keep-ws' && workspaceById(id)) onSelect(id, hadFocus)
    },
    renderTrigger: ({ ref, open, toggle }) => h('button', {
      type: 'button',
      ref,
      className: 'dsh-an-workspacePickerBtn',
      'aria-label': label,
      'aria-haspopup': 'menu',
      'aria-expanded': open,
      disabled,
      onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
      onClick: toggle,
    },
    h('bdi', { className: 'dsh-an-destText' }, workspaceName),
    h('span', { className: 'dsh-an-destChevron', 'aria-hidden': true }, h(IconChevron))),
  })
}

export interface RowBindingMenuProps {
  say: SayFn
  current: NoteBinding
  label: string
  tooltip: string
  disabled?: boolean
  sessionWorkspaceId?: string
  contextWorkspaceId?: string | null
  activeSessionId?: string
  currentSessionTitle?: string
  buttonRef?: React.Ref<HTMLButtonElement>
  onSelect: (target: NoteBinding, hadFocus: boolean) => void
}

/** Single-click binding menu at the end of persisted note rows. */
export function RowBindingMenu({
  say, current, label, tooltip, disabled,
  sessionWorkspaceId, contextWorkspaceId, activeSessionId, currentSessionTitle,
  buttonRef, onSelect,
}: RowBindingMenuProps) {
  const primaryWsId = sessionWorkspaceId
    ?? (contextWorkspaceId && contextWorkspaceId !== UNASSIGNED_WORKSPACE && workspaceById(contextWorkspaceId) ? contextWorkspaceId : undefined)
    ?? (current.level !== 'none' && workspaceById(current.workspaceId) ? current.workspaceId : undefined)

  const selectedId = current.level === 'none'
    ? 'none'
    : current.level === 'workspace'
      ? (workspaceById(current.workspaceId) ? `ws:${current.workspaceId}` : 'keep-ws')
      : (current.sessionId === activeSessionId ? 'session' : 'keep-session')

  const level = current.level
  return h(WorkspaceMenu, {
    say,
    className: 'dsh-an-rowBindingPicker',
    align: 'end',
    selectedId,
    tooltip,
    disabled,
    buttonRef,
    buildItems: ({ choices, needle, matches }) => {
      const entries: MenuEntry[] = []
      if (activeSessionId) {
        const linkSessionLabel = say('binding.toSession')
        if (matches(linkSessionLabel)) {
          entries.push({
            id: 'session',
            label: linkSessionLabel,
            icon: h(BindingGlyph, { size: 14, level: 'session' }),
          })
        }
      }
      if (current.level === 'session' && current.sessionId !== activeSessionId) {
        const existingLabel = say('binding.sessionNamed', { session: currentSessionTitle || say('session.linked') })
        if (matches(existingLabel)) {
          entries.push({
            id: 'keep-session',
            label: existingLabel,
            icon: h(BindingGlyph, { size: 14, level: 'session' }),
          })
        }
      }
      if (primaryWsId && workspaceById(primaryWsId)) {
        const wsTitle = workspaceById(primaryWsId)?.title || primaryWsId
        const wsLabel = current.level === 'session' && current.workspaceId === primaryWsId
          ? say('binding.toWorkspaceOnly')
          : primaryWsId === sessionWorkspaceId
            ? say('item.currentWorkspace', { workspace: wsTitle })
            : wsTitle
        if (matches(wsLabel) || matches(wsTitle)) {
          entries.push({
            id: `ws:${primaryWsId}`,
            label: menuRowLabel(wsLabel),
            icon: h(BindingGlyph, { size: 14, level: 'workspace' }),
          })
        }
      } else if (current.level === 'workspace' && !workspaceById(current.workspaceId)) {
        const removedLabel = say('scope.removed')
        if (matches(removedLabel)) {
          entries.push({
            id: 'keep-ws',
            label: removedLabel,
            icon: h(BindingGlyph, { size: 14, level: 'workspace' }),
            disabled: true,
          })
        }
      }
      const unassignedLabel = say('scope.unassigned')
      if (matches(unassignedLabel)) {
        entries.push({
          id: 'none',
          label: unassignedLabel,
          icon: h(BindingGlyph, { size: 14, level: 'none' }),
        })
      }
      const otherEntries = buildWorkspaceEntries({
        choices,
        excludeId: primaryWsId,
        needle,
        say,
        idPrefix: 'ws:',
        icon: h(BindingGlyph, { size: 14, level: 'workspace' }),
      })
      if (otherEntries.length) {
        if (entries.length) entries.push({ type: 'separator', id: 'sep-ws' })
        entries.push(...otherEntries)
      }
      return entries
    },
    onSelect: (id, hadFocus) => {
      if (id === 'keep-session' || id === 'keep-ws') return
      if (id === 'session' && activeSessionId) {
        onSelect({ level: 'session', workspaceId: sessionWorkspaceId ?? UNASSIGNED_WORKSPACE, sessionId: activeSessionId }, hadFocus)
      } else if (id === 'none') {
        onSelect({ level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined }, hadFocus)
      } else if (id.startsWith('ws:')) {
        const targetWs = id.slice(3)
        if (workspaceById(targetWs)) onSelect({ level: 'workspace', workspaceId: targetWs, sessionId: undefined }, hadFocus)
      }
    },
    renderTrigger: ({ ref, open, toggle }) => h('button', {
      type: 'button',
      ref,
      className: 'dsh-an-iconBtn dsh-an-sessionBinding',
      'data-binding': level,
      'aria-label': label,
      'aria-haspopup': 'menu',
      'aria-expanded': open,
      disabled,
      onClick: toggle,
    }, h(BindingGlyph, { size: 14, level })),
  })
}

interface TargetWorkspacePickerProps {
  say: SayFn
  label: string
  pending: boolean
  disabled?: boolean
  onPick: (workspaceId: string, trigger: HTMLButtonElement) => void
  icon: React.ReactNode
}

/** Pick which workspace receives a new session when inserting an unassigned or orphaned note. */
export function TargetWorkspacePicker({ say, label, pending, disabled, onPick, icon }: TargetWorkspacePickerProps) {
  const isDisabled = Boolean(disabled || pending)
  return h(WorkspaceMenu, {
    say,
    className: 'dsh-an-insertPicker',
    align: 'start',
    tooltip: label,
    disabled: isDisabled,
    buildItems: ({ choices, needle }) => buildWorkspaceEntries({
      choices,
      needle,
      say,
      idPrefix: '',
      icon: h(BindingGlyph, { size: 14, level: 'workspace' }),
    }),
    onSelect: (id, _hadFocus, trigger) => {
      if (trigger && workspaceById(id)) onPick(id, trigger)
    },
    renderTrigger: ({ ref, open, toggle }) => h('button', {
      type: 'button',
      ref,
      className: 'dsh-an-iconBtn dsh-an-insert',
      'aria-label': label,
      'aria-haspopup': 'menu',
      'aria-expanded': open,
      'aria-busy': pending || undefined,
      'aria-disabled': isDisabled || undefined,
      'data-loading': pending ? 'true' : undefined,
      onClick: toggle,
    }, icon),
  })
}

export { menuRowAriaLabel }
