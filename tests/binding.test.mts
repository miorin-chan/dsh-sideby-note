import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { extname } from 'node:path'
import test from 'node:test'

const clientSource = new URL('../src/client/', import.meta.url).href
const resolver = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(clientSource) && /^\.{1,2}\//.test(specifier) && !extname(specifier)) {
      return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})
const {
  bindingActionKey,
  bindingContextOf,
  classifyBinding,
  describeComposerBinding,
  draftStorageForBinding,
  nextBinding,
  resolveDraftBinding,
} = await import('../src/client/domain/binding.ts')
const { UNASSIGNED_WORKSPACE } = await import('../src/client/scope.ts')
const { zh } = await import('../src/client/i18n/panel/zh.ts')
const { en } = await import('../src/client/i18n/panel/en.ts')
resolver.deregister()

test('classifyBinding normalizes workspace ownership and optional session links', () => {
  assert.deepEqual(classifyBinding('ws-1', 's-1'), { level: 'session', workspaceId: 'ws-1', sessionId: 's-1' })
  assert.deepEqual(classifyBinding(UNASSIGNED_WORKSPACE, 's-1'), {
    level: 'session', workspaceId: UNASSIGNED_WORKSPACE, sessionId: 's-1',
  })
  assert.deepEqual(classifyBinding('ws-1', undefined), { level: 'workspace', workspaceId: 'ws-1', sessionId: undefined })
  assert.deepEqual(classifyBinding('ws-1', '   '), { level: 'workspace', workspaceId: 'ws-1', sessionId: undefined })
  assert.deepEqual(classifyBinding(UNASSIGNED_WORKSPACE, null), {
    level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined,
  })
  assert.deepEqual(classifyBinding('', undefined), {
    level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined,
  })
})

test('nextBinding cycles session -> workspace -> none -> session across all contexts', () => {
  // Normal workspace session: full 3-state cycle.
  const normalWs = bindingContextOf('ws-1', 's-1')
  const step0 = resolveDraftBinding({}, normalWs)!
  assert.deepEqual(step0, { level: 'session', workspaceId: 'ws-1', sessionId: 's-1' })
  const step1 = nextBinding(step0, normalWs)!
  assert.deepEqual(step1, { level: 'workspace', workspaceId: 'ws-1', sessionId: undefined })
  const step2 = nextBinding(step1, normalWs)!
  assert.deepEqual(step2, { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined })
  const step3 = nextBinding(step2, normalWs)!
  assert.deepEqual(step3, step0)

  // Blank workspace session: skips session, cycles workspace <-> none; still steps down existing session links.
  const blankWs = bindingContextOf('ws-1', undefined)
  const blankStart = resolveDraftBinding({}, blankWs)!
  assert.deepEqual(blankStart, { level: 'workspace', workspaceId: 'ws-1', sessionId: undefined })
  const blankNone = nextBinding(blankStart, blankWs)!
  assert.deepEqual(blankNone, { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined })
  assert.deepEqual(nextBinding(blankNone, blankWs), blankStart)
  assert.deepEqual(
    nextBinding({ level: 'session', workspaceId: 'ws-1', sessionId: 's-old' }, blankWs),
    { level: 'workspace', workspaceId: 'ws-1', sessionId: undefined },
  )

  // Normal standalone session: skips workspace, cycles session <-> none.
  const standalone = bindingContextOf(UNASSIGNED_WORKSPACE, 's-1')
  const standaloneStart = resolveDraftBinding({}, standalone)!
  assert.deepEqual(standaloneStart, { level: 'session', workspaceId: UNASSIGNED_WORKSPACE, sessionId: 's-1' })
  const standaloneNone = nextBinding(standaloneStart, standalone)!
  assert.deepEqual(standaloneNone, { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined })
  assert.deepEqual(nextBinding(standaloneNone, standalone), standaloneStart)

  // Blank standalone session: none cannot advance, existing links can still step down to none.
  const blankStandalone = bindingContextOf(UNASSIGNED_WORKSPACE, undefined)
  const none = resolveDraftBinding({}, blankStandalone)!
  assert.deepEqual(none, { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined })
  assert.equal(nextBinding(none, blankStandalone), null)
  const foreignSession = classifyBinding('ws-2', 's-other')
  const foreignWs = nextBinding(foreignSession, blankStandalone)!
  assert.deepEqual(foreignWs, { level: 'workspace', workspaceId: 'ws-2', sessionId: undefined })
  assert.deepEqual(nextBinding(foreignWs, blankStandalone), none)

  // Pending workspace catalog: cannot bind up from none, can still step down from existing bindings.
  const pending = bindingContextOf(null, 's-1')
  assert.equal(resolveDraftBinding({}, pending), null)
  assert.equal(nextBinding(none, pending), null)
  assert.deepEqual(nextBinding(foreignSession, pending), foreignWs)
  assert.deepEqual(nextBinding(foreignWs, pending), none)
})

test('foreign workspace notes preserve their workspace before cycling to the active context', () => {
  const ctx = bindingContextOf('ws-1', 's-1')
  assert.equal(resolveDraftBinding({ workspaceId: 'ws-2' }, ctx)?.level, 'workspace')
  assert.equal(resolveDraftBinding({ workspaceId: 'ws-1' }, ctx)?.sessionId, 's-1')
  const foreign = classifyBinding('ws-2', 's-3')
  const wsOnly = nextBinding(foreign, ctx)!
  assert.deepEqual(wsOnly, { level: 'workspace', workspaceId: 'ws-2', sessionId: undefined })
  const unlinked = nextBinding(wsOnly, ctx)!
  assert.deepEqual(unlinked, { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined })
  const rebound = nextBinding(unlinked, ctx)!
  assert.deepEqual(rebound, { level: 'session', workspaceId: 'ws-1', sessionId: 's-1' })
})

test('draftStorageForBinding writes minimal overrides and preserves defaults cleanly', () => {
  const normalWs = bindingContextOf('ws-1', 's-1')
  assert.deepEqual(
    draftStorageForBinding({ level: 'workspace', workspaceId: 'ws-1', sessionId: undefined }, normalWs, false),
    { workspaceId: null, linkedSessionId: null },
  )
  assert.deepEqual(
    draftStorageForBinding({ level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined }, normalWs, false),
    { workspaceId: UNASSIGNED_WORKSPACE, linkedSessionId: null },
  )
  assert.deepEqual(
    draftStorageForBinding({ level: 'session', workspaceId: 'ws-1', sessionId: 's-1' }, normalWs, false),
    { workspaceId: null, linkedSessionId: 'reset' },
  )
  assert.deepEqual(
    draftStorageForBinding({ level: 'session', workspaceId: 'ws-1', sessionId: 's-1' }, normalWs, true),
    { workspaceId: 'ws-1', linkedSessionId: 's-1' },
  )
  // Foreign workspace override stays preserved when stepping down from session to workspace.
  assert.deepEqual(
    draftStorageForBinding({ level: 'workspace', workspaceId: 'ws-2', sessionId: undefined }, normalWs, true),
    { workspaceId: 'ws-2', linkedSessionId: null },
  )

  // Empty draft in blank workspace resets cleanly back to default so first turn can auto-upgrade.
  const blankWs = bindingContextOf('ws-1', undefined)
  assert.deepEqual(
    draftStorageForBinding({ level: 'workspace', workspaceId: 'ws-1', sessionId: undefined }, blankWs, false),
    { workspaceId: null, linkedSessionId: 'reset' },
  )
  assert.deepEqual(
    draftStorageForBinding({ level: 'workspace', workspaceId: 'ws-1', sessionId: undefined }, blankWs, true),
    { workspaceId: 'ws-1', linkedSessionId: null },
  )
})

test('binding action keys and composer copy reflect current state and next step', () => {
  const session = classifyBinding('ws-1', 's-1')
  const workspace = classifyBinding('ws-1')
  const none = classifyBinding(UNASSIGNED_WORKSPACE)

  assert.equal(bindingActionKey(session, workspace), 'binding.toWorkspaceOnly')
  assert.equal(bindingActionKey(workspace, none), 'binding.toNone')
  assert.equal(bindingActionKey(none, session), 'binding.toSession')
  assert.equal(bindingActionKey(none, workspace), 'binding.toWorkspace')

  assert.deepEqual(describeComposerBinding(session, workspace, 'Talk 1', key => zh[key]), {
    label: '已绑定会话 · Talk 1',
    actionLabel: '改为仅绑定工作区',
    tooltip: '已绑定会话 · Talk 1 · 改为仅绑定工作区',
  })
  assert.deepEqual(describeComposerBinding(workspace, none, 'Demo', key => en[key]), {
    label: 'Workspace only · Demo',
    actionLabel: 'Unlink',
    tooltip: 'Workspace only · Demo · Unlink',
  })
  assert.deepEqual(describeComposerBinding(none, null, undefined, key => zh[key]), {
    label: '未绑定',
    actionLabel: undefined,
    tooltip: '未绑定',
  })
})
