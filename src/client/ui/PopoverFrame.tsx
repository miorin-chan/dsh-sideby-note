/** Hold the popover's place on the page until the panel has loaded into it. */
import React from 'react'
import type { LazyPart } from '@miorin/dsh-client-micro-ui/lazy-panel'
import { readPanelHeight, readPanelWidth } from '../storage/prefs'
import { focusOnDesktop } from './focusOnDesktop'
import { memoPopoverStyle } from './position'
import { usePanelEscape } from './usePanelEscape'

interface WaitingFrameProps {
  label: string
  anchor: HTMLButtonElement | null
  placement: 'right' | 'center'
  /** Take the focus as the panel would, so that typing does not end up in the conversation's composer. */
  focusOnMount: boolean
  onClose: () => void
  /** What to show while the panel is missing: the wait, or the failure with a way to try again. */
  children?: React.ReactNode
}

function WaitingFrame({ label, anchor, placement, focusOnMount, onClose, children }: WaitingFrameProps) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => { if (focusOnMount && ref.current) focusOnDesktop(ref.current) }, [focusOnMount])
  usePanelEscape(onClose)
  return (
    <div
      ref={ref}
      className="dsh-an-popover dsh-an-popoverWait"
      style={memoPopoverStyle(anchor, placement, readPanelWidth(), readPanelHeight())}
      role="dialog"
      aria-label={label}
      data-placement={placement}
      tabIndex={-1}
    >
      {children}
    </div>
  )
}

/** The panel brings its own frame, so this one goes as soon as `part` is ready. */
export function PopoverFrame({ part, ...frame }: WaitingFrameProps & { part: LazyPart<unknown> }) {
  const { status } = React.useSyncExternalStore(part.subscribe, part.getSnapshot, part.getSnapshot)
  return status === 'ready' ? frame.children : <WaitingFrame {...frame} />
}
