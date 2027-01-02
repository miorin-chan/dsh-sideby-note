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
  bindingContextOf,
  bindingStateKey,
  classifyBinding,
  describeDestination,
  draftStorageForBinding,
  nextBindingActionKey,
  nextComposerBinding,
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

test('resolveDraftBinding defaults to workspace-only (or unassigned) and keeps explicit session links', () => {
  const normalWs = bindingContextOf('ws-1', 's-1')
  assert.deepEqual(resolveDraftBinding({}, normalWs), { level: 'workspace', workspaceId: 'ws-1', sessionId: undefined })
  assert.deepEqual(resolveDraftBinding({ linkedSessionId: '   ' }, normalWs), {
    level: 'workspace', workspaceId: 'ws-1', sessionId: undefined,
  })
  assert.deepEqual(resolveDraftBinding({ linkedSessionId: '' }, normalWs), {
    level: 'workspace', workspaceId: 'ws-1', sessionId: undefined,
  })
  assert.deepEqual(resolveDraftBinding({ linkedSessionId: 's-1' }, normalWs), {
    level: 'session', workspaceId: 'ws-1', sessionId: 's-1',
  })
  assert.deepEqual(resolveDraftBinding({ workspaceId: 'ws-2', linkedSessionId: 's-3' }, normalWs), {
    level: 'session', workspaceId: 'ws-2', sessionId: 's-3',
  })
  assert.deepEqual(resolveDraftBinding({ workspaceId: UNASSIGNED_WORKSPACE }, normalWs), {
    level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined,
  })

  const blankWs = bindingContextOf('ws-1', undefined)
  assert.deepEqual(resolveDraftBinding({}, blankWs), { level: 'workspace', workspaceId: 'ws-1', sessionId: undefined })

  const standalone = bindingContextOf(UNASSIGNED_WORKSPACE, 's-1')
  assert.deepEqual(resolveDraftBinding({}, standalone), { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined })
  assert.deepEqual(resolveDraftBinding({ linkedSessionId: 's-1' }, standalone), {
    level: 'session', workspaceId: UNASSIGNED_WORKSPACE, sessionId: 's-1',
  })

  const pending = bindingContextOf(null, 's-1')
  assert.equal(resolveDraftBinding({}, pending), null)
  assert.deepEqual(resolveDraftBinding({ workspaceId: 'ws-2' }, pending), {
    level: 'workspace', workspaceId: 'ws-2', sessionId: undefined,
  })
})

test('nextComposerBinding cycles across workspace, session, and none across contexts', () => {
  const activeWsCtx = {
    defaultWorkspaceId: 'ws-1',
    pending: false,
    activeSessionId: 's-1',
    sessionWorkspaceId: 'ws-1',
    hasWorkspaces: true,
    isKnownWorkspace: id => id === 'ws-1' || id === 'ws-2',
  }

  // Normal workspace chat: workspace -> session -> none -> workspace.
  const ws = classifyBinding('ws-1')
  const sess = nextComposerBinding(ws, activeWsCtx)
  assert.deepEqual(sess, { level: 'session', workspaceId: 'ws-1', sessionId: 's-1' })
  assert.equal(nextBindingActionKey(sess), 'binding.toSession')
  const none = nextComposerBinding(sess, activeWsCtx)
  assert.deepEqual(none, { level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined })
  assert.equal(nextBindingActionKey(none), 'binding.toNone')
  const backWs = nextComposerBinding(none, activeWsCtx)
  assert.deepEqual(backWs, { level: 'workspace', workspaceId: 'ws-1', sessionId: undefined })
  assert.equal(nextBindingActionKey(backWs), 'binding.toWorkspace')

  // Switching from another selected workspace to session locks workspace to sessionWorkspaceId.
  assert.deepEqual(nextComposerBinding(classifyBinding('ws-2'), activeWsCtx), {
    level: 'session', workspaceId: 'ws-1', sessionId: 's-1',
  })

  // Foreign session draft cycles: old session -> none -> contextual default workspace -> current session.
  const filteredCtx = { ...activeWsCtx, defaultWorkspaceId: 'ws-2', activeSessionId: 's-2' }
  const foreign = classifyBinding('ws-1', 's-old')
  assert.deepEqual(nextComposerBinding(foreign, filteredCtx), {
    level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined,
  })
  assert.deepEqual(nextComposerBinding(classifyBinding(UNASSIGNED_WORKSPACE), filteredCtx), {
    level: 'workspace', workspaceId: 'ws-2', sessionId: undefined,
  })
  assert.deepEqual(nextComposerBinding(classifyBinding('ws-2'), filteredCtx), {
    level: 'session', workspaceId: 'ws-1', sessionId: 's-2',
  })

  // No active session (blank / Global / Archive viewer): workspace <-> none; recalled session -> workspace.
  const noSessionCtx = { ...activeWsCtx, activeSessionId: undefined, sessionWorkspaceId: null }
  assert.deepEqual(nextComposerBinding(ws, noSessionCtx), {
    level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined,
  })
  assert.deepEqual(nextComposerBinding(none, noSessionCtx), {
    level: 'workspace', workspaceId: 'ws-1', sessionId: undefined,
  })
  assert.deepEqual(nextComposerBinding(classifyBinding('ws-2', 's-old'), noSessionCtx), {
    level: 'workspace', workspaceId: 'ws-2', sessionId: undefined,
  })
  // Orphaned recalled session falls back to defaultWorkspaceId.
  assert.deepEqual(nextComposerBinding(classifyBinding('removed', 's-old'), noSessionCtx), {
    level: 'workspace', workspaceId: 'ws-1', sessionId: undefined,
  })

  // Standalone chat with 0 workspaces: none <-> session.
  const standaloneNoWs = {
    defaultWorkspaceId: null,
    pending: false,
    activeSessionId: 's-free',
    sessionWorkspaceId: null,
    hasWorkspaces: false,
  }
  assert.deepEqual(nextComposerBinding(classifyBinding(UNASSIGNED_WORKSPACE), standaloneNoWs), {
    level: 'session', workspaceId: UNASSIGNED_WORKSPACE, sessionId: 's-free',
  })
  assert.deepEqual(nextComposerBinding(classifyBinding(UNASSIGNED_WORKSPACE, 's-free'), standaloneNoWs), {
    level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined,
  })

  // Zero workspaces and no active session: disabled (null).
  const emptyCtx = { ...standaloneNoWs, activeSessionId: undefined }
  assert.equal(nextComposerBinding(classifyBinding(UNASSIGNED_WORKSPACE), emptyCtx), null)
  assert.equal(nextBindingActionKey(null), undefined)

  // Pending catalog returns null.
  assert.equal(nextComposerBinding(ws, { ...activeWsCtx, pending: true }), null)
  assert.equal(nextComposerBinding(null, activeWsCtx), null)
})

test('draftStorageForBinding locks session workspace and writes minimal overrides otherwise', () => {
  const normalWs = bindingContextOf('ws-1', 's-1')
  assert.deepEqual(
    draftStorageForBinding({ level: 'workspace', workspaceId: 'ws-1', sessionId: undefined }, normalWs, false),
    { workspaceId: null, linkedSessionId: 'reset' },
  )
  assert.deepEqual(
    draftStorageForBinding({ level: 'workspace', workspaceId: 'ws-1', sessionId: undefined }, normalWs, true),
    { workspaceId: 'ws-1', linkedSessionId: null },
  )
  // Session-linked drafts always persist workspaceId explicitly so filter changes never drift them.
  assert.deepEqual(
    draftStorageForBinding({ level: 'session', workspaceId: 'ws-1', sessionId: 's-1' }, normalWs, false),
    { workspaceId: 'ws-1', linkedSessionId: 's-1' },
  )
  assert.deepEqual(
    draftStorageForBinding({ level: 'session', workspaceId: 'ws-1', sessionId: 's-1' }, normalWs, true),
    { workspaceId: 'ws-1', linkedSessionId: 's-1' },
  )
  assert.deepEqual(
    draftStorageForBinding({ level: 'workspace', workspaceId: 'ws-2', sessionId: undefined }, normalWs, false),
    { workspaceId: 'ws-2', linkedSessionId: null },
  )
  assert.deepEqual(
    draftStorageForBinding({ level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined }, normalWs, false),
    { workspaceId: UNASSIGNED_WORKSPACE, linkedSessionId: null },
  )

  const blankStandalone = bindingContextOf(UNASSIGNED_WORKSPACE, undefined)
  assert.deepEqual(
    draftStorageForBinding({ level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined }, blankStandalone, false),
    { workspaceId: null, linkedSessionId: 'reset' },
  )
  assert.deepEqual(
    draftStorageForBinding({ level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined }, blankStandalone, true),
    { workspaceId: UNASSIGNED_WORKSPACE, linkedSessionId: null },
  )
})

test('bindingStateKey and describeDestination put session before workspace', () => {
  assert.equal(bindingStateKey('session'), 'binding.session')
  assert.equal(bindingStateKey('workspace'), 'binding.workspace')
  assert.equal(bindingStateKey('none'), 'binding.none')

  const session = classifyBinding('ws-1', 's-1')
  const standaloneSession = classifyBinding(UNASSIGNED_WORKSPACE, 's-1')
  const workspace = classifyBinding('ws-1')
  const none = classifyBinding(UNASSIGNED_WORKSPACE)

  assert.deepEqual(describeDestination(workspace, 'Demo', undefined, key => zh[key]), {
    text: 'Demo',
    label: '仅绑定工作区 · Demo',
  })
  assert.deepEqual(describeDestination(session, 'Demo', '当前会话', key => zh[key]), {
    text: '当前会话 · Demo',
    label: '已绑定会话 · 当前会话 · Demo',
  })
  assert.deepEqual(describeDestination(session, 'Demo', 'Talk 1', key => en[key]), {
    text: 'Talk 1 · Demo',
    label: 'Linked to session · Talk 1 · Demo',
  })
  assert.deepEqual(describeDestination(standaloneSession, undefined, 'Talk 1', key => zh[key]), {
    text: 'Talk 1',
    label: '已绑定会话 · Talk 1',
  })
  assert.deepEqual(describeDestination(none, undefined, undefined, key => zh[key]), {
    text: '未归属',
    label: '未绑定 · 未归属',
  })
  assert.deepEqual(describeDestination(none, undefined, undefined, key => en[key]), {
    text: 'Unassigned',
    label: 'Not linked · Unassigned',
  })
})
