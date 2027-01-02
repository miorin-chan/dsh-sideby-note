/**
 * One note row shared by the floating popover and the main global view.
 *
 * The leading column carries the primary action (insert, jump to an active linked chat,
 * start a new chat recalling an archived session, pick a workspace, or retry archive).
 * Labels beneath the note only filter or navigate.
 */
import React from 'react'
import type { PropsRuntime, SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-api-session-controller/remote'
import { ARCHIVE_FOLLOW, ARCHIVE_READ } from '@miorin/dsh-session-list/archive'
import type { NoteAttachment } from '../domain/attachments'
import { metaLabel, rowAge } from '../domain/items'
import { AttachmentList } from './AttachmentList'
import { NoteText } from './NoteText'
import {
  BindingGlyph, Glyph, IconArchive, IconCopy, IconInsert, IconJump, IconRewind, IconUnarchive, IconUndo,
  Tooltip, withTooltip,
} from './primitives'
import { TargetWorkspacePicker } from './WorkspacePicker'
import type { WorkspaceNote } from './useSessionMemoStore'

const h = React.createElement

export interface ArchiveActionView {
  readonly label: string
  readonly icon: 'copy' | 'archive' | 'unarchive'
  readonly pending?: boolean
}

export type PrimaryAction =
  | { kind: 'retryArchive'; label: string; pending: boolean; onRun: (trigger: HTMLButtonElement) => void }
  | { kind: 'insert'; label: string; pending: boolean; onRun: (trigger: HTMLButtonElement) => void }
  | { kind: 'jump'; label: string; onRun: (trigger: HTMLButtonElement) => void }
  | { kind: 'recallArchived'; label: string; pending: boolean; onRun: (trigger: HTMLButtonElement) => void }
  | { kind: 'pickWorkspace'; label: string; pending: boolean; onPick: (workspaceId: string, trigger: HTMLButtonElement) => void }
  | { kind: 'disabled'; label: string; reason: string }

interface ArchiveTarget {
  id: SessionIdOf
  open: () => void
  useSessionAccess: PropsRuntime<'main'>['useSessionAccess']
}

function ArchiveLink({ target, hint, text }: { target: ArchiveTarget; hint: string; text: string }) {
  const read = target.useSessionAccess(target.id, ARCHIVE_READ)
  const follow = target.useSessionAccess(target.id, ARCHIVE_FOLLOW)
  const content = h(React.Fragment, null, h(BindingGlyph, { size: 14, level: 'session' }),
    h('span', { className: 'dsh-an-contextName' }, text))
  if (!read || !follow) return h('span', { className: 'dsh-an-sessionLabel', title: text }, content)
  const label = `${text} — ${hint}`
  return withTooltip(label, h('button', {
    type: 'button', className: 'dsh-an-sessionJump', 'aria-label': label,
    title: Tooltip ? undefined : label, onClick: target.open,
  }, content, h('span', { className: 'dsh-an-sessionGlyph', 'aria-hidden': true }, h(Glyph, { name: 'IconEyeOutlineRegular', size: 14 }))))
}

interface TodoRowProps {
  item: WorkspaceNote
  archived: boolean
  primaryAction?: PrimaryAction
  workspaceName?: string
  removedWorkspaceId?: string
  isCurrentWorkspace: boolean
  onFilterWorkspace?: React.MouseEventHandler<HTMLButtonElement>
  sessionLink?: { current: boolean; onOpen?: React.MouseEventHandler<HTMLButtonElement>; title?: string; unavailable?: string; archive?: ArchiveTarget }
  bindingControl?: React.ReactNode
  rowRef?: React.Ref<HTMLLIElement>
  highlighted?: boolean
  say: (key: string, vars?: Record<string, string>) => string
  renderFactorySlot?: React.ComponentProps<typeof AttachmentList>['renderFactorySlot']
  localeId: string
  onRecall: (item: WorkspaceNote) => void | Promise<void>
  onUndoCopy?: (item: WorkspaceNote, trigger: HTMLButtonElement) => void
  onToggleArchive: (item: WorkspaceNote, trigger: HTMLButtonElement) => void | Promise<void>
  visibleText?: string
  visibleAttachments?: readonly NoteAttachment[]
  archiveAction?: ArchiveActionView
  dragProps?: React.DOMAttributes<HTMLLIElement>
  onReorderKey?: React.KeyboardEventHandler<HTMLButtonElement>
}

export function TodoRow(props: TodoRowProps) {
  const {
    item, archived, primaryAction, workspaceName, isCurrentWorkspace, onFilterWorkspace,
    sessionLink, bindingControl, rowRef, highlighted,
    say, renderFactorySlot, localeId, onRecall, onUndoCopy, onToggleArchive, dragProps, onReorderKey,
  } = props
  const attachments = props.visibleAttachments ?? item.attachments ?? []
  const text = props.visibleText ?? item.text
  const hasText = Boolean(text)
  const archivePending = Boolean(props.archiveAction?.pending)
  const primaryPending = Boolean(primaryAction && 'pending' in primaryAction && primaryAction.pending)
  const actionBusy = primaryPending || archivePending
  const reorderDesc = onReorderKey ? say('item.reorder') : undefined
  const reorderProps = onReorderKey ? {
    'aria-keyshortcuts': 'ArrowUp ArrowDown',
    onKeyDown: onReorderKey,
  } : undefined

  const renderLeading = () => {
    if (archived || !primaryAction) return null
    if (primaryAction.kind === 'pickWorkspace') {
      return h(TargetWorkspacePicker, {
        say,
        label: primaryAction.label,
        pending: primaryAction.pending,
        disabled: actionBusy && !primaryAction.pending,
        onPick: primaryAction.onPick,
        icon: h(IconInsert),
      })
    }
    const isDisabled = primaryAction.kind === 'disabled' || (actionBusy && !primaryPending)
    const tip = primaryAction.kind === 'disabled'
      ? `${primaryAction.label} — ${primaryAction.reason}`
      : primaryAction.label
    const description = [
      primaryAction.kind === 'disabled' ? primaryAction.reason : undefined,
      reorderDesc,
    ].filter(Boolean).join(' ') || undefined
    const glyph = primaryAction.kind === 'retryArchive'
      ? h(Glyph, { name: 'IconRefreshOutlineRegular', size: 14 })
      : primaryAction.kind === 'jump'
        ? h(IconJump)
        : h(IconInsert)
    return withTooltip(tip, h(
      'button',
      {
        type: 'button',
        className: primaryAction.kind === 'jump' ? 'dsh-an-iconBtn dsh-an-jump' : 'dsh-an-iconBtn dsh-an-insert',
        'aria-label': primaryAction.label,
        'aria-description': description,
        'aria-busy': primaryPending || undefined,
        'aria-disabled': isDisabled || undefined,
        'data-loading': primaryPending ? 'true' : undefined,
        ...reorderProps,
        onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
          if (primaryAction.kind === 'disabled' || actionBusy) return
          primaryAction.onRun(event.currentTarget)
        },
      },
      glyph,
    ))
  }

  const openSessionLabel = sessionLink?.onOpen && !sessionLink.current ? say('session.open') : undefined
  const sessionTitle = sessionLink?.title
  const openSessionHint = openSessionLabel && sessionTitle ? `${openSessionLabel} — ${sessionTitle}` : openSessionLabel
  const sessionText = sessionLink?.unavailable ? [sessionLink.unavailable, sessionTitle].filter(Boolean).join(' · ')
    : sessionLink?.current ? say('session.current') : sessionTitle || openSessionLabel || say('session.linked')
  const sessionGlyph = () => h(BindingGlyph, { size: 14, level: 'session' })

  const workspaceFilterLabel = onFilterWorkspace && workspaceName
    ? say('scope.filterBy', { workspace: workspaceName })
    : undefined
  const workspaceText = h('span', {
    className: 'dsh-an-workspaceName',
    title: workspaceFilterLabel ? undefined : [workspaceName, props.removedWorkspaceId].filter(Boolean).join(' · '),
  }, isCurrentWorkspace && !workspaceFilterLabel ? `• ${workspaceName}` : workspaceName, props.removedWorkspaceId && ` · ${props.removedWorkspaceId.slice(-6)}`)

  const archiveLabel = props.archiveAction?.label
    ?? say(archived ? 'item.unarchive' : hasText ? 'item.copyArchive' : 'item.archive')
  const archiveIcon = props.archiveAction?.icon ?? (archived ? 'unarchive' : 'archive')

  return h(
    'li',
    {
      ref: rowRef,
      className: archived ? 'dsh-an-row dsh-an-rowArchived' : 'dsh-an-row',
      'data-row-id': item.id,
      'data-jump-highlight': highlighted ? '' : undefined,
      'data-consuming': onUndoCopy ? 'true' : undefined,
      tabIndex: rowRef ? -1 : undefined,
      'data-sortable': dragProps ? 'true' : undefined,
      ...dragProps,
    },
    h('div', { className: 'dsh-an-leading' }, renderLeading()),
    h('div', { className: 'dsh-an-rowBody' },
      hasText ? h(NoteText, { text, say }) : null,
      h(AttachmentList, { attachments, say, renderFactorySlot }),
    ),
    (workspaceName || sessionLink) && h('div', { className: workspaceName ? 'dsh-an-rowContext dsh-an-rowWorkspace' : 'dsh-an-rowContext' },
      workspaceName && (workspaceFilterLabel ? withTooltip(workspaceFilterLabel, h('button', {
        type: 'button',
        className: 'dsh-an-workspaceJump',
        'aria-label': workspaceFilterLabel,
        title: Tooltip ? undefined : workspaceFilterLabel,
        onClick: onFilterWorkspace,
      },
      h('span', { className: 'dsh-an-workspaceGlyph', 'aria-hidden': true }, '↗'),
      workspaceText,
      )) : h('span', { className: 'dsh-an-workspaceStatic', 'aria-current': isCurrentWorkspace ? 'location' : undefined }, workspaceText)),
      workspaceName && sessionLink && h('span', { className: 'dsh-an-contextDivider', 'aria-hidden': true }, '/'),
      sessionLink?.archive ? h(ArchiveLink, {
        target: sessionLink.archive, text: sessionText, hint: say('session.viewArchive'),
      }) : sessionLink && (openSessionHint ? withTooltip(openSessionHint, h('button', {
        type: 'button',
        className: 'dsh-an-sessionJump',
        'aria-label': openSessionHint,
        title: Tooltip ? undefined : openSessionHint,
        onClick: sessionLink.onOpen,
      }, sessionGlyph(), h('span', { className: 'dsh-an-contextName' }, sessionText),
      h('span', { className: 'dsh-an-sessionGlyph', 'aria-hidden': true }, '↗')))
        : h('span', { className: 'dsh-an-sessionLabel', title: sessionLink.unavailable ? sessionText : sessionTitle },
            sessionGlyph(), h('span', { className: 'dsh-an-contextName' }, sessionText))),
    ),
    h(
      'div',
      { className: 'dsh-an-trail' },
      h('span', { className: 'dsh-an-meta', title: metaLabel(item, say, localeId) }, rowAge(item, say, localeId)),
      h(
        'div',
        { className: 'dsh-an-actions' },
        bindingControl,
        // Rewind moves the note back to the panel's editor.
        withTooltip(say('item.recall'), h(
          'button',
          {
            type: 'button',
            className: 'dsh-an-iconBtn dsh-an-rewind',
            'aria-label': say('item.recall'),
            'aria-disabled': actionBusy || undefined,
            onClick: () => { if (!actionBusy) void onRecall(item) },
          },
          h(IconRewind),
        )),
        // Conditional undo resets progressive copy state and restores the full note view.
        onUndoCopy && withTooltip(say('item.undoCopy'), h(
          'button',
          {
            type: 'button',
            className: 'dsh-an-iconBtn dsh-an-undoCopy',
            'aria-label': say('item.undoCopy'),
            disabled: actionBusy,
            onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
              if (!actionBusy) onUndoCopy(item, event.currentTarget)
            },
          },
          h(IconUndo),
        )),
        // Open notes copy remaining parts progressively before archiving the intact record;
        // archived notes reopen without touching the clipboard.
        withTooltip(archiveLabel, h(
          'button',
          {
            type: 'button',
            className: 'dsh-an-iconBtn dsh-an-archive',
            'aria-label': archiveLabel,
            'aria-busy': archivePending || undefined,
            'aria-disabled': actionBusy || undefined,
            'data-loading': archivePending ? 'true' : undefined,
            onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
              if (!actionBusy) void onToggleArchive(item, event.currentTarget)
            },
          },
          archiveIcon === 'unarchive' ? h(IconUnarchive) : archiveIcon === 'copy' ? h(IconCopy) : h(IconArchive),
        )),
      ),
    ),
  )
}
