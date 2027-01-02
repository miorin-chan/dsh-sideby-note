/** Frame-wide toast seat: one notice at a time, dismissed when it fades. */
import React from 'react'
import type { MessageKey } from '../i18n/zh'
import { icon, Toast } from './primitives'

const h = React.createElement

const TOAST_COPY = {
  copied: { key: 'toast.copied', tone: 'success' },
  copiedText: { key: 'toast.copiedText', tone: 'success' },
  copiedAttachment: { key: 'toast.copiedAttachment', tone: 'success' },
  inserted: { key: 'toast.inserted', tone: 'success' },
  insertedWithAttachments: { key: 'toast.insertedWithAttachments', tone: 'success' },
  insertedWithRecall: { key: 'toast.insertedWithRecall', tone: 'success' },
  insertPartial: { key: 'toast.insertPartial' },
  archived: { key: 'toast.archived', tone: 'success' },
  copiedArchived: { key: 'toast.copiedArchived', tone: 'success' },
  copiedArchiveFailed: { key: 'toast.copiedArchiveFailed' },
  archivedCopyFailed: { key: 'toast.archivedCopyFailed' },
  unarchived: { key: 'toast.unarchived', tone: 'success' },
  attachmentLimit: { key: 'attachment.limit' },
  attachmentBusy: { key: 'attachment.busy' },
  attachmentDraftChanged: { key: 'attachment.draftChanged' },
  attachmentReadFailed: { key: 'attachment.readFailed' },
  attachmentInsertFailed: { key: 'attachment.insertFailed' },
  attachmentUnavailable: { key: 'attachment.unavailable' },
  attachmentUploadFailed: { key: 'attachment.uploadFailed' },
  recalled: { key: 'toast.recalled', tone: 'success' },
  recallBlocked: { key: 'toast.recallBlocked' },
  cleared: { key: 'toast.cleared', tone: 'success' },
  clearPartial: { key: 'toast.clearPartial' },
  copyFailed: { key: 'toast.copyFailed' },
  insertFailed: { key: 'toast.insertFailed' },
  sessionUnavailable: { key: 'toast.sessionUnavailable' },
  workspaceUnavailable: { key: 'toast.workspaceUnavailable' },
  sessionMismatch: { key: 'toast.sessionMismatch' },
  noteChanged: { key: 'toast.noteChanged' },
  unlinkedGlobal: { key: 'toast.unlinkedGlobal', tone: 'success' },
  savedElsewhere: { key: 'toast.savedElsewhere', tone: 'success' },
  overBudget: { key: 'composer.overBudget' },
  saved: { key: 'composer.saved', tone: 'success' },
  archiveFailed: { key: 'toast.archiveFailed' },
  saveFailed: { key: 'toast.saveFailed' },
} satisfies Record<string, { key: MessageKey; tone?: 'success' }>

const WarningIcon = icon('IconWarningOutlineRegular')

/**
 * Settled outcomes (copy, insert, recall, write failure) live in the frame,
 * not inside the panel: the panel unmounts on close, the banner must not.
 */
export function createToastSeat(tr: (key: MessageKey, vars?: Record<string, string>) => string) {
  const source = (() => {
    let notice = null
    let sequence = 0
    const listeners = new Set<() => void>()
    const publish = next => {
      notice = next
      for (const listener of listeners) listener()
    }
    return {
      hooks: {
        notice: {
          getSnapshot: () => notice,
          subscribe: listener => {
            listeners.add(listener)
            return () => { listeners.delete(listener) }
          },
        },
      },
      show(kind, vars?: Record<string, string>) {
        sequence += 1
        publish({ kind, vars, sequence })
      },
      /** Localized text chosen at call time (storage notices carry variables). */
      showText(text, tone = 'success') {
        sequence += 1
        publish({ text, tone, sequence })
      },
      dismiss() {
        publish(null)
      },
    }
  })()

  /** The slot the layout mounts once; it owns the only visible notice. */
  function ToastHost(props) {
    const notice = React.useSyncExternalStore(
      source.hooks.notice.subscribe,
      source.hooks.notice.getSnapshot,
    )
    if (!notice || !Toast) return null
    const copy = notice.text ? { tone: notice.tone } : TOAST_COPY[notice.kind] || TOAST_COPY.saveFailed
    const bound = !notice.text && !notice.vars && props && typeof props.t === 'function' ? props.t(copy.key) : ''
    // The slot's `t` falls back to the key when the namespace is not bound yet.
    const text = notice.text || (bound && bound !== copy.key ? bound : tr(copy.key, notice.vars))
    const tone = copy.tone === 'success' ? 'success' : undefined
    return h(Toast, {
      key: notice.sequence,
      text,
      tone,
      icon: tone ? undefined : WarningIcon ? h(WarningIcon, { size: 16 }) : undefined,
      onDone: source.dismiss,
    })
  }

  return { show: source.show, showText: source.showText, ToastHost }
}
