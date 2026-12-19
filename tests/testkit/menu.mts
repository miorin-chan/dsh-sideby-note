/**
 * Stand-ins for the host's `Menu` / `MenuItemButton` primitives.
 *
 * The rows render in place while the menu is open, and selecting one hands focus
 * back to the trigger, as the real menu does after a row's own handler ran.
 */
export function menuPrimitives(React) {
  const h = React.createElement
  function Menu({ open, anchor, children, items, selectedId, onSelect, className, search }) {
    const root = React.useRef(null)
    return h('span', { ref: root, className, 'data-test-menu': '' }, anchor, open ? h('div', {
      role: 'menu',
      onClick: event => {
        event.stopPropagation()
        root.current?.querySelector('button')?.focus()
      },
    }, search && h('input', { 'aria-label': search.label, value: search.value, onChange: event => search.onChange(event.target.value) }),
    items?.map(({ id, label }) => h('button', {
      key: id, type: 'button', role: 'menuitem', 'aria-current': id === selectedId, onClick: () => onSelect(id),
    }, label)), children) : null)
  }
  function MenuItemButton({ children, icon, disabled, separatorBefore, onSelect }) {
    return h(React.Fragment, null,
      separatorBefore ? h('div', { role: 'separator' }) : null,
      h('button', { type: 'button', role: 'menuitem', disabled: disabled || undefined, onClick: onSelect },
        icon, h('span', { 'data-test-menu-label': '' }, children)))
  }
  return { Menu, MenuItemButton }
}

/** Open the row's 更多 menu; wrap the call in `act`. */
export function openRowMenu(row) {
  const trigger = row.querySelector('.dsh-an-more')
  if (!trigger) throw new Error('row has no 更多 menu')
  trigger.click()
}

/** The open menu row labelled `label`, or undefined when the menu has none. */
export function rowMenuItem(row, label) {
  return [...row.querySelectorAll('[role="menuitem"]')]
    .find(node => node.querySelector('[data-test-menu-label]')?.textContent === label)
}

/** Open the row's 更多 menu and choose `label`, each step under `act`. */
export async function chooseRowAction(act, row, label) {
  await act(async () => { openRowMenu(row) })
  const item = rowMenuItem(row, label)
  if (!item) throw new Error(`row menu has no ${label}`)
  await act(async () => { item.click() })
}

/** The row's inline action button labelled `label`, or undefined when the row shows none. */
export function rowButton(row, label) {
  return [...row.querySelectorAll('.dsh-an-actions button')].find(node => node.getAttribute('aria-label') === label)
}

/** Press the row's inline action labelled `label` under `act`. */
export async function pressRowButton(act, row, label) {
  const button = rowButton(row, label)
  if (!button) throw new Error(`row has no ${label} button`)
  await act(async () => { button.click() })
}
