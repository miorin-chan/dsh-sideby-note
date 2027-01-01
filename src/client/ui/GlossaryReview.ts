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
        editor(): HTMLElement | null
        onReviewChange?(open: boolean): void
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
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  onReviewChange(open: boolean): void
  isComposing(): boolean
  getDraftText(): string
  replaceDraftText(expected: string, next: string): boolean
}

/** The textarea can outlive its review context. Retire every callback when the context changes. */
export function GlossaryReview(props: ReviewProps) {
  const id = React.useId()
  const live = React.useRef<ReviewProps | undefined>(props)
  React.useLayoutEffect(() => { live.current = props })
  React.useLayoutEffect(() => () => {
    live.current?.onReviewChange(false)
    live.current = undefined
  }, [])
  const editor = React.useCallback(() => live.current?.inputRef.current ?? null, [])
  const onReviewChange = React.useCallback((open: boolean) => live.current?.onReviewChange(open), [])
  return props.renderFactorySlot('dsh-draft-glossary.review', {
    contextId: `sideby-note:${id}`,
    workspaceId: props.workspaceId,
    text: props.text,
    editor,
    onReviewChange,
    read: () => live.current && !live.current.isComposing() ? live.current.getDraftText() : undefined,
    replace: (expected, next) => live.current?.replaceDraftText(expected, next) ?? false,
  }, { fallback: null })
}
