/** Open/archived sections, their sticky heads, optional workspace group headers, rows and clear confirm. */
import React from 'react'
import { ClearConfirm } from './ClearConfirm'
import { EmptyState } from './EmptyState'
import { normalizeArchiveOrder, normalizeOpenOrder, type SectionOrders } from '../domain/order'
import { UNASSIGNED_WORKSPACE, workspaceById, workspaceChoices } from '../scope'
import { BindingGlyph, Glyph, IconChevron, withTooltip } from './primitives'

const h = React.createElement

interface SectionSortProps {
  section: keyof SectionOrders
  title: string
  say: (key: string, vars?: Record<string, string>) => string
  orders: SectionOrders
  chooseOrder: (patch: Partial<SectionOrders>) => void
}

// The native picker stays above the clipped scroll area and handles keyboard and touch input.
function SectionSort({ section, title, say, orders, chooseOrder }: SectionSortProps) {
  const label = say('sort.label', { section: title })
  const value = orders[section]
  const hint = value === 'workspace' ? say('sort.workspaceHint') : value === 'manual' ? say('item.reorder') : undefined
  const options = section === 'open' ? ['time', 'workspace', 'manual'] : ['time', 'workspace']
  return h('select', {
    className: 'dsh-an-sectionSort',
    'aria-label': label,
    'aria-description': hint,
    title: hint ?? label,
    value,
    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
      const value = event.currentTarget.value
      chooseOrder(section === 'open'
        ? { open: normalizeOpenOrder(value) }
        : { done: normalizeArchiveOrder(value) })
    },
  }, options.map(value => h('option', { key: value, value }, say(`sort.${value}`))))
}

function renderGroupedRows(items, grouped, renderRow, nameOfWorkspace, sessionWorkspaceId, onFilterWorkspace, say) {
  if (!grouped) return items.map(item => renderRow(item, false))
  const nodes: React.ReactNode[] = []
  let index = 0
  while (index < items.length) {
    const owner = items[index].workspaceId
    let end = index + 1
    while (end < items.length && items[end].workspaceId === owner) end += 1
    const count = end - index
    const name = nameOfWorkspace(owner)
    const isCurrent = sessionWorkspaceId === owner
    const isUnassigned = owner === UNASSIGNED_WORKSPACE
    const canFilter = workspaceChoices().length > 0 && (isUnassigned || Boolean(workspaceById(owner)))
    const icon = isUnassigned
      ? h(BindingGlyph, { size: 12, level: 'none' })
      : h(Glyph, { name: 'IconFolderOpenOutlineRegular', size: 12 })
    const content = h(React.Fragment, null,
      h('span', { className: 'dsh-an-groupIcon', 'aria-hidden': true }, icon),
      h('bdi', { className: 'dsh-an-groupName' }, isCurrent ? `• ${name}` : name),
      h('span', { className: 'dsh-an-groupCount' }, String(count)),
    )
    const filterLabel = canFilter && !isCurrent ? say('scope.filterBy', { workspace: name }) : undefined
    nodes.push(h('li', {
      key: `group:${owner}`,
      className: 'dsh-an-groupHead',
      'data-group-workspace': owner,
    }, filterLabel
      ? withTooltip(filterLabel, h('button', {
          type: 'button',
          className: 'dsh-an-groupBtn',
          'aria-label': filterLabel,
          onClick: () => onFilterWorkspace(owner),
        }, content))
      : h('span', { className: 'dsh-an-groupTitle' }, content)))
    for (let cursor = index; cursor < end; cursor += 1) {
      nodes.push(renderRow(items[cursor], true))
    }
    index = end
  }
  return nodes
}

export function NoteList(props) {
  const {
    say, listRef, listHasMore, syncListEdge,
    showOpen, toggleOpen, openItems, openListRef, openCount, total, row, hideEmptyState,
    showDone, toggleDone, doneItems, orders, chooseOrder,
    clearConfirmText, confirmClear, askClearConfirm, dismissClearConfirm, confirmClearDone,
    groupGlobal, nameOfWorkspace, sessionWorkspaceId, onFilterWorkspace,
  } = props
  const openGrouped = Boolean(groupGlobal && orders.open !== 'time')
  const doneGrouped = Boolean(groupGlobal && orders.done !== 'time')
  return h(
    'div',
    {
      className: 'dsh-an-listViewport',
      'data-bottom': listHasMore ? 'true' : undefined,
    },
    h(
      'div',
      { className: 'dsh-an-listArea', ref: listRef, onScroll: syncListEdge },
      h(
        'div',
        { className: 'dsh-an-listSection' },
        h(
          'div',
          { className: 'dsh-an-sectionHead' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-an-doneToggle',
              'aria-expanded': showOpen ? 'true' : 'false',
              onClick: toggleOpen,
            },
            h('span', { className: 'dsh-an-chevron', 'data-open': showOpen ? 'true' : 'false' }, h(IconChevron, null)),
            say('list.open'),
            openCount ? h('span', { className: 'dsh-an-sectionCount' }, String(openCount)) : null,
          ),
          showOpen ? h(SectionSort, { section: 'open', title: say('list.open'), say, orders, chooseOrder }) : null,
        ),
        showOpen
          ? openItems.length
            ? h('ul', { className: 'dsh-an-rows', ref: openListRef },
                renderGroupedRows(openItems, openGrouped, row, nameOfWorkspace, sessionWorkspaceId, onFilterWorkspace, say))
            : hideEmptyState ? null : h(EmptyState, {
                title: say(total ? 'list.allArchived.title' : 'popover.empty.title'),
                body: say(total ? 'list.allArchived.body' : 'popover.empty.body'),
              })
          : null,
      ),
      doneItems.length
        ? h(
            'div',
            { className: 'dsh-an-listSection' },
            h(
              'div',
              { className: 'dsh-an-doneHead' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-an-doneToggle',
                  'aria-expanded': showDone ? 'true' : 'false',
                  onClick: toggleDone,
                },
                h('span', { className: 'dsh-an-chevron', 'data-open': showDone ? 'true' : 'false' }, h(IconChevron, null)),
                say('popover.archived'),
                h('span', { className: 'dsh-an-sectionCount' }, String(doneItems.length)),
              ),
              showDone ? h(SectionSort, { section: 'done', title: say('popover.archived'), say, orders, chooseOrder }) : null,
              showDone
                ? h('button', {
                    type: 'button',
                    className: 'dsh-an-clear',
                    'aria-expanded': confirmClear ? 'true' : 'false',
                    onClick: askClearConfirm,
                  }, say('popover.clearArchived'))
                : null,
            ),
            showDone && confirmClear
              ? h(ClearConfirm, {
                  say,
                  text: clearConfirmText,
                  onCancel: dismissClearConfirm,
                  onConfirm: confirmClearDone,
                })
              : null,
            showDone ? h('ul', { className: 'dsh-an-rows dsh-an-doneRows' },
              renderGroupedRows(doneItems, doneGrouped, row, nameOfWorkspace, sessionWorkspaceId, onFilterWorkspace, say)) : null,
          )
        : null,
    ),
  )
}
