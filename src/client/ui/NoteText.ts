/** A note's text. Long notes start folded, with a line below that opens and closes them. */
import React from 'react'
import { scrollRowStartIntoView } from './position'
import { Tooltip, withTooltip } from './primitives'

const h = React.createElement

/** Lines a folded note keeps. */
const FOLDED_LINES = 6

export function NoteText({ text, say }: { text: string; say: (key: string) => string }) {
  const id = React.useId()
  const textRef = React.useRef<HTMLDivElement>(null)
  const [foldable, setFoldable] = React.useState(false)
  // Kept only while the row is mounted, so a reopened panel starts folded.
  const [expanded, setExpanded] = React.useState(false)
  const folded = foldable && !expanded
  const label = say(expanded ? 'item.collapse' : 'item.expand')

  React.useLayoutEffect(() => {
    const node = textRef.current
    if (!node) return undefined
    // scrollHeight covers the hidden lines too, so folding never changes the answer.
    // The button takes most of a line itself: folding away a single line would save nothing.
    const measure = () => {
      const lines = Math.round(node.scrollHeight / parseFloat(window.getComputedStyle(node).lineHeight))
      setFoldable(lines > FOLDED_LINES + 1)
    }
    measure()
    if (typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [text])

  const wasFolded = React.useRef(folded)
  React.useLayoutEffect(() => {
    // The button sits below the text, so the start of a long note may be scrolled away.
    if (folded && !wasFolded.current) scrollRowStartIntoView(textRef.current?.closest<HTMLLIElement>('.dsh-an-row'))
    wasFolded.current = folded
  }, [folded])

  return h(React.Fragment, null,
    h('div', {
      ref: textRef, id, className: 'dsh-an-text',
      'data-folded': folded ? '' : undefined,
      style: folded ? { WebkitLineClamp: FOLDED_LINES } : undefined,
    }, text),
    foldable && withTooltip(label, h('button', {
      type: 'button', className: 'dsh-an-foldToggle',
      'aria-label': label, 'aria-expanded': expanded, 'aria-controls': id,
      title: Tooltip ? undefined : label, onClick: () => setExpanded(!expanded),
    }, h('svg', {
      className: 'dsh-an-foldLine', width: 48, height: 10, viewBox: '0 0 48 10', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
    }, h('path', { d: 'M4 3.5L24 6.5L44 3.5' })))),
  )
}
