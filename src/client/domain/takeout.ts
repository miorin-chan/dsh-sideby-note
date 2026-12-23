/** Progressive copy-and-archive planning for open notes without mutating stored data. */
import { previewKind, type NoteAttachment } from './attachments.ts'

export interface CopyProgress {
  readonly text: boolean
  readonly attachments: readonly number[]
}

export interface ClipboardCapabilities {
  readonly hostFiles: boolean
  readonly browserImage: boolean
}

export type CopyArchiveStep =
  | { readonly kind: 'text'; readonly text: string; readonly archive: boolean }
  | { readonly kind: 'files'; readonly attachments: readonly NoteAttachment[]; readonly archive: true }
  | { readonly kind: 'image'; readonly attachment: NoteAttachment; readonly index: number; readonly archive: boolean }
  | { readonly kind: 'none'; readonly archive: true }

export function remainingNoteView(
  note: { readonly text: string; readonly attachments?: readonly NoteAttachment[] },
  progress?: CopyProgress,
) {
  const all = note.attachments ?? []
  const textTaken = Boolean(progress?.text && note.text)
  const taken = new Set((progress?.attachments ?? []).filter(i => Number.isInteger(i) && i >= 0 && i < all.length))
  const attachments = all.map((attachment, index) => ({ attachment, index })).filter(entry => !taken.has(entry.index))
  return {
    text: textTaken ? '' : note.text,
    attachments,
    hasProgress: textTaken || taken.size > 0,
  }
}

export function planCopyArchiveStep(
  note: { readonly text: string; readonly attachments?: readonly NoteAttachment[] },
  progress: CopyProgress | undefined,
  capabilities: ClipboardCapabilities,
): CopyArchiveStep {
  const view = remainingNoteView(note, progress)
  if (view.text) return { kind: 'text', text: view.text, archive: view.attachments.length === 0 }
  if (view.attachments.length > 0) {
    if (capabilities.hostFiles) {
      return { kind: 'files', attachments: view.attachments.map(entry => entry.attachment), archive: true }
    }
    if (capabilities.browserImage) {
      const next = view.attachments.find(entry => previewKind(entry.attachment.type) === 'img')
      if (next) return { kind: 'image', attachment: next.attachment, index: next.index, archive: view.attachments.length === 1 }
    }
  }
  return { kind: 'none', archive: true }
}

export function advanceCopyProgress(
  progress: CopyProgress | undefined,
  step: Extract<CopyArchiveStep, { readonly archive: boolean }>,
): CopyProgress {
  const current = progress ?? { text: false, attachments: [] }
  if (step.kind === 'text') return { text: true, attachments: current.attachments }
  if (step.kind === 'image') {
    return { text: current.text, attachments: [...new Set([...current.attachments, step.index])].sort((a, b) => a - b) }
  }
  return current
}
