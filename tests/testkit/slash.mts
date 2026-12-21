import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

/** Run DSH's own command directory, trigger detection, menu and key arbitration.
 * The test supplies the desktop module table, session and editor transaction. */
export function slashMenu(window, React, jsx, locale, composerScopes) {
  const modules = {
    react: React,
    'react/jsx-runtime': jsx,
    '@deepseek-ai/dsh-client-ui-primitives/client': {},
    '@deepseek-ai/cordis': { Service: class { constructor(publicContext) { this.ctx = publicContext } } },
    '@deepseek-ai/dsh-client-store': {
      createSnapshotStore: value => ({ getSnapshot: () => value, set: next => { value = next } }),
    },
  }
  function load(id) {
    let exports
    window.__ModuleLoader__ = { load: ({ factory }) => { exports = factory(name => modules[name]) } }
    window.eval(readFileSync(require.resolve(id), 'utf8'))
    return exports
  }
  const { CommandUiRuntime } = load('@deepseek-ai/dsh-client-ui-commands/client')
  const { InputTriggerController } = load('@deepseek-ai/dsh-client-ui-input-trigger/client')
  const sources = []
  const binding = { session: { getSnapshot: () => ({ openState: 'open' }) } }
  const inputTriggers = {
    registerSource: source => {
      sources.push(source)
      return () => {
        const index = sources.indexOf(source)
        if (index >= 0) sources.splice(index, 1)
      }
    },
  }
  const services = {
    locale,
    sessions: {
      scope: id => composerScopes.get(id), subagentAddress: () => undefined,
      binding: () => binding, using: (_, _opts, run) => run({ binding }),
    },
    inputTriggers,
  }
  const commandUi = new CommandUiRuntime({
    get: key => services[key], effect: fn => fn(), on() {},
    remote: { $on() {}, commands: { list: async () => ({ ok: true, value: [] }) } },
  })
  const sessionId = 'session-1'
  let snapshot: any = { phase: 'plain', draft: '', draftRev: 0, attachmentIds: [], occurrences: [], queue: [] }
  const listeners = new Set<() => void>()
  const input = {
    state: {
      getSnapshot: () => snapshot,
      subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
    },
    setDraft: draft => edit(draft),
    submit: () => assert.fail('a menu action must never submit the chat draft'),
  }
  let keyboard = false
  const actx = {
    get: name => name === 'conversation' ? { input: { for: () => input } } : undefined,
    bail: (_, event, { guard, claim }) => {
      if (event === 'slash/input-begin-command') {
        snapshot = { ...snapshot, phase: 'claimed', claim }
        edit(claim.token)
        return true
      }
      assert.equal(event, 'slash/input-consume-token')
      if (guard.kind === 'bare-token') {
        assert.equal(snapshot.draft.trim(), guard.token)
        edit('', snapshot.attachmentIds)
        return true
      }
      assert.equal(guard.kind, 'span')
      const { start, end, draftRev } = guard.span
      assert.equal(draftRev, snapshot.draftRev)
      const { draft, attachmentIds, occurrences } = snapshot
      const commit = () => edit(draft.slice(0, start) + draft.slice(end), attachmentIds, occurrences)
      // Lexical commits keyboard edits after the command handler returns.
      if (keyboard) queueMicrotask(commit)
      else commit()
      return true
    },
  }
  composerScopes.set(sessionId, actx)
  const controller = new InputTriggerController({
    actx, sessionId, roster: { all: () => sources, sources: trigger => sources.filter(s => s.trigger === trigger) },
  })
  function edit(draft, attachmentIds = [], occurrences = []) {
    snapshot = { ...snapshot, draft, attachmentIds, occurrences, draftRev: snapshot.draftRev + 1 }
    // Deleting the command chip returns the composer to plain editing.
    if (snapshot.phase === 'claimed' && !draft.startsWith(snapshot.claim.token)) {
      snapshot = { ...snapshot, phase: 'plain', claim: undefined }
    }
    for (const listener of listeners) listener()
    controller.track(draft, draft.length, { tier: snapshot.phase === 'claimed' ? 'claimed' : 'plain' }, snapshot.draftRev)
  }
  const rows = () => controller.menu.getSnapshot().groups.flatMap(group => group.items)
  function pick(key, expected) {
    const { highlight, groups } = controller.menu.getSnapshot()
    assert.ok(highlight, `no highlight for ${snapshot.draft}`)
    const row = groups.find(group => group.source === highlight.source).items[highlight.index]
    assert.equal(row.name, expected)
    if (key === 'click') return controller.pick(highlight.source, highlight.index)
    keyboard = true
    try {
      assert.equal(controller.arbitrate(key, false), key === 'escape' ? 'consumed' : 'pick-highlighted')
    } finally {
      keyboard = false
    }
  }
  async function submitBare() {
    snapshot = { ...snapshot, phase: 'adjudicating' }
    const result = await controller.adjudicate(snapshot.draft.trim(), new AbortController().signal,
      { attachments: snapshot.attachmentIds.length })
    assert.equal(result, 'handled', 'unclaimed commands fall through to ordinary chat submission')
    snapshot = { ...snapshot, phase: 'plain' }
  }
  /** Press Enter on a command that carries arguments, following the composer's submit phases. */
  async function submitClaim() {
    const { draft, attachmentIds } = snapshot
    let { claim } = snapshot
    if (!claim) {
      snapshot = { ...snapshot, phase: 'adjudicating' }
      const outcome = await controller.adjudicate(draft.trim(), new AbortController().signal, { attachments: attachmentIds.length })
      claim = outcome?.claim
      assert.ok(claim, 'unclaimed commands fall through to ordinary chat submission')
    }
    snapshot = { ...snapshot, phase: 'submitting', claim }
    const outcome = await claim.submit(draft.trimStart().slice(claim.token.length), actx, [])
    snapshot = { ...snapshot, phase: 'plain', claim: undefined }
    if (outcome.kind === 'success') edit('', attachmentIds)
    // The bundle runs in the jsdom realm. Copy the result for strict comparisons.
    return { ...outcome }
  }
  return { commandUi, inputTriggers, edit, pick, rows, state: input.state, controller, submitBare, submitClaim }
}
