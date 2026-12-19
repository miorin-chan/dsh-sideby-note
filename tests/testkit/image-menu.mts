import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

// Exercise the shipped registry, popup selection and file actions. Supply only
// the surrounding shell, store primitives and a non-writing Desktop adapter.
export function imageMenu(window, React, jsx, desktop) {
  const saves = []
  if (desktop) window.dshDesktop = { fileActions: {
    save: async request => { saves.push(request); return { status: 'cancelled' } },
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
  const dictionaries = new Map()
  let overlay
  const disposers = []
  const ctx = {
    provide(name, value) { ctx[name] = value },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
    inject(_, mount) { mount(ctx) },
    locale: {
      register(name, values) { dictionaries.set(name, values.zh) },
      bind: name => key => dictionaries.get(name)[key],
    },
    shortcuts: { catalog: [] },
    slots: {
      registerFactory() {}, provideRoot() {},
      inject(name, register) { if (name === 'shell.overlay') register() },
      register(spec) { overlay = spec },
    },
  }
  for (const id of ['@deepseek-ai/dsh-client-ui-context-menu/client', '@deepseek-ai/dsh-client-ui-file-actions/client']) {
    window.__ModuleLoader__ = { load: ({ factory }) => factory(name => modules[name]).apply(ctx, {
      resolutionTimeoutMs: { get: () => 1000 },
    }) }
    window.eval(readFileSync(require.resolve(id), 'utf8'))
  }
  return {
    ctx, saves, state: overlay.store.create().getSnapshot, select: overlay.inject().select,
    dispose: () => disposers.reverse().forEach(dispose => dispose()),
  }
}
