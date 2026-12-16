/**
 * A note with a leading insert action and a trailing cell for its age and row actions.
 *
 * The trailing actions follow the DSH session row: a 更多 menu for the less
 * frequent actions and an archive toggle at the row's end, so the reserved
 * cell stays two buttons wide however many actions the menu holds.
 */
import React from 'react'
import type { BindingLevel } from '../domain/binding'
import { copyText } from '../domain/clipboard'
import { metaLabel, rowAge } from '../domain/items'
import { AttachmentList } from './AttachmentList'
import {
  BindingGlyph, Glyph, IconArchive, IconCopy, IconInsert, IconMore, IconRewind, IconUnarchive,
  Menu, MenuItemButton, Tooltip, withTooltip,
} from './primitives'
import type { WorkspaceNote } from './useSessionMemoStore'

const h = React.createElement

interface TodoRowProps {
  item: WorkspaceNote
  archived: boolean
  insertPending: boolean
  insertBlockedHint?: string
  retryArchive: boolean
  workspaceName?: string
  isCurrentWorkspace: boolean
  onOpenWorkspace?: React.MouseEventHandler<HTMLButtonElement>
  sessionLink?: { current: boolean; onOpen?: React.MouseEventHandler<HTMLButtonElement>; title?: string }
  bindingAction?: {
    actionLevel: BindingLevel
    label: string
    disabled: boolean
    onCycle: () => Promise<boolean | undefined>
  }
  rowRef?: React.Ref<HTMLLIElement>
  highlighted?: boolean
  say: (key: string, vars?: Record<string, string>) => string
  renderFactorySlot?: React.ComponentProps<typeof AttachmentList>['renderFactorySlot']
  localeId: string
  onToast?: (kind: 'copied' | 'copyFailed') => void
  onInsert: (item: WorkspaceNote, trigger: HTMLButtonElement) => void | Promise<void>
  onRecall: (item: WorkspaceNote) => void | Promise<void>
  onToggleArchive: (item: WorkspaceNote, trigger: HTMLButtonElement) => void | Promise<void>
  dragProps?: React.DOMAttributes<HTMLLIElement>
  onReorderKey?: React.KeyboardEventHandler<HTMLButtonElement>
}

export function TodoRow(props: TodoRowProps) {
  const {
    item, archived, insertPending, insertBlockedHint, retryArchive, workspaceName, isCurrentWorkspace, onOpenWorkspace,
    sessionLink, bindingAction, rowRef, highlighted,
    say, renderFactorySlot, localeId, onToast, onInsert, onRecall, onToggleArchive, dragProps, onReorderKey,
  } = props
  const attachments = item.attachments ?? []
  const hasText = Boolean(item.text)
  const insertLabel = say(retryArchive ? 'item.retryArchive' : 'item.insert')
  const linkedElsewhere = Boolean(sessionLink && !sessionLink.current)
  const blockedWithoutSession = Boolean(insertBlockedHint && !linkedElsewhere)
  const insertDisabled = insertPending || linkedElsewhere || blockedWithoutSession
  const insertHint = linkedElsewhere ? say('toast.sessionMismatch') : insertBlockedHint
  const insertDescription = [insertHint, onReorderKey && say('item.reorder')].filter(Boolean).join(' ') || undefined
  const openSessionLabel = sessionLink?.onOpen && !sessionLink.current ? say('session.open') : undefined
  const sessionTitle = sessionLink?.title
  const openSessionHint = openSessionLabel && sessionTitle ? `${openSessionLabel} — ${sessionTitle}` : openSessionLabel
  const sessionText = sessionLink?.current ? say('session.current') : sessionTitle || openSessionLabel || say('session.linked')
  const sessionGlyph = () => h(BindingGlyph, { size: 14, level: 'session' })
  const workspaceLabel = onOpenWorkspace
    ? say(isCurrentWorkspace ? 'item.currentWorkspace' : 'item.openWorkspace', { workspace: workspaceName })
    : undefined
  const workspaceText = h('span', {
    className: 'dsh-an-workspaceName',
    title: workspaceLabel ? undefined : workspaceName,
  }, workspaceName)
  const moreLabel = say('item.more')
  const archiveLabel = say(archived ? 'item.unarchive' : 'item.archive')
  const [menuOpen, setMenuOpen] = React.useState(false)
  const mountedRef = React.useRef(true)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const copy = async () => {
    const ok = await copyText(item.text)
    if (!mountedRef.current) return
    // Settled outcome goes to the frame-wide toast, which outlives the panel.
    if (onToast) onToast(ok ? 'copied' : 'copyFailed')
  }

  /** Close the menu before the action runs; the menu itself hands focus back to its trigger. */
  const choose = (action: () => unknown) => () => {
    setMenuOpen(false)
    void action()
  }

  return h(
    'li',
    {
      ref: rowRef,
      className: archived ? 'dsh-an-row dsh-an-rowArchived' : 'dsh-an-row',
      'data-row-id': item.id,
      'data-jump-highlight': highlighted ? '' : undefined,
      'data-menu-open': menuOpen ? '' : undefined,
      tabIndex: rowRef ? -1 : undefined,
      'data-sortable': dragProps ? 'true' : undefined,
      ...dragProps,
    },
    h('div', { className: 'dsh-an-leading' }, archived ? null : withTooltip(insertLabel + (insertHint ? ` — ${insertHint}` : ''), h(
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
      hasText ? h('div', { className: 'dsh-an-text' }, item.text) : null,
      h(AttachmentList, { attachments, say, renderFactorySlot }),
    ),
    (workspaceName || sessionLink) && h('div', { className: workspaceName ? 'dsh-an-rowContext dsh-an-rowWorkspace' : 'dsh-an-rowContext' },
      workspaceName && (workspaceLabel ? withTooltip(workspaceLabel, h('button', {
        type: 'button',
        className: 'dsh-an-workspaceJump',
        'aria-label': workspaceLabel,
        'aria-current': isCurrentWorkspace ? 'location' : undefined,
        title: Tooltip ? undefined : workspaceLabel,
        onClick: onOpenWorkspace,
      },
      h('span', { className: 'dsh-an-workspaceGlyph', 'aria-hidden': true }, isCurrentWorkspace ? '•' : '↗'),
      workspaceText,
      )) : workspaceText),
      workspaceName && sessionLink && h('span', { className: 'dsh-an-contextDivider', 'aria-hidden': true }, '/'),
      sessionLink && (openSessionHint ? withTooltip(openSessionHint, h('button', {
        type: 'button',
        className: 'dsh-an-sessionJump',
        'aria-label': openSessionHint,
        title: Tooltip ? undefined : openSessionHint,
        onClick: sessionLink.onOpen,
      }, sessionGlyph(), h('span', { className: 'dsh-an-contextName' }, sessionText),
      h('span', { className: 'dsh-an-sessionGlyph', 'aria-hidden': true }, '↗')))
        : h('span', { className: 'dsh-an-sessionLabel', title: sessionTitle },
            sessionGlyph(), h('span', { className: 'dsh-an-contextName' }, sessionText))),
    ),
    h(
      'div',
      { className: 'dsh-an-trail' },
      h('span', { className: 'dsh-an-meta', title: metaLabel(item, say, localeId) }, rowAge(item, say, localeId)),
      h(
        'div',
        { className: 'dsh-an-actions' },
        h(Menu, {
          open: menuOpen,
          onClose: () => setMenuOpen(false),
          align: 'end',
          portal: true,
          anchor: withTooltip(moreLabel, h('button', {
            type: 'button',
            className: 'dsh-an-iconBtn dsh-an-more',
            'aria-label': moreLabel,
            'aria-haspopup': 'menu',
            'aria-expanded': menuOpen,
            onClick: () => setMenuOpen(open => !open),
          }, h(IconMore)), { disabled: menuOpen }),
        },
        hasText ? h(MenuItemButton, { key: 'copy', icon: h(IconCopy), onSelect: choose(copy), children: say('item.copy') }) : null,
        // Rewind moves the note back to the panel's editor.
        h(MenuItemButton, {
          key: 'recall',
          icon: h(IconRewind),
          disabled: insertPending,
          onSelect: choose(() => onRecall(item)),
          children: say('item.recall'),
        }),
        bindingAction ? h(MenuItemButton, {
          key: 'binding',
          icon: h(BindingGlyph, { size: 14, level: bindingAction.actionLevel }),
          disabled: insertPending || bindingAction.disabled,
          separatorBefore: true,
          onSelect: choose(bindingAction.onCycle),
          children: bindingAction.label,
        }) : null,
        ),
        // The archive toggle stays outermost, where the session row keeps its own.
        withTooltip(archiveLabel, h(
          'button',
          {
            type: 'button',
            className: 'dsh-an-iconBtn dsh-an-archive',
            'aria-label': archiveLabel,
            'aria-disabled': insertPending || undefined,
            onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
              if (!insertPending) void onToggleArchive(item, event.currentTarget)
            },
          },
          archived ? h(IconUnarchive) : h(IconArchive),
        )),
      ),
    ),
  )
}
