/**
 * Stand-in for the host's `Menu` primitive (used by WorkspacePicker) and row button helpers.
 */
export function menuPrimitives(React) {
  const h = React.createElement
  function Menu({ open, anchor, items, selectedId, onSelect, className, search }) {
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
    }, label))) : null)
  }
  return { Menu }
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
