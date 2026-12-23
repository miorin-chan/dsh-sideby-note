/**
 * Boots the shipped bundle in jsdom for the resilience tests.
 *
 * The bundle is what the shell loads, so these tests exercise the built
 * artifact, not the sources. Each call gets its own window; `prepare` runs
 * before the plugin boots (seed storage, break storage), `props` are passed to
 * the composer capture the shell would mount.
 */
import { menuPrimitives } from './menu.mts'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import * as ReactJSXRuntime from 'react/jsx-runtime'
import { captureWithFrame } from './slots.mts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const bundle = fs.readFileSync(path.join(root, 'client', 'client.js'), 'utf8')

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
  const dom = new JSDOM(options.html ?? DEFAULT_HTML, {
    url: 'https://example.test/',
    pretendToBeVisual: true,
    runScripts: 'outside-only',
  })
  const { window } = dom
  t.after(() => { try { window.close() } catch { /* already closed */ } })
  globalThis.window = window
  globalThis.document = window.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  window.HTMLElement.prototype.getBoundingClientRect = () => ({
    width: 320, height: 24, top: 0, left: 0, right: 320, bottom: 24, x: 0, y: 0,
    toJSON: () => ({}),
  })
  if (options.defaultHeaderEntry !== true) {
    window.localStorage.setItem('dsh.aside-note.hide-header-entry', 'false')
  }
  if (options.prepare) await options.prepare(window)
  window.fetch = options.fetch ?? (async () => json(404, {}))

  const React = await import('react')
  const ReactDOM = await import('react-dom')
  const ReactDOMClient = await import('react-dom/client')
  const { act } = React

  let loaded = null
  window.__ModuleLoader__ = { load: spec => { loaded = spec } }
  window.eval(bundle)
  const moduleTable = {
    react: React,
    'react/jsx-runtime': ReactJSXRuntime,
    'react-dom': ReactDOM,
    'react-dom/client': ReactDOMClient,
    '@deepseek-ai/dsh-client-ui-primitives': {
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
      Toast: ({ text, tone }) => React.createElement('span', { 'data-test-toast': tone ?? 'warning' }, text),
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
  }
  const exported = loaded.factory(id => {
    if (!(id in moduleTable)) throw new Error(`module table cannot answer ${id}`)
    return moduleTable[id]
  })

  const disposers = []
  const registered = []
  const locale = {
    bind: () => key => key,
    register: () => {},
    getLocale: () => ({ active: options.locale ?? 'zh' }),
  }
  const services = { locale, shortcuts: options.shortcuts, ...options.services }
  const get = name => {
    if (name in services) return services[name]
    return name.split('.').reduce((value, key) => value?.[key], services)
  }
  const slots = {
    inject: (name, factory) => factory(),
    register: (meta, component) => {
      registered.push({ meta, component })
      return () => {}
    },
  }
  if (options.cordisRoot) {
    options.cordisRoot.provide('locale', locale)
    options.cordisRoot.provide('slots', slots)
    await act(async () => {
      await options.cordisRoot.plugin(exported)
    })
  } else {
    const ctx = {
      get,
      serial: options.serial ?? (async () => undefined),
      inject: (deps, apply) => {
        if (deps.every(name => get(name))) apply(ctx)
      },
      effect: fn => {
        const dispose = fn()
        if (typeof dispose === 'function') disposers.push(dispose)
      },
      slots,
    }
    await act(async () => { exported.apply(ctx) })
  }

  const capture = captureWithFrame(React, registered)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const reactRoot = ReactDOMClient.createRoot(host)
  await act(async () => {
    reactRoot.render(React.createElement(capture, { sessionId: 'session-1', ...(options.props ?? {}) }))
  })

  let button = document.querySelector('.dsh-an-headerBtn')
  let currentRoot = reactRoot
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
    await act(async () => { currentRoot.unmount() })
    const nextHost = document.createElement('div')
    document.body.appendChild(nextHost)
    currentRoot = ReactDOMClient.createRoot(nextHost)
    await act(async () => {
      currentRoot.render(React.createElement(capture, { sessionId: 'session-1', ...nextProps }))
    })
    button = document.querySelector('.dsh-an-headerBtn')
  }
  const render = async (nextProps = {}) => {
    await act(async () => {
      currentRoot.render(React.createElement(capture, { sessionId: 'session-1', ...nextProps }))
    })
    button = document.querySelector('.dsh-an-headerBtn')
  }
  const dispose = async () => {
    await act(async () => { currentRoot.unmount() })
    for (const dispose of disposers) dispose()
    try { window.close() } catch { /* already closed */ }
  }

  return {
    window,
    document: window.document,
    React,
    ReactDOMClient,
    act,
    registered,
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
