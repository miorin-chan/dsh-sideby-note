import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { extname } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { act, renderHook } from '@testing-library/react'
import { JSDOM } from 'jsdom'

const clientSource = pathToFileURL(new URL('../src/client/', import.meta.url).pathname).href
const resolver = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(clientSource)) {
      if (specifier === '@deepseek-ai/dsh-client-ui-primitives') {
        return next('data:text/javascript,export {}', context)
      }
      if (/^\.{1,2}\//.test(specifier) && !extname(specifier)) return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})
const { usePanelGeometry } = await import('../src/client/ui/usePanelGeometry.ts')
resolver.deregister()

function setupDom(t: test.TestContext) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  const had = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
    ResizeObserver: Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver'),
  }
  Object.defineProperties(globalThis, {
    window: { value: dom.window, configurable: true },
    document: { value: dom.window.document, configurable: true },
    localStorage: { value: dom.window.localStorage, configurable: true },
    ResizeObserver: { value: undefined, configurable: true },
  })
  dom.window.document.body.style.userSelect = 'text'
  dom.window.document.body.style.cursor = 'auto'

  t.after(() => {
    dom.window.close()
    for (const [key, desc] of Object.entries(had)) {
      if (desc) Object.defineProperty(globalThis, key, desc)
      else Reflect.deleteProperty(globalThis, key)
    }
  })
  return dom.window
}

test('usePanelGeometry restores body styles and stops dragging on pointercancel and blur', t => {
  const win = setupDom(t)
  const anchorRef = { current: null }
  const panelRef = { current: { getBoundingClientRect: () => ({ height: 360 }) } }
  const { result, unmount } = renderHook(() => usePanelGeometry(anchorRef, 'right', panelRef))

  try {
    act(() => {
      result.current.startPanelResize({ button: 0, clientX: 400, clientY: 200, preventDefault() {} })
    })
    assert.equal(win.document.body.style.userSelect, 'none')
    assert.equal(win.document.body.style.cursor, 'nesw-resize')

    act(() => {
      win.dispatchEvent(Object.assign(new win.Event('pointermove'), { clientX: 360, clientY: 240 }))
    })
    const widthAfterMove = result.current.style.width
    const heightAfterMove = result.current.style.height
    assert.equal(widthAfterMove, '400px')
    assert.equal(heightAfterMove, '400px')

    act(() => {
      win.dispatchEvent(new win.Event('pointercancel'))
    })
    assert.equal(win.document.body.style.userSelect, 'text')
    assert.equal(win.document.body.style.cursor, 'auto')

    act(() => {
      win.dispatchEvent(Object.assign(new win.Event('pointermove'), { clientX: 250, clientY: 320 }))
    })
    assert.equal(result.current.style.width, widthAfterMove)
    assert.equal(result.current.style.height, heightAfterMove)

    act(() => {
      result.current.startPanelResize({ button: 0, clientX: 360, clientY: 240, preventDefault() {} })
    })
    assert.equal(win.document.body.style.cursor, 'nesw-resize')

    act(() => {
      win.dispatchEvent(new win.Event('blur'))
    })
    assert.equal(win.document.body.style.userSelect, 'text')
    assert.equal(win.document.body.style.cursor, 'auto')
  } finally {
    unmount()
  }
})

test('usePanelGeometry cleans up active corner resize on unmount without committing', t => {
  const win = setupDom(t)
  const anchorRef = { current: null }
  const panelRef = { current: { getBoundingClientRect: () => ({ height: 360 }) } }
  const { result, unmount } = renderHook(() => usePanelGeometry(anchorRef, 'right', panelRef))

  act(() => {
    result.current.startPanelResize({ button: 0, clientX: 400, clientY: 200, preventDefault() {} })
  })
  assert.equal(win.document.body.style.userSelect, 'none')
  assert.equal(win.document.body.style.cursor, 'nesw-resize')

  act(() => {
    win.dispatchEvent(Object.assign(new win.Event('pointermove'), { clientX: 360, clientY: 240 }))
  })
  assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-width'), null)
  assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-height'), null)

  unmount()
  assert.equal(win.document.body.style.userSelect, 'text')
  assert.equal(win.document.body.style.cursor, 'auto')
  assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-width'), null)
  assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-height'), null)
})

test('usePanelGeometry keeps auto height on click without drag and resets both axes on Home or resetPanelSize', t => {
  const win = setupDom(t)
  const anchorRef = { current: null }
  const panelRef = { current: { getBoundingClientRect: () => ({ height: 360 }) } }
  const { result, unmount } = renderHook(() => usePanelGeometry(anchorRef, 'right', panelRef))

  try {
    act(() => {
      result.current.startPanelResize({ button: 0, clientX: 400, clientY: 200, preventDefault() {} })
    })
    act(() => {
      win.dispatchEvent(new win.Event('pointerup'))
    })
    assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-width'), null)
    assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-height'), null)
    assert.equal(result.current.style.height, undefined)

    for (const key of ['ArrowLeft', 'ArrowDown']) {
      act(() => {
        result.current.onPanelResizeKeyDown({ key, preventDefault() {} })
      })
    }
    assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-width'), '376')
    assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-height'), '376')

    act(() => {
      result.current.onPanelResizeKeyDown({ key: 'Home', preventDefault() {} })
    })
    assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-width'), '360')
    assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-height'), null)
    assert.equal(result.current.style.height, undefined)

    act(() => {
      result.current.onPanelResizeKeyDown({ key: 'ArrowRight', preventDefault() {} })
      result.current.onPanelResizeKeyDown({ key: 'ArrowUp', preventDefault() {} })
    })
    assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-width'), '344')
    assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-height'), '344')

    act(() => {
      result.current.resetPanelSize()
    })
    assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-width'), '360')
    assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-height'), null)
    assert.equal(result.current.style.height, undefined)
  } finally {
    unmount()
  }
})

test('usePanelGeometry uses targeted observers instead of polling intervals and disconnects on unmount', t => {
  const win = setupDom(t)
  const rightbar = win.document.createElement('div')
  rightbar.setAttribute('data-sidebar-right-panel', '')
  win.document.body.appendChild(rightbar)

  const intervals: number[] = []
  t.mock.method(win, 'setInterval', () => {
    intervals.push(1)
    return 1
  })
  const roTargets: unknown[] = []
  let roDisconnected = 0
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class FakeResizeObserver {
      observe(target: unknown) { roTargets.push(target) }
      disconnect() { roDisconnected += 1 }
    },
  })
  const moCalls: Array<{ target: unknown; options: MutationObserverInit }> = []
  let moDisconnected = 0
  const hadMo = Object.getOwnPropertyDescriptor(globalThis, 'MutationObserver')
  Object.defineProperty(globalThis, 'MutationObserver', {
    configurable: true,
    value: class FakeMutationObserver {
      observe(target: unknown, options: MutationObserverInit) { moCalls.push({ target, options }) }
      disconnect() { moDisconnected += 1 }
    },
  })
  t.after(() => {
    if (hadMo) Object.defineProperty(globalThis, 'MutationObserver', hadMo)
    else Reflect.deleteProperty(globalThis, 'MutationObserver')
  })

  const button = win.document.createElement('button')
  win.document.body.appendChild(button)
  const anchorRef = { current: button }
  const panelRef = { current: null }
  const { unmount } = renderHook(() => usePanelGeometry(anchorRef, 'right', panelRef))

  assert.equal(intervals.length, 0, 'must not register setInterval polling')
  assert.ok(roTargets.includes(button))
  assert.ok(roTargets.includes(rightbar))
  assert.equal(moCalls.length, 1)
  assert.ok(moCalls[0].target === rightbar)
  assert.equal(moCalls[0].options.subtree, false)

  unmount()
  assert.equal(roDisconnected, 1)
  assert.equal(moDisconnected, 1)
})

test('usePanelGeometry adapts resizeCorner, cursor, keyboard direction, and main-area centering across display states', t => {
  const win = setupDom(t)
  Object.defineProperty(win, 'innerWidth', { value: 1200, configurable: true })
  Object.defineProperty(win, 'innerHeight', { value: 800, configurable: true })

  const observers: Array<{ callback: () => void; targets: Set<unknown> }> = []
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class FakeResizeObserver {
      callback: () => void
      targets = new Set<unknown>()
      constructor(callback: () => void) {
        this.callback = callback
        observers.push(this)
      }
      observe(target: unknown) { this.targets.add(target) }
      disconnect() { this.targets.clear() }
    },
  })

  let mainRect = { left: 280, right: 1200, top: 0, bottom: 800, width: 920, height: 800 }
  const sidebarCol = win.document.createElement('div')
  const sidebarSlot = win.document.createElement('div')
  sidebarSlot.setAttribute('data-slot', 'sidebar')
  sidebarCol.appendChild(sidebarSlot)
  const mainPanel = win.document.createElement('div')
  mainPanel.getBoundingClientRect = () => mainRect as DOMRect
  const mainSlot = win.document.createElement('div')
  mainSlot.setAttribute('data-slot', 'main')
  // Simulate DSH's `display: contents` slot whose own box is 0x0.
  mainSlot.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }) as DOMRect
  mainPanel.appendChild(mainSlot)
  win.document.body.append(sidebarCol, mainPanel)

  const anchorRef = { current: null }
  const panelRef = { current: { getBoundingClientRect: () => ({ height: 360 }) } }
  const { result, rerender, unmount } = renderHook(
    ({ placement }: { placement: string }) => usePanelGeometry(anchorRef, placement, panelRef),
    { initialProps: { placement: 'right' } },
  )

  try {
    // Right-anchored popover uses bottom-left corner (nesw-resize; ArrowLeft widens).
    assert.equal(result.current.resizeCorner, 'bottom-left')
    act(() => {
      result.current.startPanelResize({ button: 0, clientX: 500, clientY: 300, preventDefault() {} })
    })
    assert.equal(win.document.body.style.cursor, 'nesw-resize')
    act(() => {
      win.dispatchEvent(new win.Event('pointerup'))
    })
    assert.equal(win.document.body.style.cursor, 'auto')
    act(() => {
      result.current.onPanelResizeKeyDown({ key: 'ArrowLeft', preventDefault() {} })
    })
    assert.equal(result.current.style.width, '376px')
    act(() => {
      result.current.onPanelResizeKeyDown({ key: 'Home', preventDefault() {} })
    })
    assert.equal(result.current.style.width, '360px')

    // Center placement centers inside mainPanel (280..1200) and flips handle to bottom-right.
    rerender({ placement: 'center' })
    assert.equal(result.current.resizeCorner, 'bottom-right')
    assert.equal(result.current.style.left, '560px')
    assert.equal(result.current.style.width, '360px')
    assert.equal(result.current.style.right, 'auto')
    assert.ok(observers.some(obs => obs.targets.has(mainPanel)), 'observes mainPanel resize')
    assert.ok(observers.some(obs => obs.targets.has(sidebarCol)), 'observes sidebar column resize')

    // Dragging rightward/downward from bottom-right expands symmetrically (2x) with nwse-resize cursor.
    act(() => {
      result.current.startPanelResize({ button: 0, clientX: 920, clientY: 500, preventDefault() {} })
    })
    assert.equal(win.document.body.style.cursor, 'nwse-resize')
    act(() => {
      win.dispatchEvent(Object.assign(new win.Event('pointermove'), { clientX: 960, clientY: 540 }))
      win.dispatchEvent(new win.Event('pointerup'))
    })
    assert.equal(result.current.style.width, '440px')
    assert.equal(result.current.style.height, '440px')
    assert.equal(result.current.style.left, '520px')
    assert.equal(win.localStorage.getItem('dsh.sideby-note.panel-width'), '440')

    // Keyboard ArrowRight widens and ArrowLeft narrows when corner is bottom-right.
    act(() => {
      result.current.onPanelResizeKeyDown({ key: 'ArrowRight', preventDefault() {} })
    })
    assert.equal(result.current.style.width, '456px')
    act(() => {
      result.current.onPanelResizeKeyDown({ key: 'ArrowLeft', preventDefault() {} })
    })
    assert.equal(result.current.style.width, '440px')

    // Collapsing the left sidebar expands mainPanel (56..1200) and re-centers live.
    mainRect = { left: 56, right: 1200, top: 0, bottom: 800, width: 1144, height: 800 }
    act(() => {
      for (const obs of observers) {
        if (obs.targets.has(mainPanel)) obs.callback()
      }
    })
    assert.equal(result.current.style.left, '408px')

    // Open overhanging rightbar clamps the right bound of main; fullscreen rightbar does not collapse it.
    const rightbar = win.document.createElement('div')
    rightbar.setAttribute('data-sidebar-right-panel', '')
    rightbar.setAttribute('data-sidebar-right-open', '')
    let rightbarRect = { left: 900, right: 1200, top: 0, bottom: 800, width: 300, height: 800 }
    rightbar.getBoundingClientRect = () => rightbarRect as DOMRect
    win.document.body.appendChild(rightbar)
    act(() => {
      for (const obs of observers) {
        if (obs.targets.has(mainPanel)) obs.callback()
      }
    })
    assert.equal(result.current.style.left, '258px')

    rightbarRect = { left: 100, right: 1200, top: 0, bottom: 800, width: 1100, height: 800 }
    act(() => {
      for (const obs of observers) {
        if (obs.targets.has(mainPanel)) obs.callback()
      }
    })
    assert.equal(result.current.style.left, '408px')

    // Main global panel surface exposes no floating resize corner and empty inline style.
    rerender({ placement: 'main' })
    assert.equal(result.current.resizeCorner, null)
    assert.deepEqual(result.current.style, {})
  } finally {
    unmount()
  }
})
