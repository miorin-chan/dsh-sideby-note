import { createRequire } from 'node:module'
import { createTestContext, loadClientBundle } from '@miorin/dsh-plugin-test-kit'

const require = createRequire(import.meta.url)

// Exercise the shipped registry, popup selection and file actions. Supply only
// the surrounding shell, store primitives and a non-writing Desktop adapter.
export function imageMenu(window, React, jsx, desktop, options = {}) {
  const saves = []
  const reveals = []
  const notices = []
  if (desktop) window.dshDesktop = { fileActions: {
    save: async request => {
      saves.push(request)
      return options.onSave ? options.onSave(request) : { status: 'cancelled' }
    },
  } }
  const modules = {
    react: React, 'react/jsx-runtime': jsx,
    '@deepseek-ai/dsh-client-ui-primitives/client': { MENU_TRANSITION_MS: { prepare: 0, replace: 0, dismiss: 0 } },
    '@deepseek-ai/dsh-client-store': {
      createSnapshotStore(value) {
        const listeners = new Set<() => void>()
        return {
          getSnapshot: () => value,
          set(next) { value = next; listeners.forEach(listener => listener()) },
          subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
        }
      },
      defineStore({ init, actions }) {
        const state = init()
        return { create: () => ({ getSnapshot: () => state, actions: Object.fromEntries(
          Object.entries(actions).map(([key, run]) => [key, (...args) => run(state, ...args)]),
        ) }) }
      },
    },
  }
  let overlay
  const desktopFiles = {
    open: async (request, signal) => {
      reveals.push({ request, signal })
      return options.onReveal ? options.onReveal(request) : { ok: true }
    },
  }
  const ctx = createTestContext({
    activeLocale: 'zh',
    declaredSlots: ['shell.overlay'],
    services: {
      ...(options.locale ? { locale: options.locale } : {}),
      remote: { desktopFiles },
      'remote:desktopFiles': desktopFiles,
      'remote:workspaceFiles': {},
      shortcuts: { catalog: [] },
    },
  })
  const rawSlots = Object.getPrototypeOf(ctx.slots)
  const rawRegister = rawSlots.register.bind(rawSlots)
  rawSlots.registerFactory = () => {}
  rawSlots.provideRoot = () => {}
  rawSlots.register = (spec, component) => {
    overlay = spec
    return rawRegister(spec, component)
  }
  for (const id of ['@deepseek-ai/dsh-client-ui-context-menu/client', '@deepseek-ai/dsh-client-ui-file-actions/client']) {
    loadClientBundle(require.resolve(id), { modules }).plugin.apply(ctx, {
      resolutionTimeoutMs: { get: () => 1000 },
    })
  }
  const originalNotify = ctx.contextMenus.notify
  ctx.contextMenus.notify = (text, ok, action) => {
    notices.push({ text, ok, action })
    return originalNotify(text, ok, action)
  }
  return {
    ctx, saves, reveals, notices, state: overlay.store.create().getSnapshot, select: overlay.inject().select,
    dispose: () => ctx.disposeSync(),
  }
}
