/**
 * Boots the shipped bundle in jsdom for the resilience tests.
 *
 * The bundle is what the shell loads, so these tests exercise the built
 * artifact, not the sources. Each call gets its own window; `prepare` runs
 * before the plugin boots (seed storage, break storage), `props` are passed to
 * the composer capture the shell would mount.
 */
import {
  createTestContext,
  createTestLocaleRuntime,
  createTestSlotRegistry,
  installDomEnvironment,
  loadClientBundle,
} from '@miorin/dsh-plugin-test-kit'
import { menuPrimitives } from './menu.mts'
import * as ReactJSXRuntime from 'react/jsx-runtime'
import { captureWithFrame } from './slots.mts'

const BUNDLE_URL = new URL('../../client/client.js', import.meta.url)

const MIRRORED_WINDOW_GLOBALS = [
  'fetch',
  'XMLHttpRequest',
  'BroadcastChannel',
  'AbortController',
  'AbortSignal',
  'PointerEvent',
  'CompositionEvent',
  'DragEvent',
  'File',
  'Blob',
  'DOMException',
  'ClipboardItem',
  'ClipboardEvent',
  'DataTransfer',
  'HTMLImageElement',
  'HTMLLIElement',
  'HTMLSelectElement',
  'HTMLUListElement',
  'Image',
  'IntersectionObserver',
  'ResizeObserver',
  'dshDesktop',
]

/**
 * Mirror browser globals placed on JSDOM's `window` into the current realm so
 * `loadClientBundle` (which runs via `vm.Script.runInThisContext`) sees test
 * mocks for bare `fetch`, `XMLHttpRequest`, `URL.createObjectURL`, etc.
 */
export function mirrorWindowGlobals(window) {
  const saved = MIRRORED_WINDOW_GLOBALS.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const key of MIRRORED_WINDOW_GLOBALS) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      enumerable: true,
      get: () => window[key],
      set: value => { window[key] = value },
    })
  }
  const urlCtor = globalThis.URL
  const savedCreateObjectURL = Object.getOwnPropertyDescriptor(urlCtor, 'createObjectURL')
  const savedRevokeObjectURL = Object.getOwnPropertyDescriptor(urlCtor, 'revokeObjectURL')
  Object.defineProperty(urlCtor, 'createObjectURL', {
    configurable: true,
    enumerable: true,
    get: () => window.URL.createObjectURL,
    set: value => { window.URL.createObjectURL = value },
  })
  Object.defineProperty(urlCtor, 'revokeObjectURL', {
    configurable: true,
    enumerable: true,
    get: () => window.URL.revokeObjectURL,
    set: value => { window.URL.revokeObjectURL = value },
  })
  let restored = false
  return () => {
    if (restored) return
    restored = true
    for (const [key, desc] of saved) {
      if (desc !== undefined) Object.defineProperty(globalThis, key, desc)
      else Reflect.deleteProperty(globalThis, key)
    }
    if (savedCreateObjectURL !== undefined) Object.defineProperty(urlCtor, 'createObjectURL', savedCreateObjectURL)
    else Reflect.deleteProperty(urlCtor, 'createObjectURL')
    if (savedRevokeObjectURL !== undefined) Object.defineProperty(urlCtor, 'revokeObjectURL', savedRevokeObjectURL)
    else Reflect.deleteProperty(urlCtor, 'revokeObjectURL')
  }
}

const DEFAULT_HTML = '<!doctype html><html><body>'
  + '<div class="_headerUtilities"></div>'
  + '<div data-conversation-session="session-1"><textarea data-composer-input></textarea></div>'
  + '</body></html>'

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

// jsdom does not play CSS animations. Control only the panel's animation clock.
export function panelFade(t, panel, currentTime = 200) {
  const done = Promise.withResolvers()
  const reverse = t.mock.fn()
  panel.getAnimations = () => [{ animationName: 'dsh-an-pop-in', currentTime, reverse, finished: done.promise }]
  return { ...done, reverse }
}

export async function bootBundle(t, options = {}) {
  const env = installDomEnvironment({
    html: options.html ?? DEFAULT_HTML,
    url: 'https://example.test/',
    fromUrl: import.meta.url,
  })
  const { window, document } = env
  const restoreGlobals = mirrorWindowGlobals(window)

  window.HTMLElement.prototype.getBoundingClientRect = () => ({
    width: 320, height: 24, top: 0, left: 0, right: 320, bottom: 24, x: 0, y: 0,
    toJSON: () => ({}),
  })
  // installDomEnvironment stubs matchMedia with matches: false, which looks like a touch device.
  window.matchMedia = query => ({
    matches: query === '(hover: hover) and (pointer: fine)',
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  })
  if (options.defaultHeaderEntry !== true) {
    window.localStorage.setItem('dsh.sideby-note.hide-header-entry', 'false')
  }
  if (options.prepare) await options.prepare(window)
  window.fetch = options.fetch ?? (async () => json(404, {}))

  const React = await import('react')
  const ReactDOM = await import('react-dom')
  const ReactDOMClient = await import('react-dom/client')
  const { act } = React

  const loaded = loadClientBundle(BUNDLE_URL, {
    expectedId: '@miorin/dsh-sideby-note',
    chunks: options.chunks,
    react: React,
    jsxRuntime: ReactJSXRuntime,
    modules: {
      'react-dom': ReactDOM,
      'react-dom/client': ReactDOMClient,
    },
    primitives: {
      ...menuPrimitives(React),
      DisclosureRow: React.memo(({
        icon, title, open, expandable, running, collapsedContent, onToggle, children,
      }) => React.createElement(
        'div',
        { 'data-test-disclosure': 'true', 'data-open': open ? 'true' : undefined, 'data-running': running ? 'true' : undefined },
        React.createElement(
          'button',
          {
            type: 'button',
            'data-test-disclosure-row': 'true',
            'aria-expanded': expandable ? open : undefined,
            disabled: !expandable,
            onClick: expandable ? onToggle : undefined,
          },
          icon,
          React.createElement('span', { 'data-test-disclosure-title': 'true' }, title),
          collapsedContent,
        ),
        open ? children : null,
      )),
      TextShimmer: React.memo(({ children }) => React.createElement('span', { 'data-test-shimmer': 'true' }, children)),
      InspectButton: ({ label, onClick }) => React.createElement(
        'button',
        { type: 'button', 'data-test-inspect': 'true', onClick },
        label,
      ),
      Toast: ({ text, tone, onDone }) => {
        options.onToast?.(onDone)
        return React.createElement('span', { 'data-test-toast': tone ?? 'warning' }, text)
      },
      Tooltip: ({ label, children }) => React.cloneElement(children, { title: children.props.title ?? label }),
      FileTypeIcon: ({ path }) => React.createElement('svg', { 'data-file-type-path': path }),
      IconCloseFillRegular: () => React.createElement('svg'),
      Button: React.forwardRef(({ size, variant, ...props }, ref) => React.createElement('button', {
        type: 'button', ref, 'data-test-button': size, ...props,
      })),
      StateDot: ({ state }) => React.createElement('span', { 'data-test-dot': state }),
      IconMicrophoneOutlineRegular: () => React.createElement('svg', { 'data-test-icon': 'mic' }),
      IconCheckOutlineRegular: () => React.createElement('svg', { 'data-test-icon': 'check' }),
      IconSparkleRegular: () => React.createElement('svg', { 'data-test-icon': 'sparkle' }),
      IconRefreshOutlineRegular: () => React.createElement('svg', { 'data-test-icon': 'refresh' }),
      IconWarningTriangleOutlineRegular: () => React.createElement('svg', { 'data-test-icon': 'warning' }),
      IconListPenOutlineRegular: () => React.createElement('svg', { 'data-test-icon': 'insert' }),
      IconCopyOutlineRegular: () => React.createElement('svg', { 'data-test-icon': 'copy' }),
      IconArchiveOutlineRegular: () => React.createElement('svg', { 'data-test-icon': 'archive' }),
      IconUnarchiveOutlineRegular: () => React.createElement('svg', { 'data-test-icon': 'unarchive' }),
      IconStopFillRegular: () => React.createElement('svg', { 'data-test-icon': 'stop' }),
      IconCloseOutlineRegular: () => React.createElement('svg', { 'data-test-icon': 'close' }),
    },
  })
  const exported = loaded.plugin

  const registered = []
  let ctx = null
  if (options.cordisRoot) {
    const locale = createTestLocaleRuntime({ active: options.locale ?? 'zh' })
    const slots = createTestSlotRegistry()
    const rawRegister = slots.register.bind(slots)
    slots.register = (meta, component) => {
      registered.push({ meta, component })
      return rawRegister(meta, component)
    }
    options.cordisRoot.provide('locale', locale)
    options.cordisRoot.provide('slots', slots)
    await act(async () => {
      await options.cordisRoot.plugin(exported)
    })
  } else {
    const rawServices = {
      ...(options.shortcuts ? { shortcuts: options.shortcuts } : {}),
      ...(options.services ?? {}),
    }
    if (rawServices.remote?.speech && !('remote.speech' in rawServices)) {
      rawServices['remote.speech'] = rawServices.remote.speech
    }
    ctx = createTestContext({
      activeLocale: options.locale ?? 'zh',
      services: rawServices,
    })
    ctx.serial = options.serial ?? (async () => undefined)
    if (options.sharedTexts) ctx.effect(() => ctx.locale.register('common', options.sharedTexts), "test: DSH's shared texts")
    const rawSlots = Object.getPrototypeOf(ctx.slots)
    const rawRegister = rawSlots.register.bind(rawSlots)
    rawSlots.register = (meta, component) => {
      registered.push({ meta, component })
      return rawRegister(meta, component)
    }
    await act(async () => { exported.apply(ctx) })
  }

  const roots = loaded.createRootManager({ reactDomClient: ReactDOMClient })
  const capture = captureWithFrame(React, registered)
  let currentRoot = await roots.mountAsync(
    React.createElement(capture, { sessionId: 'session-1', ...(options.props ?? {}) }),
  )

  let button = document.querySelector('.dsh-an-headerBtn')
  let popover = null
  const open = async () => {
    await act(async () => { button.click() })
    popover = document.querySelector('.dsh-an-popover')
    ensure(popover, 'the header entry must open the panel')
    return popover
  }
  const settle = async (ms = 40) => {
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, ms)) })
  }
  const remount = async (nextProps = {}) => {
    await currentRoot.unmountAsync()
    currentRoot = await roots.mountAsync(
      React.createElement(capture, { sessionId: 'session-1', ...nextProps }),
    )
    button = document.querySelector('.dsh-an-headerBtn')
  }
  const render = async (nextProps = {}) => {
    await act(async () => {
      currentRoot.root.render(React.createElement(capture, { sessionId: 'session-1', ...nextProps }))
    })
    button = document.querySelector('.dsh-an-headerBtn')
  }
  let disposed = false
  const dispose = async () => {
    if (disposed) return
    disposed = true
    await roots.unmountAllAsync()
    if (ctx) await ctx.dispose()
    restoreGlobals()
    env.restore()
  }
  t.after(() => dispose())

  return {
    window,
    document,
    React,
    ReactDOMClient,
    act,
    registered,
    ctx,
    loadedChunks: loaded.loadedChunks,
    get button() { return button },
    open,
    render,
    remount,
    settle,
    dispose,
    get popover() { return popover },
  }
}

function ensure(value, message) {
  if (!value) throw new Error(message)
}
