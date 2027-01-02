import React from 'react'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { NoteBinding } from '../domain/binding'
import { UNASSIGNED_WORKSPACE, workspaceById, workspaceChoices } from '../scope'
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
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const choices = workspaceChoices()
  const close = () => {
    setOpen(false)
    setQuery('')
  }
  const label = say('scope.switchWorkspace')
  const searchable = choices.length > visibleRows
  const needle = searchable ? query.trim().toLocaleLowerCase() : ''

  const items: MenuEntry[] = React.useMemo(() => {
    if (!open) return []
    const matches = (text: string) => !needle || text.toLocaleLowerCase().includes(needle)
    const entries: MenuEntry[] = []
    const globalName = say('scope.global')
    if (matches(globalName)) {
      entries.push({
        id: 'global',
        label: menuRowLabel(globalName, globalOpenCount),
        icon: h(Glyph, { name: 'IconChecklistOutlineRegular', size: 14 }),
      })
    }
    const ordered = [
      ...choices.filter(choice => choice.workspaceId === sessionWorkspaceId),
      ...choices.filter(choice => choice.workspaceId !== sessionWorkspaceId),
    ]
    const wsEntries: MenuEntry[] = []
    for (const { workspaceId: id, title } of ordered) {
      const baseName = title || id
      const displayName = id === sessionWorkspaceId ? say('item.currentWorkspace', { workspace: baseName }) : baseName
      if (!matches(displayName) && !matches(baseName)) continue
      const count = workspaceOpenCount(id)
      wsEntries.push({
        id,
        label: menuRowLabel(displayName, count && count > 0 ? count : null),
        icon: h(Glyph, { name: 'IconFolderOpenOutlineRegular', size: 14 }),
      })
    }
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
  }, [open, needle, choices, sessionWorkspaceId, globalOpenCount, unassignedOpenCount, workspaceOpenCount, say])

  return h(Menu, {
    className: 'dsh-an-scopePicker',
    listClassName: 'dsh-an-pickerMenu',
    align: 'end',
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
      close()
      if (id === 'global') onSelect('global')
      else if (id === UNASSIGNED_WORKSPACE || workspaceById(id)) onSelect(id)
    },
    anchor: withTooltip(label, h('button', {
      type: 'button',
      ref: buttonRef,
      className: 'dsh-an-pickerBtn',
      'aria-label': label,
      'aria-haspopup': 'menu',
      'aria-expanded': open,
      onClick: () => open ? close() : setOpen(true),
    }, h(IconChevron)), { disabled: open }),
  })
}

export interface BindingMenuProps {
  say: SayFn
  current: NoteBinding | null
  variant: 'composer' | 'row'
  label: string
  tooltip: string
  pillText?: string
  ariaDescription?: string
  pending?: boolean
  disabled?: boolean
  sessionWorkspaceId?: string
  contextWorkspaceId?: string | null
  activeSessionId?: string
  currentSessionTitle?: string
  className?: string
  align?: 'start' | 'end'
  buttonRef?: React.Ref<HTMLButtonElement>
  onSelect: (target: NoteBinding, hadFocus: boolean) => void
}

/** Single-click binding menu shared by the persistent composer pill and row-end action. */
export function BindingMenu({
  say, current, variant, label, tooltip, pillText, ariaDescription, pending, disabled,
  sessionWorkspaceId, contextWorkspaceId, activeSessionId, currentSessionTitle,
  className, align, buttonRef, onSelect,
}: BindingMenuProps) {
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

  const primaryWsId = sessionWorkspaceId
    ?? (contextWorkspaceId && contextWorkspaceId !== UNASSIGNED_WORKSPACE && workspaceById(contextWorkspaceId) ? contextWorkspaceId : undefined)
    ?? (current && current.level !== 'none' && workspaceById(current.workspaceId) ? current.workspaceId : undefined)

  const selectedId = !current
    ? undefined
    : current.level === 'none'
      ? 'none'
      : current.level === 'workspace'
        ? (workspaceById(current.workspaceId) ? `ws:${current.workspaceId}` : 'keep-ws')
        : (current.sessionId === activeSessionId ? 'session' : 'keep-session')

  const items: MenuEntry[] = React.useMemo(() => {
    if (!open) return []
    const matches = (text: string) => !needle || text.toLocaleLowerCase().includes(needle)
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
    if (current?.level === 'session' && current.sessionId !== activeSessionId) {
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
      const wsLabel = current?.level === 'session' && current.workspaceId === primaryWsId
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
    } else if (current?.level === 'workspace' && !workspaceById(current.workspaceId)) {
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
    const others = choices.filter(choice => choice.workspaceId !== primaryWsId)
    const otherEntries: MenuEntry[] = []
    for (const { workspaceId: id, title } of others) {
      const name = title || id
      if (!matches(name)) continue
      otherEntries.push({
        id: `ws:${id}`,
        label: menuRowLabel(name),
        icon: h(BindingGlyph, { size: 14, level: 'workspace' }),
      })
    }
    if (otherEntries.length) {
      if (entries.length) entries.push({ type: 'separator', id: 'sep-ws' })
      entries.push(...otherEntries)
    }
    return entries
  }, [open, needle, activeSessionId, current, currentSessionTitle, primaryWsId, sessionWorkspaceId, choices, say])

  const level = current?.level ?? 'none'
  const isDisabled = Boolean(disabled || pending)
  const button = variant === 'composer'
    ? h('button', {
        type: 'button',
        ref: setRef,
        className: 'dsh-an-destBtn',
        'data-binding': level,
        'aria-label': label,
        'aria-description': ariaDescription,
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        disabled: isDisabled,
        onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
        onClick: () => { if (!isDisabled) open ? close() : setOpen(true) },
      },
      h(BindingGlyph, { size: 15, level }),
      h('bdi', { className: 'dsh-an-destText' }, pillText ?? label),
      h('span', { className: 'dsh-an-destChevron', 'aria-hidden': true }, h(IconChevron)),
    )
    : h('button', {
        type: 'button',
        ref: setRef,
        className: 'dsh-an-iconBtn dsh-an-sessionBinding',
        'data-binding': level,
        'aria-label': label,
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        disabled: isDisabled,
        onClick: () => { if (!isDisabled) open ? close() : setOpen(true) },
      }, h(BindingGlyph, { size: 14, level }))

  return h(Menu, {
    className: className ?? (variant === 'composer' ? 'dsh-an-destPicker' : 'dsh-an-rowBindingPicker'),
    listClassName: 'dsh-an-pickerMenu',
    align: align ?? (variant === 'composer' ? 'start' : 'end'),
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
      close()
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
    anchor: withTooltip(tooltip, button, { disabled: open }),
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
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const choices = workspaceChoices()
  const close = () => {
    setOpen(false)
    setQuery('')
  }
  const searchable = choices.length > visibleRows
  const needle = searchable ? query.trim().toLocaleLowerCase() : ''
  const items: MenuEntry[] = open
    ? choices
        .filter(({ title, workspaceId }) => !needle || (title || workspaceId).toLocaleLowerCase().includes(needle))
        .map(({ workspaceId, title }) => ({
          id: workspaceId,
          label: menuRowLabel(title || workspaceId),
          icon: h(BindingGlyph, { size: 14, level: 'workspace' }),
        }))
    : []
  const isDisabled = Boolean(disabled || pending)
  return h(Menu, {
    className: 'dsh-an-insertPicker',
    listClassName: 'dsh-an-pickerMenu',
    align: 'start',
    portal: true,
    compact: true,
    maxVisibleRows: visibleRows,
    open,
    onClose: close,
    items,
    search: searchable ? {
      label: say('scope.search'),
      value: query,
      onChange: setQuery,
      emptyMessage: say('scope.noMatches'),
      skipAutoFocusOnTouch: true,
    } : undefined,
    onSelect: id => {
      close()
      if (triggerRef.current && workspaceById(id)) onPick(id, triggerRef.current)
    },
    anchor: withTooltip(label, h('button', {
      type: 'button',
      ref: triggerRef,
      className: 'dsh-an-iconBtn dsh-an-insert',
      'aria-label': label,
      'aria-haspopup': 'menu',
      'aria-expanded': open,
      'aria-busy': pending || undefined,
      'aria-disabled': isDisabled || undefined,
      'data-loading': pending ? 'true' : undefined,
      onClick: () => { if (!isDisabled) open ? close() : setOpen(true) },
    }, icon), { disabled: open }),
  })
}

export { menuRowAriaLabel }
