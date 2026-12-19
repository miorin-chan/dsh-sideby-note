import React from 'react'
import { workspaceChoices, workspaceById } from '../scope'
import { IconChevron, Menu, withTooltip } from './primitives'

const h = React.createElement
const visibleRows = 8

interface WorkspacePickerProps {
  say: (key: string, vars?: Record<string, string>) => string
  selectedId?: string
  sessionWorkspaceId?: string
  destination?: string
  buttonRef?: React.Ref<HTMLButtonElement>
  onSelect: (id: string) => void
}

/** The header changes the panel context. A pinned draft can choose its own destination. */
export function WorkspacePicker({ say, selectedId, sessionWorkspaceId, destination, buttonRef, onSelect }: WorkspacePickerProps) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const choices = workspaceChoices()
  const close = () => {
    setOpen(false)
    setQuery('')
  }
  const label = destination ? `${destination} · ${say('add.changeWorkspace')}` : say('scope.switchWorkspace')
  const searchable = choices.length > visibleRows
  const needle = searchable ? query.trim().toLocaleLowerCase() : ''
  const items = open ? choices.map(({ workspaceId: id, title }) => {
    const name = title || id
    return { id, label: id === sessionWorkspaceId ? say('item.currentWorkspace', { workspace: name }) : name }
  }).filter(item => item.label.toLocaleLowerCase().includes(needle)) : []
  return h(Menu, {
    className: destination ? 'dsh-an-draftPicker' : 'dsh-an-scopePicker',
    align: destination ? 'start' : 'end', portal: true, compact: true, maxVisibleRows: visibleRows,
    open, onClose: close, selectedId, items,
    search: searchable ? {
      label: say('scope.search'), value: query, onChange: setQuery,
      emptyMessage: say('scope.noMatches'), skipAutoFocusOnTouch: true,
    } : undefined,
    onSelect: id => {
      close()
      if (id !== selectedId && workspaceById(id)) onSelect(id)
    },
    anchor: withTooltip(label, h('button', {
      type: 'button', ref: buttonRef, className: 'dsh-an-pickerBtn', 'aria-label': label,
      'aria-haspopup': 'menu', 'aria-expanded': open,
      onClick: () => open ? close() : setOpen(true),
    }, destination && h('bdi', { className: 'dsh-an-scopeName' }, destination), h(IconChevron)), { disabled: open }),
  })
}
