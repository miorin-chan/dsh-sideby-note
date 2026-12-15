/** A note with a leading insert action and a trailing cell for its age and secondary actions. */
import React from 'react'
import type { BindingLevel } from '../domain/binding'
import { copyText } from '../domain/clipboard'
import { metaLabel, rowAge } from '../domain/items'
import { AttachmentList } from './AttachmentList'
import { BindingGlyph, Glyph, IconCopy, IconInsert, IconRewind, Tooltip, withTooltip } from './primitives'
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
    onCycle: (hadFocus: boolean) => Promise<boolean | undefined>
  }
  rowRef?: React.Ref<HTMLLIElement>
  highlighted?: boolean
  say: (key: string, vars?: Record<string, string>) => string
  renderFactorySlot?: React.ComponentProps<typeof AttachmentList>['renderFactorySlot']
  localeId: string
  onToast?: (kind: 'copied' | 'copyFailed') => void
  onInsert: (item: WorkspaceNote, trigger: HTMLButtonElement) => void | Promise<void>
  onRecall: (item: WorkspaceNote) => void | Promise<void>
  dragProps?: React.DOMAttributes<HTMLLIElement>
  onReorderKey?: React.KeyboardEventHandler<HTMLButtonElement>
}

export function TodoRow(props: TodoRowProps) {
  const {
    item, archived, insertPending, insertBlockedHint, retryArchive, workspaceName, isCurrentWorkspace, onOpenWorkspace,
    sessionLink, bindingAction, rowRef, highlighted,
    say, renderFactorySlot, localeId, onToast, onInsert, onRecall, dragProps, onReorderKey,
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
  const recallRef = React.useRef<HTMLButtonElement>(null)
  const [copying, setCopying] = React.useState(false)
  const mountedRef = React.useRef(true)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const copy = async () => {
    if (copying) return
    setCopying(true)
    let ok = false
    try {
      ok = await copyText(item.text)
    } finally {
      if (mountedRef.current) setCopying(false)
    }
    if (!mountedRef.current) return
    // Settled outcome goes to the frame-wide toast, which outlives the panel.
    if (onToast) onToast(ok ? 'copied' : 'copyFailed')
  }

  return h(
    'li',
    {
      ref: rowRef,
      className: archived ? 'dsh-an-row dsh-an-rowArchived' : 'dsh-an-row',
      'data-row-id': item.id,
      'data-jump-highlight': highlighted ? '' : undefined,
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
        hasText ? withTooltip(say('item.copy'), h(
          'button',
          {
            type: 'button',
            className: 'dsh-an-iconBtn',
            'aria-label': say('item.copy'),
            'aria-busy': copying,
            'data-loading': copying ? 'true' : undefined,
            onClick: copy,
          },
          h(IconCopy, null),
        )) : null,
        bindingAction && withTooltip(bindingAction.label, h('button', {
          type: 'button',
          className: 'dsh-an-iconBtn dsh-an-sessionBinding',
          'aria-label': bindingAction.label,
          'data-binding-action': bindingAction.actionLevel,
          disabled: insertPending || bindingAction.disabled,
          onClick: async (event: React.MouseEvent<HTMLButtonElement>) => {
            const trigger = event.currentTarget
            const hadFocus = document.activeElement === trigger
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
            className: 'dsh-an-iconBtn',
            'aria-label': say('item.recall'),
            'aria-disabled': insertPending || undefined,
            onClick: () => onRecall(item),
          },
          h(IconRewind, null),
        )),
      ),
    ),
  )
}
