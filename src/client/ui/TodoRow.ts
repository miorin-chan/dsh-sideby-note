/**
 * Insert into the visible conversation from the popover, or choose a target in the main panel.
 *
 * The link step, 退回, conditional copy-progress undo and the archive toggle stay one click away:
 * open notes take out text and attachments progressively before archiving the intact record.
 */
import React from 'react'
import type { PropsRuntime, SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-api-session-controller/remote'
import { ARCHIVE_FOLLOW, ARCHIVE_READ } from '@miorin/dsh-session-list/archive'
import type { NoteAttachment } from '../domain/attachments'
import type { BindingLevel } from '../domain/binding'
import { metaLabel, rowAge } from '../domain/items'
import { AttachmentList } from './AttachmentList'
import { NoteText } from './NoteText'
import {
  BindingGlyph, Glyph, IconArchive, IconCopy, IconInsert, IconRewind, IconUnarchive, IconUndo,
  Tooltip, withTooltip,
} from './primitives'
import type { WorkspaceNote } from './useSessionMemoStore'

const h = React.createElement

export type WriteLink = 'workspace' | 'session'

export interface ArchiveActionView {
  readonly label: string
  readonly icon: 'copy' | 'archive' | 'unarchive'
  readonly pending?: boolean
}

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
  insertPending: boolean
  pendingLink?: WriteLink
  main: boolean
  retryArchive: boolean
  workspaceName?: string
  removedWorkspaceId?: string
  isCurrentWorkspace: boolean
  onOpenWorkspace?: React.MouseEventHandler<HTMLButtonElement>
  sessionLink?: { current: boolean; onOpen?: React.MouseEventHandler<HTMLButtonElement>; title?: string; unavailable?: string; archive?: ArchiveTarget }
  bindingAction?: {
    actionLevel: BindingLevel
    label: string
    onCycle: (hadFocus: boolean) => Promise<boolean | undefined>
  }
  rowRef?: React.Ref<HTMLLIElement>
  highlighted?: boolean
  say: (key: string, vars?: Record<string, string>) => string
  renderFactorySlot?: React.ComponentProps<typeof AttachmentList>['renderFactorySlot']
  localeId: string
  onInsert: (item: WorkspaceNote, trigger: HTMLButtonElement, target?: WriteLink) => void | Promise<void>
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
    item, archived, insertPending, main, retryArchive, workspaceName, isCurrentWorkspace, onOpenWorkspace,
    sessionLink, bindingAction, rowRef, highlighted,
    say, renderFactorySlot, localeId, onInsert, onRecall, onUndoCopy, onToggleArchive, dragProps, onReorderKey,
  } = props
  const attachments = props.visibleAttachments ?? item.attachments ?? []
  const text = props.visibleText ?? item.text
  const hasText = Boolean(text)
  const archivePending = Boolean(props.archiveAction?.pending)
  const actionBusy = insertPending || archivePending
  const insertLabel = say(retryArchive ? 'item.retryArchive' : 'item.insert')
  const linkedElsewhere = Boolean(!retryArchive && sessionLink && !sessionLink.current)
  const insertDisabled = actionBusy || linkedElsewhere
  const insertHint = linkedElsewhere ? sessionLink?.unavailable ?? say('toast.sessionMismatch') : undefined
  const insertDescription = [insertHint, onReorderKey && say('item.reorder')].filter(Boolean).join(' ') || undefined
  const writeLinks = main && !archived && !retryArchive
  const reorder = onReorderKey && {
    'aria-keyshortcuts': 'ArrowUp ArrowDown',
    'aria-description': say('item.reorder'),
    onKeyDown: onReorderKey,
  }
  const targetProps = (target: WriteLink, open?: React.MouseEventHandler<HTMLButtonElement>) => writeLinks ? {
    ...reorder,
    'aria-disabled': actionBusy || undefined,
    'aria-busy': props.pendingLink === target || undefined,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      if (!actionBusy) void onInsert(item, event.currentTarget, target)
    },
  } : { onClick: open }
  const writeGlyph = (target: WriteLink) => h('span', {
    className: 'dsh-an-sessionGlyph', 'aria-hidden': true,
    'data-loading': props.pendingLink === target ? 'true' : undefined,
  }, h(IconInsert))
  const openSessionLabel = sessionLink?.onOpen && !sessionLink.current ? say(writeLinks ? 'item.writeSession' : 'session.open') : undefined
  const sessionTitle = sessionLink?.title
  const openSessionHint = openSessionLabel && sessionTitle ? `${openSessionLabel} — ${sessionTitle}` : openSessionLabel
  const sessionText = sessionLink?.unavailable ? [sessionLink.unavailable, sessionTitle].filter(Boolean).join(' · ')
    : sessionLink?.current ? say('session.current') : sessionTitle || (!writeLinks && openSessionLabel) || say('session.linked')
  const sessionGlyph = () => h(BindingGlyph, { size: 14, level: 'session' })
  const workspaceLabel = onOpenWorkspace
    ? say(writeLinks ? 'item.writeWorkspace' : isCurrentWorkspace ? 'item.currentWorkspace' : 'item.openWorkspace', { workspace: workspaceName })
    : undefined
  const workspaceText = h('span', {
    className: 'dsh-an-workspaceName',
    title: workspaceLabel ? undefined : [workspaceName, props.removedWorkspaceId].filter(Boolean).join(' · '),
  }, workspaceName, props.removedWorkspaceId && ` · ${props.removedWorkspaceId.slice(-6)}`)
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
    !main && h('div', { className: 'dsh-an-leading' }, archived ? null : withTooltip(insertLabel + (insertHint ? ` — ${insertHint}` : ''), h(
      'button',
      {
        type: 'button',
        className: 'dsh-an-iconBtn dsh-an-insert',
        'aria-label': insertLabel,
        'aria-description': insertDescription,
        'aria-keyshortcuts': onReorderKey ? 'ArrowUp ArrowDown' : undefined,
        'aria-busy': insertPending || undefined,
        'aria-disabled': insertDisabled || undefined,
        'data-loading': insertPending ? 'true' : undefined,
        onKeyDown: onReorderKey,
        onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
          if (!insertDisabled) void onInsert(item, event.currentTarget)
        },
      },
      retryArchive ? h(Glyph, { name: 'IconRefreshOutlineRegular', size: 14 }) : h(IconInsert),
    ))),
    h('div', { className: 'dsh-an-rowBody' },
      hasText ? h(NoteText, { text, say }) : null,
      h(AttachmentList, { attachments, say, renderFactorySlot }),
    ),
    (workspaceName || sessionLink) && h('div', { className: workspaceName ? 'dsh-an-rowContext dsh-an-rowWorkspace' : 'dsh-an-rowContext' },
      workspaceName && (workspaceLabel ? withTooltip(workspaceLabel, h('button', {
        type: 'button',
        className: 'dsh-an-workspaceJump',
        'aria-label': workspaceLabel,
        'aria-current': isCurrentWorkspace ? 'location' : undefined,
        title: Tooltip ? undefined : workspaceLabel,
        ...targetProps('workspace', onOpenWorkspace),
      },
      writeLinks ? writeGlyph('workspace') : h('span', { className: 'dsh-an-workspaceGlyph', 'aria-hidden': true }, isCurrentWorkspace ? '•' : '↗'),
      workspaceText,
      )) : workspaceText),
      workspaceName && sessionLink && h('span', { className: 'dsh-an-contextDivider', 'aria-hidden': true }, '/'),
      sessionLink?.archive ? h(ArchiveLink, {
        target: sessionLink.archive, text: sessionText, hint: say('session.viewArchive'),
      }) : sessionLink && (openSessionHint ? withTooltip(openSessionHint, h('button', {
        type: 'button',
        className: 'dsh-an-sessionJump',
        'aria-label': openSessionHint,
        title: Tooltip ? undefined : openSessionHint,
        ...targetProps('session', sessionLink.onOpen),
      }, sessionGlyph(), h('span', { className: 'dsh-an-contextName' }, sessionText),
      writeLinks ? writeGlyph('session') : h('span', { className: 'dsh-an-sessionGlyph', 'aria-hidden': true }, '↗')))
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
        main && !archived && retryArchive && withTooltip(insertLabel, h('button', {
          type: 'button',
          className: 'dsh-an-iconBtn dsh-an-insert',
          'aria-label': insertLabel,
          disabled: actionBusy,
          onClick: (event: React.MouseEvent<HTMLButtonElement>) => onInsert(item, event.currentTarget),
        }, h(Glyph, { name: 'IconRefreshOutlineRegular', size: 14 }))),
        bindingAction && withTooltip(bindingAction.label, h('button', {
          type: 'button',
          className: 'dsh-an-iconBtn dsh-an-sessionBinding',
          'aria-label': bindingAction.label,
          'data-binding-action': bindingAction.actionLevel,
          disabled: actionBusy,
          onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
            const trigger = event.currentTarget
            const hadFocus = document.activeElement === trigger
            void bindingAction.onCycle(hadFocus)
          },
        }, h(BindingGlyph, { size: 14, level: bindingAction.actionLevel }))),
        // Rewind moves the note back to the panel's editor.
        withTooltip(say('item.recall'), h(
          'button',
          {
            type: 'button',
            className: 'dsh-an-iconBtn dsh-an-rewind',
            'aria-label': say('item.recall'),
            ...(main && (!writeLinks || (!onOpenWorkspace && !sessionLink?.onOpen)) ? reorder : undefined),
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
