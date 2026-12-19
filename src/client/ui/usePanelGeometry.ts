/** Panel geometry: remembered width/height, pointer and keyboard resize, placement. */
import React from 'react'
import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_HEIGHT,
  PANEL_MIN_WIDTH,
} from '../constants'
import { readPanelHeight, readPanelWidth, writePanelHeight, writePanelWidth } from '../storage/prefs'
import {
  memoPopoverStyle,
  resizeCornerForPlacement,
  resolveMainAreaBounds,
  resolveMainRegionElement,
  type ResizeCorner,
} from './position'

export function usePanelGeometry(anchorRef, placement, panelRef, closing = false) {
  const isMain = placement === 'main'
  const resizeCorner: ResizeCorner | null = isMain ? null : resizeCornerForPlacement(placement, anchorRef.current)
  const [panelWidth, setPanelWidth] = React.useState(readPanelWidth)
  const [panelHeight, setPanelHeight] = React.useState(readPanelHeight)
  const [style, setStyle] = React.useState(() => (isMain ? {} : memoPopoverStyle(anchorRef.current, placement, panelWidth, panelHeight)))
  const panelWidthRef = React.useRef(panelWidth)
  const panelHeightRef = React.useRef(panelHeight)
  const lastStyleRef = React.useRef('')
  const activeResizeCleanupRef = React.useRef<(() => void) | null>(null)

  React.useLayoutEffect(() => () => {
    activeResizeCleanupRef.current?.()
  }, [closing])

  const updatePosition = React.useCallback(() => {
    if (isMain) {
      if (lastStyleRef.current !== '{}') {
        lastStyleRef.current = '{}'
        setStyle({})
      }
      return
    }
    // Keep the last position while the host replaces the conversation header.
    if (anchorRef.current && !anchorRef.current.isConnected) return
    if (anchorRef.current || placement === 'right' || placement === 'center') {
      const measuredHeight = placement === 'center' ? (panelRef.current?.getBoundingClientRect().height ?? 0) : 0
      const next = memoPopoverStyle(anchorRef.current, placement, panelWidth, panelHeight, measuredHeight)
      const key = JSON.stringify(next)
      if (key === lastStyleRef.current) return
      lastStyleRef.current = key
      setStyle(next)
    }
  }, [anchorRef, isMain, panelRef, placement, panelWidth, panelHeight])

  React.useEffect(() => {
    panelWidthRef.current = panelWidth
  }, [panelWidth])

  React.useEffect(() => {
    panelHeightRef.current = panelHeight
  }, [panelHeight])

  const clampPanelWidth = value => {
    const margin = window.innerWidth <= 480 ? 12 : 16
    const viewportCap = Math.max(PANEL_MIN_WIDTH, window.innerWidth - margin * 2)
    let max = Math.min(PANEL_MAX_WIDTH, viewportCap)
    if (placement === 'center') {
      const areaCap = resolveMainAreaBounds(margin).width - margin * 2
      if (areaCap >= PANEL_MIN_WIDTH) max = Math.min(max, areaCap)
    }
    return Math.max(PANEL_MIN_WIDTH, Math.min(max, value))
  }

  const commitPanelWidth = value => {
    const next = clampPanelWidth(value)
    panelWidthRef.current = next
    setPanelWidth(next)
    writePanelWidth(next)
  }

  const beginPointerDrag = (cursor: string, onMoveEvent: (event: PointerEvent) => void, onCommit: () => void) => {
    activeResizeCleanupRef.current?.()
    const prevUserSelect = document.body.style.userSelect
    const prevCursor = document.body.style.cursor
    let finished = false
    const finish = (commit: boolean) => {
      if (finished) return
      finished = true
      window.removeEventListener('pointermove', onMoveEvent)
      window.removeEventListener('pointerup', onFinish)
      window.removeEventListener('pointercancel', onFinish)
      window.removeEventListener('blur', onFinish)
      document.body.style.userSelect = prevUserSelect
      document.body.style.cursor = prevCursor
      if (activeResizeCleanupRef.current === abortDrag) {
        activeResizeCleanupRef.current = null
      }
      if (commit) onCommit()
    }
    const onFinish = () => finish(true)
    const abortDrag = () => finish(false)
    activeResizeCleanupRef.current = abortDrag
    window.addEventListener('pointermove', onMoveEvent)
    window.addEventListener('pointerup', onFinish)
    window.addEventListener('pointercancel', onFinish)
    window.addEventListener('blur', onFinish)
    document.body.style.userSelect = 'none'
    document.body.style.cursor = cursor
  }

  const clampPanelHeight = value => {
    const max = Math.max(PANEL_MIN_HEIGHT, window.innerHeight - 64 - 16)
    return Math.max(PANEL_MIN_HEIGHT, Math.min(max, value))
  }

  const commitPanelHeight = value => {
    const next = value > 0 ? clampPanelHeight(value) : 0
    panelHeightRef.current = next
    setPanelHeight(next)
    writePanelHeight(next)
  }

  const resetPanelSize = () => {
    commitPanelWidth(PANEL_DEFAULT_WIDTH)
    commitPanelHeight(0)
  }

  const startPanelResize = event => {
    if (event.button !== 0) return
    event.preventDefault()
    const corner = resizeCornerForPlacement(placement, anchorRef.current) ?? 'bottom-left'
    const cursor = corner === 'bottom-right' ? 'nwse-resize' : 'nesw-resize'
    const horizontalSign = corner === 'bottom-right' ? 1 : -1
    const startX = event.clientX
    const startY = event.clientY
    const startWidth = panelWidthRef.current
    const startHeight = panelHeightRef.current
      || (panelRef.current ? panelRef.current.getBoundingClientRect().height : 0)
      || 360
    const scale = placement === 'center' ? 2 : 1
    let widthMoved = false
    let heightMoved = false
    const onMove = moveEvent => {
      if (Number.isFinite(moveEvent.clientX) && Number.isFinite(startX) && moveEvent.clientX !== startX) {
        widthMoved = true
        const nextWidth = clampPanelWidth(startWidth + scale * horizontalSign * (moveEvent.clientX - startX))
        panelWidthRef.current = nextWidth
        setPanelWidth(nextWidth)
      }
      if (Number.isFinite(moveEvent.clientY) && Number.isFinite(startY) && moveEvent.clientY !== startY) {
        heightMoved = true
        const nextHeight = clampPanelHeight(startHeight + scale * (moveEvent.clientY - startY))
        panelHeightRef.current = nextHeight
        setPanelHeight(nextHeight)
      }
    }
    beginPointerDrag(cursor, onMove, () => {
      if (widthMoved) writePanelWidth(panelWidthRef.current)
      if (heightMoved) writePanelHeight(panelHeightRef.current)
    })
  }

  const onPanelResizeKeyDown = event => {
    const corner = resizeCornerForPlacement(placement, anchorRef.current) ?? 'bottom-left'
    const stepSign = corner === 'bottom-right' ? 1 : -1
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      commitPanelWidth(panelWidthRef.current - stepSign * 16)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      commitPanelWidth(panelWidthRef.current + stepSign * 16)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      const current = panelHeightRef.current || (panelRef.current ? panelRef.current.getBoundingClientRect().height : 0) || 360
      commitPanelHeight(current + 16)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      const current = panelHeightRef.current || (panelRef.current ? panelRef.current.getBoundingClientRect().height : 0) || 360
      commitPanelHeight(current - 16)
    } else if (event.key === 'Home') {
      event.preventDefault()
      resetPanelSize()
    }
  }

  React.useLayoutEffect(() => {
    if (closing) return
    updatePosition()
    if (isMain) return undefined
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [closing, isMain, updatePosition])

  React.useEffect(() => {
    if (isMain || closing) return undefined
    const anchor = anchorRef.current
    const header = anchor?.closest('[class*="_header"]') ?? null
    const corner = anchor?.closest('[data-conversation-header-corner], [class*="_headerCorner"]') ?? null
    const rightbarPanel = document.querySelector('[data-sidebar-right-panel]')
    const rightbarCol = rightbarPanel?.parentElement ?? null
    const mainRegion = resolveMainRegionElement() ?? document.querySelector('[data-slot="main"]')?.parentElement ?? null
    const sidebarCol = document.querySelector('[data-slot="sidebar"]')?.parentElement ?? null
    const appFrame = anchor?.closest('[data-app-frame], [class*="_appFrame"]')
      ?? document.querySelector('[data-app-frame], [class*="_appFrame"]')
    const resizeTargets = Array.from(new Set(
      [anchor, placement === 'center' ? panelRef.current : null, header, corner, mainRegion, sidebarCol, rightbarPanel, rightbarCol, appFrame].filter((el): el is Element => Boolean(el)),
    ))
    let resizeObserver: ResizeObserver | undefined
    if (typeof ResizeObserver === 'function' && resizeTargets.length > 0) {
      resizeObserver = new ResizeObserver(updatePosition)
      for (const target of resizeTargets) resizeObserver.observe(target)
    }
    const mutationTargets = [rightbarPanel, appFrame].filter((el): el is Element => Boolean(el))
    let mutationObserver: MutationObserver | undefined
    if (typeof MutationObserver === 'function' && mutationTargets.length > 0) {
      mutationObserver = new MutationObserver(updatePosition)
      for (const target of mutationTargets) {
        mutationObserver.observe(target, {
          attributes: true,
          attributeFilter: ['data-sidebar-right-open', 'data-sidebar-collapsed', 'style', 'class'],
          subtree: false,
        })
      }
    }
    const transitionTargets = Array.from(new Set(
      [appFrame, mainRegion, sidebarCol, rightbarCol, header].filter((el): el is Element => Boolean(el)),
    ))
    for (const target of transitionTargets) target.addEventListener('transitionend', updatePosition)
    const viewport = window.visualViewport
    viewport?.addEventListener('resize', updatePosition)
    return () => {
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      for (const target of transitionTargets) target.removeEventListener('transitionend', updatePosition)
      viewport?.removeEventListener('resize', updatePosition)
    }
  }, [anchorRef, anchorRef.current, closing, isMain, panelRef, placement, updatePosition])

  return {
    style,
    resizeCorner,
    commitPanelWidth,
    commitPanelHeight,
    resetPanelSize,
    startPanelResize,
    onPanelResizeKeyDown,
  }
}
