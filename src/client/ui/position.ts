import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_HEIGHT,
  PANEL_MIN_WIDTH,
} from '../constants'

/**
 * Mark the section head that is actually pinned to the scroller's top edge.
 * Sticky heads stay transparent in flow; only the pinned one takes the menu
 * group-header fill, so no full-width layer sits over the list at rest.
 */
export function syncStickyHeads(node) {
  const areaTop = node.getBoundingClientRect().top
  for (const head of node.querySelectorAll('.dsh-an-sectionHead, .dsh-an-doneHead')) {
    // The head is sticky only while its section straddles the scroller's
    // top edge. Reading the section avoids the sticky element's own
    // offsetTop, which moves with the pinned position in some engines.
    const section = head.parentElement
    if (!section) continue
    const rect = section.getBoundingClientRect()
    head.toggleAttribute('data-stuck', rect.top < areaTop && rect.bottom > areaTop)
  }
}

const stickyHeadHeight = (row: HTMLLIElement) =>
  row.closest('.dsh-an-listSection')?.firstElementChild?.getBoundingClientRect().height ?? 0

/** Scroll the note list, using layout positions unaffected by row animations. */
export function scrollNoteIntoView(list: HTMLDivElement, row: HTMLLIElement) {
  const headHeight = stickyHeadHeight(row)
  const centerOffset = Math.max(0, (list.clientHeight - headHeight - row.offsetHeight) / 2)
  list.scrollTop = Math.max(0, row.offsetTop - headHeight - centerOffset)
}

/** Bring the start of a row back below its sticky head. A row that starts in view stays put. */
export function scrollRowStartIntoView(row: HTMLLIElement | null | undefined) {
  const list = row?.closest('.dsh-an-listArea')
  if (!row || !list) return
  list.scrollTop = Math.min(list.scrollTop, Math.max(0, row.offsetTop - stickyHeadHeight(row)))
}

/**
 * Frame-owned top safety margin for floating surfaces. Read from the layout
 * rather than baked in, so macOS window chrome and the Windows titlebar both
 * keep their clearance without this page touching the global variable.
 */
export function overlayTopFloor(margin) {
  try {
    const raw = getComputedStyle(document.body).getPropertyValue('--dsh-frame-overlay-top').trim()
    const value = Number.parseFloat(raw)
    if (Number.isFinite(value) && value > 0) return Math.max(margin, value)
  } catch {
    /* fall through to the plain viewport margin */
  }
  return margin
}

export type ResizeCorner = 'bottom-left' | 'bottom-right'

export interface MainAreaBounds {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
}

/**
 * Pick the floating resize corner for the current display state:
 * - `main` global panel fills the column and renders no floating handle;
 * - `center` floats inside the `main` region and uses the natural bottom-right handle;
 * - `right` is anchored to the top-right header entry and uses bottom-left;
 * - anchor-below fallbacks choose the inner free corner opposite the anchored edge.
 */
export function resizeCornerForPlacement(placement: string, anchor?: Element | null): ResizeCorner | null {
  if (placement === 'main') return null
  if (placement === 'center') return 'bottom-right'
  if (placement === 'right') return 'bottom-left'
  if (!anchor || !anchor.isConnected) return 'bottom-right'
  return anchor.getBoundingClientRect().left < 420 ? 'bottom-right' : 'bottom-left'
}

/**
 * Locate the DOM box representing DSH's `main` content region.
 * `[data-slot="main"]` is rendered with `display: contents`, so its own rect is
 * 0×0 in the live shell while its parent (`_mainPanel_*`) carries the real box.
 */
export function resolveMainRegionElement(doc: Document = document): Element | null {
  const hasBox = (el: Element | null | undefined): boolean => {
    if (!el) return false
    const rect = el.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }
  const mainSlot = doc.querySelector('[data-slot="main"]')
  if (mainSlot) {
    if (hasBox(mainSlot)) return mainSlot
    if (mainSlot.parentElement && hasBox(mainSlot.parentElement)) return mainSlot.parentElement
  }
  const prevOfRightbar = doc.querySelector('[data-rightbar-col]')?.previousElementSibling
  if (prevOfRightbar && hasBox(prevOfRightbar)) return prevOfRightbar
  const fallback = doc.querySelector('[data-main-region], [class*="_mainPanel"], [class*="_centerCol"]')
  if (fallback && hasBox(fallback)) return fallback
  return null
}

/**
 * Compute the usable `main` region bounds in viewport coordinates, accounting
 * for left/right sidebars, titlebar offsets, `shell.bottom`, and any open
 * overhanging right sidebar panel.
 */
export function resolveMainAreaBounds(margin: number): MainAreaBounds {
  const vw = window.innerWidth
  const vh = window.innerHeight
  let left = 0
  let right = vw
  let top = 0
  let bottom = vh
  const mainEl = resolveMainRegionElement()
  if (mainEl) {
    const rect = mainEl.getBoundingClientRect()
    left = Math.max(0, Math.min(vw, Math.round(rect.left)))
    right = Math.max(left, Math.min(vw, Math.round(rect.right)))
    top = Math.max(0, Math.min(vh, Math.round(rect.top)))
    bottom = Math.max(top, Math.min(vh, Math.round(rect.bottom)))
  }
  const overhanging = [...document.querySelectorAll('[data-sidebar-right-panel][data-sidebar-right-open]')].find(node => {
    const box = node.getBoundingClientRect()
    return box.width > 24 && box.left > left && box.left < right && box.left - left >= PANEL_MIN_WIDTH + margin * 2
  })
  if (overhanging) {
    right = Math.min(right, Math.round(overhanging.getBoundingClientRect().left))
  }
  return {
    left,
    right,
    top,
    bottom,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  }
}

/**
 * Fixed panel placement: a right-side panel for the header entry, a floating
 * window centered inside the `main` region when the header entry is hidden, or
 * below the anchor. All floating placements stay inside the viewport margin and
 * frame top clearance.
 */
export function memoPopoverStyle(anchor, placement, requestedWidth, requestedHeight, measuredHeight = 0) {
  if (placement === 'main') return {}
  const margin = window.innerWidth <= 480 ? 12 : 16
  const topFloor = overlayTopFloor(margin)
  const available = Math.max(PANEL_MIN_WIDTH, window.innerWidth - margin * 2)
  const width = Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, available, requestedWidth || PANEL_DEFAULT_WIDTH))
  if (placement === 'center') {
    const area = resolveMainAreaBounds(margin)
    const areaAvailable = area.width - margin * 2
    const widthCap = areaAvailable >= PANEL_MIN_WIDTH
      ? Math.min(PANEL_MAX_WIDTH, available, areaAvailable)
      : Math.min(PANEL_MAX_WIDTH, available)
    const centeredWidth = Math.max(PANEL_MIN_WIDTH, Math.min(widthCap, requestedWidth || PANEL_DEFAULT_WIDTH))
    const rawLeft = Math.round(area.left + (area.width - centeredWidth) / 2)
    const minLeft = areaAvailable >= PANEL_MIN_WIDTH ? Math.max(margin, area.left + margin) : margin
    const maxLeft = areaAvailable >= PANEL_MIN_WIDTH
      ? Math.max(minLeft, Math.min(window.innerWidth - centeredWidth - margin, area.right - margin - centeredWidth))
      : Math.max(margin, window.innerWidth - centeredWidth - margin)
    const left = Math.max(minLeft, Math.min(maxLeft, rawLeft))

    const viewportBottom = Math.max(topFloor + 160, window.innerHeight - margin)
    const minTop = area.top + margin + 160 <= viewportBottom
      ? Math.max(topFloor, area.top + margin)
      : topFloor
    const maxBottom = area.bottom - margin >= minTop + 160
      ? Math.min(viewportBottom, area.bottom - margin)
      : viewportBottom
    const safeHeight = Math.max(160, maxBottom - minTop)
    const areaHeight = Math.max(safeHeight, area.height)
    const maxHeight = Math.max(
      Math.min(PANEL_MIN_HEIGHT, safeHeight),
      Math.min(safeHeight, Math.max(460, Math.round(areaHeight * 0.78))),
    )
    const height = requestedHeight
      ? Math.max(Math.min(PANEL_MIN_HEIGHT, maxHeight), Math.min(maxHeight, requestedHeight))
      : 0
    const boxHeight = height || Math.min(maxHeight, measuredHeight > 0 ? measuredHeight : Math.min(maxHeight, 360))
    const maxTop = Math.max(minTop, maxBottom - boxHeight)
    const rawTop = area.height >= 160
      ? Math.round(area.top + (area.height - boxHeight) / 2)
      : Math.round((window.innerHeight - boxHeight) / 2)
    const top = Math.max(minTop, Math.min(maxTop, rawTop))
    const style: Record<string, string> = {
      left: `${left}px`,
      right: 'auto',
      top: `${top}px`,
      width: `${centeredWidth}px`,
      maxHeight: `${maxHeight}px`,
    }
    if (height) style.height = `${height}px`
    return style
  }
  if (placement === 'right') {
    const rect = anchor && anchor.isConnected ? anchor.getBoundingClientRect() : null
    let desiredRight = rect && rect.width > 0 ? rect.right : window.innerWidth - margin
    const sidebar = [...document.querySelectorAll('[data-sidebar-right-panel][data-sidebar-right-open]')].find(node => {
      const box = node.getBoundingClientRect()
      return box.width > 24 && box.left > 0 && box.left < window.innerWidth - 24
    })
    if (sidebar) {
      desiredRight = Math.min(desiredRight, sidebar.getBoundingClientRect().left - 8)
    }
    const rightInset = Math.max(margin, Math.min(window.innerWidth - width - margin, window.innerWidth - desiredRight))
    const top = rect && rect.width > 0 ? Math.max(topFloor, Math.round(rect.bottom + 8)) : topFloor
    const maxHeight = Math.max(160, window.innerHeight - top - margin)
    const height = requestedHeight
      ? Math.max(Math.min(PANEL_MIN_HEIGHT, maxHeight), Math.min(maxHeight, requestedHeight))
      : 0
    const style: Record<string, string> = { right: `${rightInset}px`, left: 'auto', top: `${top}px`, width: `${width}px`, maxHeight: `${maxHeight}px` }
    if (height) style.height = `${height}px`
    return style
  }
  const maxHeight = Math.max(160, Math.min(460, window.innerHeight - topFloor - margin))
  if (!anchor) return { left: `${margin}px`, top: `${topFloor}px`, width: `${width}px`, maxHeight: `${maxHeight}px` }
  const rect = anchor.getBoundingClientRect()
  const left = rect.left < 420
    ? Math.max(margin, rect.left)
    : Math.max(margin, Math.min(rect.right - width, window.innerWidth - width - margin))
  let top = rect.bottom + 8
  // Flip above only when the space below the anchor cannot hold the panel.
  if (top + maxHeight > window.innerHeight - margin) top = Math.max(topFloor, rect.top - maxHeight - 8)
  return { left: `${left}px`, top: `${top}px`, width: `${width}px`, maxHeight: `${maxHeight}px` }
}
