/**
 * Insert into the visible conversation from the popover, or choose a target in the main panel.
 *
 * The link step and 退回 stay one click away; the 更多 menu closes the row and
 * holds copy and the archive toggle, the actions a note needs less often.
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

export type WriteLink = 'workspace' | 'session'

interface TodoRowProps {
  item: WorkspaceNote
  archived: boolean
  insertPending: boolean
  pendingLink?: WriteLink
  main: boolean
  retryArchive: boolean
  workspaceName?: string
  isCurrentWorkspace: boolean
  onOpenWorkspace?: React.MouseEventHandler<HTMLButtonElement>
  sessionLink?: { current: boolean; onOpen?: React.MouseEventHandler<HTMLButtonElement>; title?: string; unavailable?: string }
  bindingAction?: {
    actionLevel: BindingLevel
    label: string
    disabled: boolean
    onCycle: (hadFocus: boolean) => Promise<boolean | undefined>
  }
  rowRef?: React.Ref<HTMLLIElement>
  highlighted?: boolean
  say: (key: string, vars?: Record<string, string>) => string
  renderFactorySlot?: React.ComponentProps<typeof AttachmentList>['renderFactorySlot']
  localeId: string
  onToast?: (kind: 'copied' | 'copyFailed') => void
  onInsert: (item: WorkspaceNote, trigger: HTMLButtonElement, target?: WriteLink) => void | Promise<void>
  onRecall: (item: WorkspaceNote) => void | Promise<void>
  onToggleArchive: (item: WorkspaceNote, trigger: HTMLButtonElement) => void | Promise<void>
  dragProps?: React.DOMAttributes<HTMLLIElement>
  onReorderKey?: React.KeyboardEventHandler<HTMLButtonElement>
}

export function TodoRow(props: TodoRowProps) {
  const {
    item, archived, insertPending, main, retryArchive, workspaceName, isCurrentWorkspace, onOpenWorkspace,
    sessionLink, bindingAction, rowRef, highlighted,
    say, renderFactorySlot, localeId, onToast, onInsert, onRecall, onToggleArchive, dragProps, onReorderKey,
  } = props
  const attachments = item.attachments ?? []
  const hasText = Boolean(item.text)
  const insertLabel = say(retryArchive ? 'item.retryArchive' : 'item.insert')
  const linkedElsewhere = Boolean(!retryArchive && sessionLink && !sessionLink.current)
  const insertDisabled = insertPending || linkedElsewhere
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
    'aria-disabled': insertPending || undefined,
    'aria-busy': props.pendingLink === target || undefined,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      if (!insertPending) void onInsert(item, event.currentTarget, target)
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
    title: workspaceLabel ? undefined : workspaceName,
  }, workspaceName)
  const moreLabel = say('item.more')
  const recallRef = React.useRef<HTMLButtonElement>(null)
  const moreRef = React.useRef<HTMLButtonElement>(null)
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
        ...targetProps('workspace', onOpenWorkspace),
      },
      writeLinks ? writeGlyph('workspace') : h('span', { className: 'dsh-an-workspaceGlyph', 'aria-hidden': true }, isCurrentWorkspace ? '•' : '↗'),
      workspaceText,
      )) : workspaceText),
      workspaceName && sessionLink && h('span', { className: 'dsh-an-contextDivider', 'aria-hidden': true }, '/'),
      sessionLink && (openSessionHint ? withTooltip(openSessionHint, h('button', {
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
          disabled: insertPending,
          onClick: (event: React.MouseEvent<HTMLButtonElement>) => onInsert(item, event.currentTarget),
        }, h(Glyph, { name: 'IconRefreshOutlineRegular', size: 14 }))),
        bindingAction && withTooltip(bindingAction.label, h('button', {
          type: 'button',
          className: 'dsh-an-iconBtn dsh-an-sessionBinding',
          'aria-label': bindingAction.label,
          'data-binding-action': bindingAction.actionLevel,
          disabled: insertPending || bindingAction.disabled,
          onClick: async (event: React.MouseEvent<HTMLButtonElement>) => {
            const trigger = event.currentTarget
            const hadFocus = document.activeElement === trigger
            // A step that disables the button hands its focus to 退回 beside it.
            if (await bindingAction.onCycle(hadFocus) && hadFocus) requestAnimationFrame(() => {
              if (!trigger.isConnected) return
              if (!trigger.disabled || (document.activeElement !== trigger && document.activeElement !== document.body)) return
              recallRef.current?.focus({ preventScroll: true })
            })
          },
        }, h(BindingGlyph, { size: 14, level: bindingAction.actionLevel }))),
        // Rewind moves the note back to the panel's editor.
        withTooltip(say('item.recall'), h(
          'button',
          {
            type: 'button',
            ref: recallRef,
            className: 'dsh-an-iconBtn dsh-an-rewind',
            'aria-label': say('item.recall'),
            ...(main && (!writeLinks || (!onOpenWorkspace && !sessionLink?.onOpen)) ? reorder : undefined),
            'aria-disabled': insertPending || undefined,
            onClick: () => onRecall(item),
          },
          h(IconRewind),
        )),
        // The 更多 menu closes the row, holding copy and the archive toggle.
        h(Menu, {
          open: menuOpen,
          onClose: () => setMenuOpen(false),
          align: 'end',
          portal: true,
          anchor: withTooltip(moreLabel, h('button', {
            type: 'button',
            ref: moreRef,
            className: 'dsh-an-iconBtn dsh-an-more',
            'aria-label': moreLabel,
            'aria-haspopup': 'menu',
            'aria-expanded': menuOpen,
            onClick: () => setMenuOpen(open => !open),
          }, h(IconMore)), { disabled: menuOpen }),
        },
        hasText ? h(MenuItemButton, { key: 'copy', icon: h(IconCopy), onSelect: choose(copy), children: say('item.copy') }) : null,
        h(MenuItemButton, {
          key: 'archive',
          icon: archived ? h(IconUnarchive) : h(IconArchive),
          disabled: insertPending,
          onSelect: choose(() => moreRef.current && onToggleArchive(item, moreRef.current)),
          children: say(archived ? 'item.unarchive' : 'item.archive'),
        }),
        ),
      ),
    ),
  )
}
