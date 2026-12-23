/**
 * Progressive copy-and-archive planning for open notes.
 *
 * A mixed note is taken out one clipboard-compatible piece at a time (text
 * first, then either all attachments at once on a local host or one copyable
 * image at a time in the browser), hiding taken pieces in the view without
 * mutating the stored note until the final piece archives the intact record.
 */
import { previewKind, type NoteAttachment } from './attachments.ts'

export interface CopyProgress {
  /** Whether the note's text has already been copied in this takeout sequence. */
  readonly text: boolean
  /** Sorted indices into `note.attachments` that have already been copied. */
  readonly attachments: readonly number[]
}

export const EMPTY_COPY_PROGRESS: CopyProgress = { text: false, attachments: [] }

export interface ClipboardCapabilities {
  /** Local host can place 1..N saved files onto the OS clipboard at once. */
  readonly hostFiles: boolean
  /** Browser can write a single `image/png` via `navigator.clipboard.write`. */
  readonly browserImage: boolean
}

export interface RemainingAttachment {
  readonly attachment: NoteAttachment
  readonly index: number
}

export interface RemainingNoteView {
  readonly text: string
  readonly attachments: readonly RemainingAttachment[]
  readonly hasProgress: boolean
}

export type CopyArchiveStep =
  | { readonly kind: 'copy-text-and-archive'; readonly text: string }
  | { readonly kind: 'peel-text'; readonly text: string }
  | { readonly kind: 'copy-files-and-archive'; readonly attachments: readonly NoteAttachment[] }
  | { readonly kind: 'copy-image-and-archive'; readonly entry: RemainingAttachment }
  | { readonly kind: 'peel-image'; readonly entry: RemainingAttachment }
  | { readonly kind: 'archive-only' }

export type PeelStep = Extract<CopyArchiveStep, { readonly kind: 'peel-text' | 'peel-image' }>

export function remainingNoteView(
  note: { readonly text: string; readonly attachments?: readonly NoteAttachment[] },
  progress?: CopyProgress,
): RemainingNoteView {
  const allAttachments = note.attachments ?? []
  const textTaken = Boolean(progress?.text && note.text)
  const takenIndices = new Set<number>()
  for (const index of progress?.attachments ?? []) {
    if (Number.isInteger(index) && index >= 0 && index < allAttachments.length) {
      takenIndices.add(index)
    }
  }
  const attachments: RemainingAttachment[] = []
  for (let index = 0; index < allAttachments.length; index += 1) {
    if (!takenIndices.has(index)) attachments.push({ attachment: allAttachments[index], index })
  }
  return {
    text: textTaken ? '' : note.text,
    attachments,
    hasProgress: textTaken || takenIndices.size > 0,
  }
}

/** Decide the next copy/archive action for an open note given its progress and clipboard capabilities. */
export function planCopyArchiveStep(
  note: { readonly text: string; readonly attachments?: readonly NoteAttachment[] },
  progress: CopyProgress | undefined,
  capabilities: ClipboardCapabilities,
): CopyArchiveStep {
  const view = remainingNoteView(note, progress)
  if (view.text) {
    return view.attachments.length === 0
      ? { kind: 'copy-text-and-archive', text: view.text }
      : { kind: 'peel-text', text: view.text }
  }
  if (view.attachments.length > 0) {
    if (capabilities.hostFiles) {
      return { kind: 'copy-files-and-archive', attachments: view.attachments.map(entry => entry.attachment) }
    }
    if (capabilities.browserImage) {
      const nextImage = view.attachments.find(entry => previewKind(entry.attachment.type) === 'img')
      if (nextImage) {
        return view.attachments.length === 1
          ? { kind: 'copy-image-and-archive', entry: nextImage }
          : { kind: 'peel-image', entry: nextImage }
      }
    }
  }
  return { kind: 'archive-only' }
}

/** Return the next progress record after a non-final peel step succeeds. */
export function advanceCopyProgress(progress: CopyProgress | undefined, step: PeelStep): CopyProgress {
  const current = progress ?? EMPTY_COPY_PROGRESS
  if (step.kind === 'peel-text') {
    return { text: true, attachments: current.attachments }
  }
  const next = new Set(current.attachments)
  next.add(step.entry.index)
  return { text: current.text, attachments: [...next].sort((a, b) => a - b) }
}
