/** Panel title, counts, the list-scope switch and close action. */
import React from 'react'
import { IconClose, withTooltip } from './primitives'
import { ScopeSwitch, type ScopeSwitchProps } from './ScopeSwitch'

const h = React.createElement

export function PanelHead({
  onClose,
  surface = 'popover',
  ...scope
}: ScopeSwitchProps & { onClose?: () => void; surface?: 'popover' | 'main' }) {
  const { say } = scope
  if (surface === 'main') {
    return h(
      'div',
      { className: 'dsh-an-popHead' },
      h(
        'div',
        { className: 'dsh-an-popTitleLine' },
        h('h1', { className: 'dsh-an-mainTitle' }, say('popover.title')),
        h(ScopeSwitch, scope),
      ),
    )
  }
  return h(
    'div',
    { className: 'dsh-an-popHead' },
    h(
      'div',
      { className: 'dsh-an-popTitleLine' },
      h('div', { className: 'dsh-an-popTitle' }, say('popover.title')),
      h(ScopeSwitch, scope),
    ),
    onClose
      ? h(
          'div',
          { className: 'dsh-an-popActions' },
          withTooltip(say('popover.close'), h(
            'button',
            { type: 'button', className: 'dsh-an-popClose', 'aria-label': say('popover.close'), onClick: () => onClose() },
            h(IconClose, null),
          )),
        )
      : null,
  )
}
