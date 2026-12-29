/** The add form: one growing textarea and its submit button. */
import React from 'react'
import type { FileDragService } from '@deepseek-ai/dsh-client-ui-file-drag/client'
import type { BindingLevel } from '../domain/binding'
import { AttachmentList } from './AttachmentList'
import { AttachmentMenuContext } from './attachmentMenu'
import { BindingGlyph, Glyph, Tooltip, icon, withTooltip } from './primitives'
import { VoiceControls } from './voice'
import type { VoiceView } from '@miorin/dsh-voice-dictation/react'
import { GlossaryReview } from './GlossaryReview'

const h = React.createElement

interface ComposerFormProps {
  say: (key: string, vars?: Record<string, string>) => string
  draft: string
  placeholder: string
  destination?: string
  destinationPending: boolean
  draftPicker?: React.ReactNode
  noteBinding?: {
    level: BindingLevel
    label: string
    actionLabel?: string
    tooltip: string
    disabled: boolean
    onCycle: React.MouseEventHandler<HTMLButtonElement>
  }
  attachments: React.ComponentProps<typeof AttachmentList>['attachments']
  attachmentItems: React.ComponentProps<typeof AttachmentList>['attachmentItems']
  renderFactorySlot?: React.ComponentProps<typeof AttachmentList>['renderFactorySlot']
  readFileDrag: FileDragService['read']
  draftLocked: boolean
  isSubmitting: boolean
  isRecalling: boolean
  hasUnresolvedAttachments: boolean
  canUpload: boolean
  storageInUse: boolean
  inputRef: React.Ref<HTMLTextAreaElement>
  onDraftChange: React.ChangeEventHandler<HTMLTextAreaElement>
  onCompositionStart: React.CompositionEventHandler<HTMLTextAreaElement>
  onCompositionEnd: React.CompositionEventHandler<HTMLTextAreaElement>
  onKeyDown: React.KeyboardEventHandler<HTMLElement>
  onSubmit: (event: Pick<React.SyntheticEvent, 'preventDefault'>) => void
  onFiles: (files: File[]) => void
  onRemove: (index: number) => void
  onRemoveUpload: (id: string) => void
  onRetryUpload: (id: string) => void
  onReadFailed: () => void
  onUnavailable: () => void
  onBusy: () => void
  voice?: VoiceView
  voiceBusy?: boolean
  review?: Omit<React.ComponentProps<typeof GlossaryReview>, 'text'>
}

// @deepseek-ai/dsh-util-file-drag 0.2.2-rc.5, src/index.ts, FILE_DRAG_TOKEN_TYPE (MIT).
const FILE_DRAG_TOKEN_TYPE = 'application/x-dsh-file'
const SUB_OVERLAY_SELECTOR = '[role="menu"], [role="listbox"], [role="dialog"], [popover], [data-voice-activity], audio, video'
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

export function ComposerForm(props: ComposerFormProps) {
  const {
    say, draft, placeholder, destination, destinationPending, noteBinding, attachments, attachmentItems, renderFactorySlot,
    readFileDrag, draftLocked, isSubmitting, isRecalling, hasUnresolvedAttachments, canUpload, storageInUse,
    inputRef, onDraftChange, onCompositionStart, onCompositionEnd, onKeyDown, onSubmit,
    onFiles, onRemove, onRemoveUpload, onRetryUpload, onReadFailed, onUnavailable, onBusy, voice,
  } = props
  const attachmentMenus = React.useContext(AttachmentMenuContext)
  const pickerRef = React.useRef<HTMLInputElement>(null)
  const attachRef = React.useRef<HTMLButtonElement>(null)
  const dragDepth = React.useRef(0)
  const [dropping, setDropping] = React.useState(false)
  const busy = isSubmitting || isRecalling
  const hasContent = draft.length > 0 || attachments.length > 0 || attachmentItems.length > 0
  const { voiceBusy, review } = props
  const acceptsDrop = (transfer: DataTransfer) => transfer.types.includes('Files') || transfer.types.includes(FILE_DRAG_TOKEN_TYPE)
  const focusPickerFromCard = () => {
    if (document.activeElement?.closest('.dsh-an-attachment')) attachRef.current?.focus({ preventScroll: true })
  }
  const addLabel = say('add.action')
  const destinationId = React.useId()
  const attachLabel = say('attachment.add')
  const takeFiles = (files: File[]) => {
    if (!files.length) return
    if (!canUpload) onUnavailable()
    else if (busy || destinationPending) onBusy()
    else onFiles(files)
  }
  return h(
    'form',
    {
      className: 'dsh-an-add',
      'data-file-drag': dropping ? 'true' : undefined,
      onKeyDownCapture: (event: React.KeyboardEvent<HTMLFormElement>) => {
        const form = event.currentTarget
        const target = event.target as Element | null
        if (!target || typeof target.closest !== 'function') return
        if (!form.contains(target) && !target.closest('[data-voice-review]')) return
        if (attachmentMenus.getMenus()?.active.getSnapshot()) return
        const overlay = target.closest(SUB_OVERLAY_SELECTOR)
        if (overlay && form.contains(overlay)) return
        if (target.closest('[aria-haspopup][aria-expanded="true"]')) return
        onKeyDown(event)
      },
      onSubmit: event => {
        if (voiceBusy) { event.preventDefault(); return }
        onSubmit(event)
      },
      onDragEnter: (event: React.DragEvent) => {
        if (!acceptsDrop(event.dataTransfer)) return
        event.preventDefault()
        event.stopPropagation()
        dragDepth.current++
        setDropping(canUpload && !busy && !destinationPending)
      },
      onDragOver: (event: React.DragEvent) => {
        if (!acceptsDrop(event.dataTransfer)) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = canUpload && !busy && !destinationPending ? 'copy' : 'none'
      },
      onDragLeave: (event: React.DragEvent) => {
        if (!acceptsDrop(event.dataTransfer)) return
        event.stopPropagation()
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (!dragDepth.current) setDropping(false)
      },
      onDrop: (event: React.DragEvent) => {
        dragDepth.current = 0
        setDropping(false)
        const transfer = event.dataTransfer
        if (!acceptsDrop(transfer)) return
        event.preventDefault()
        const nativeToken = transfer.types.includes(FILE_DRAG_TOKEN_TYPE)
        // OS file drops would also reach the main input. Web tokens are scoped
        // by the host to its own composer and bubble to its drag cleanup.
        if (!nativeToken) event.stopPropagation()
        const dropped = nativeToken ? readFileDrag(transfer) : undefined
        const files = dropped ? [dropped] : Array.from(transfer.files)
        if (!files.length) onReadFailed()
        else takeFiles(files)
      },
    },
    destination && h('div', {
      id: destinationId,
      hidden: true,
    }, destination),
    h(AttachmentList, {
      attachments, attachmentItems, say, renderFactorySlot, disabled: busy,
      onRemove: index => { focusPickerFromCard(); onRemove(index) },
      onRemoveUpload: id => { focusPickerFromCard(); onRemoveUpload(id) },
      onRetryUpload: id => {
        if (!canUpload) onUnavailable()
        else { focusPickerFromCard(); onRetryUpload(id) }
      },
    }),
    h('textarea', {
      ref: inputRef,
      className: 'dsh-an-input',
      value: draft,
      rows: 1,
      readOnly: draftLocked,
      placeholder: hasContent ? '' : placeholder,
      'aria-describedby': destination ? destinationId : undefined,
      'aria-label': say('add.placeholder'),
      onChange: onDraftChange,
      onCompositionStart,
      onCompositionEnd,
      onPaste: (event: React.ClipboardEvent) => {
        const transfer = event.clipboardData
        const files = Array.from(transfer.files)
        if (!files.length) return
        event.stopPropagation()
        if (!transfer.getData('text/plain')) event.preventDefault()
        takeFiles(files)
      },
    }),
    h('input', {
      ref: pickerRef,
      type: 'file',
      hidden: true,
      multiple: true,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(event.currentTarget.files ?? [])
        event.currentTarget.value = ''
        if (files.length) takeFiles(files)
      },
    }),
    h('div', { className: 'dsh-an-composerTools' },
    !voice?.expanded && props.draftPicker,
    !voice?.expanded && noteBinding && withTooltip(noteBinding.tooltip, h('button', {
      type: 'button',
      className: 'dsh-an-attachBtn dsh-an-sessionBinding',
      'aria-label': noteBinding.label,
      'aria-description': noteBinding.actionLabel,
      'data-binding': noteBinding.level,
      title: Tooltip ? undefined : noteBinding.tooltip,
      disabled: noteBinding.disabled || busy || draftLocked || destinationPending || storageInUse,
      onMouseDown: keepFocus,
      onClick: noteBinding.onCycle,
    }, h(BindingGlyph, { size: 16, level: noteBinding.level }))),
    !voice?.expanded && withTooltip(attachLabel, h('button', {
      type: 'button',
      ref: attachRef,
      className: 'dsh-an-attachBtn',
      'aria-label': attachLabel,
      disabled: busy || destinationPending,
      onMouseDown: keepFocus,
      onClick: () => canUpload ? pickerRef.current?.click() : onUnavailable(),
    }, icon('IconPaperclipOutlineRegular')
      ? h(Glyph, { name: 'IconPaperclipOutlineRegular', size: 16 })
      : h('span', { 'aria-hidden': true }, '+'))),
    review && h('div', { style: { display: voice?.expanded ? 'none' : 'contents' } },
      h(GlossaryReview, { key: review.scopeKey, ...review, text: draft })),
    voice && h(VoiceControls, { voice }),
    withTooltip(addLabel, h(
      'button',
      {
        type: 'submit',
        className: 'dsh-an-addBtn',
        'aria-label': addLabel,
        disabled: destinationPending || storageInUse || busy || voiceBusy || hasUnresolvedAttachments || (!draft.trim() && !attachments.length),
        onMouseDown: keepFocus,
      },
      h('svg', {
        width: 16,
        height: 16,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      }, h('path', { d: 'M13 4v3a2 2 0 0 1-2 2H3m0 0 3-3m-3 3 3 3' })),
    )),
    ),
  )
}
