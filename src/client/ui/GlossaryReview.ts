import React from 'react'
import type { RenderFactorySlot } from '@deepseek-ai/dsh-client-ui-slots'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotFactoryMap {
    'dsh-draft-glossary.review': {
      scope: 'root'
      locale: 'dsh-draft-glossary'
      props: {
        contextId: string
        workspaceId: string | null
        text: string
        read(): string | undefined
        replace(expected: string, next: string): boolean
      }
    }
  }
}

interface ReviewProps {
  renderFactorySlot: RenderFactorySlot
  scopeKey: string
  workspaceId: string | null
  text: string
  isComposing(): boolean
  getDraftText(): string
  replaceDraftText(expected: string, next: string): boolean
}

/** Keyed by the note destination. A dialog from a previous editor can never write to its successor. */
export function GlossaryReview(props: ReviewProps) {
  const id = React.useId()
  const live = React.useRef<ReviewProps | undefined>(props)
  React.useLayoutEffect(() => {
    live.current = props
    return () => { live.current = undefined }
  })
  return props.renderFactorySlot('dsh-draft-glossary.review', {
    contextId: `sideby-note:${id}`,
    workspaceId: props.workspaceId,
    text: props.text,
    read: () => live.current && !live.current.isComposing() ? live.current.getDraftText() : undefined,
    replace: (expected, next) => live.current?.replaceDraftText(expected, next) ?? false,
  }, { fallback: null })
}
