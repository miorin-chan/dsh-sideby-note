import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { loadClientBundle } from '@miorin/dsh-plugin-test-kit'

const require = createRequire(import.meta.url)

function argsAfter(draft, token) {
  const s = draft.trimStart()
  if (s.startsWith(token)) return s.slice(token.length)
  const base = token.trimEnd()
  if (s.startsWith(base)) {
    const rest = s.slice(base.length)
    return /^\s/u.test(rest) ? rest.slice(1) : rest
  }
  return ''
}

/** Run DSH's own trigger detection, menu, key arbitration, and claim submit pipeline.
 * The test supplies the desktop module table, session, and editor transaction. */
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
  const load = id => loadClientBundle(require.resolve(id), { modules }).plugin
  const { InputTriggerController } = load('@deepseek-ai/dsh-client-input-trigger/client')
  const sources = []
  const notices = []
  const inputTriggers = {
    registerSource: source => {
      sources.push(source)
      return () => {
        const index = sources.indexOf(source)
        if (index >= 0) sources.splice(index, 1)
      }
    },
  }
  const sessionId = 'session-1'
  let currentClaim = undefined
  let snapshot = {
    phase: 'plain', draft: '', draftRev: 0, attachmentIds: [], occurrences: [], queue: [], claim: undefined,
  }
  const listeners = new Set<() => void>()
  const publish = next => {
    snapshot = next
    for (const listener of listeners) listener()
  }
  const input = {
    state: {
      getSnapshot: () => snapshot,
      subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
    },
    setDraft: draft => edit(draft),
    notify: (level, text) => { notices.push({ level, text }) },
    submit: () => assert.fail('a slash command must never submit the chat draft'),
  }
  let keyboard = false
  const actx = {
    get: name => name === 'conversation' ? { input: { for: () => input } } : undefined,
    bail: (_, event, request) => {
      if (event === 'slash/input-begin-command') {
        const { claim, span } = request
        if (span.draftRev !== snapshot.draftRev) return false
        if (snapshot.draft.slice(0, span.start).trim() !== '') return false
        const { draft, attachmentIds, occurrences } = snapshot
        const sep = claim.token.slice(claim.token.trimEnd().length)
        const tail = draft.slice(span.end, span.end + 1)
        const insert = sep === '' || tail === sep.charAt(0) ? claim.token.trimEnd() : claim.token
        const commit = () => {
          currentClaim = claim
          const nextDraft = insert + draft.slice(span.end)
          publish({
            ...snapshot,
            draft: nextDraft,
            attachmentIds,
            occurrences,
            phase: 'claimed',
            claim: {
              name: claim.name,
              token: claim.token,
              ...(claim.hint === undefined ? {} : { hint: claim.hint }),
              ...(claim.attachments === true ? { attachments: true } : {}),
            },
            draftRev: snapshot.draftRev + 1,
          })
          controller.track(nextDraft, insert.length, { tier: 'claimed' }, snapshot.draftRev)
        }
        // Lexical commits keyboard edits after the command handler returns.
        if (keyboard) queueMicrotask(commit)
        else commit()
        return true
      }
      assert.equal(event, 'slash/input-consume-token')
      const { guard } = request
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
    const keepClaim = currentClaim !== undefined && draft.startsWith(currentClaim.token.trimEnd())
    if (!keepClaim) currentClaim = undefined
    publish({
      ...snapshot,
      draft,
      attachmentIds,
      occurrences,
      phase: keepClaim ? 'claimed' : 'plain',
      claim: keepClaim ? snapshot.claim : undefined,
      draftRev: snapshot.draftRev + 1,
    })
    controller.track(draft, draft.length, { tier: keepClaim ? 'claimed' : 'plain' }, snapshot.draftRev)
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
  function space() {
    return controller.onSpace()
  }
  async function restoreClaim(token) {
    return controller.resolveClaim(token, new AbortController().signal)
  }
  async function runClaimSubmit(claim, restorePhase, restoreClaimObj) {
    const submitted = snapshot
    publish({
      ...submitted,
      phase: 'submitting',
      claim: {
        name: claim.name,
        token: claim.token,
        ...(claim.hint === undefined ? {} : { hint: claim.hint }),
        ...(claim.attachments === true ? { attachments: true } : {}),
      },
    })
    try {
      const outcome = await claim.submit(argsAfter(submitted.draft, claim.token), actx, [])
      if (outcome.kind === 'success') {
        currentClaim = undefined
        publish({
          ...snapshot,
          draft: '',
          attachmentIds: claim.attachments === true ? [] : snapshot.attachmentIds,
          occurrences: [],
          phase: 'plain',
          claim: undefined,
          draftRev: snapshot.draftRev + 1,
        })
        controller.track('', 0, { tier: 'plain' }, snapshot.draftRev)
        if (outcome.text !== undefined) notices.push({ level: 'info', text: outcome.text })
      } else {
        currentClaim = restoreClaimObj
        publish({
          ...snapshot,
          phase: restorePhase,
          claim: restoreClaimObj ? snapshot.claim : undefined,
        })
        if (outcome.text !== undefined) notices.push({ level: 'error', text: outcome.text })
      }
      return outcome
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      currentClaim = restoreClaimObj
      publish({
        ...snapshot,
        phase: restorePhase,
        claim: restoreClaimObj ? snapshot.claim : undefined,
      })
      notices.push({ level: 'error', text })
      return { kind: 'error', text }
    }
  }
  async function submit() {
    if (snapshot.phase === 'claimed' && currentClaim !== undefined) {
      if (snapshot.attachmentIds.length > 0 && currentClaim.attachments !== true) {
        const text = `${currentClaim.token.trim()} does not accept attachments`
        notices.push({ level: 'error', text })
        return { kind: 'error', text }
      }
      return runClaimSubmit(currentClaim, 'claimed', currentClaim)
    }
    if (snapshot.phase !== 'plain') return { kind: 'error', text: 'busy' }
    const before = snapshot
    publish({ ...before, phase: 'adjudicating' })
    let outcome
    try {
      outcome = await controller.adjudicate(before.draft.trim(), new AbortController().signal, {
        attachments: before.attachmentIds.length,
      })
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      publish({ ...snapshot, phase: 'plain', claim: undefined })
      notices.push({ level: 'error', text })
      return { kind: 'error', text }
    }
    if (outcome !== undefined && outcome !== 'handled' && 'claim' in outcome) {
      return runClaimSubmit(outcome.claim, 'plain', undefined)
    }
    publish({ ...snapshot, phase: 'plain', claim: undefined })
    return outcome === undefined ? 'fallback-chat' : outcome
  }
  return {
    inputTriggers, sources, notices, edit, pick, space, restoreClaim, submit, rows, state: input.state, controller,
  }
}
