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

  const blankStandalone = bindingContextOf(UNASSIGNED_WORKSPACE, undefined)
  assert.deepEqual(resolveDraftBinding({}, blankStandalone), {
    level: 'none', workspaceId: UNASSIGNED_WORKSPACE, sessionId: undefined,
  })

  const pending = bindingContextOf(null, 's-1')
  assert.equal(resolveDraftBinding({}, pending), null)
  assert.deepEqual(resolveDraftBinding({ workspaceId: 'ws-2' }, pending), {
    level: 'workspace', workspaceId: 'ws-2', sessionId: undefined,
  })
  assert.deepEqual(resolveDraftBinding({ workspaceId: 'ws-2', linkedSessionId: 's-9' }, pending), {
    level: 'session', workspaceId: 'ws-2', sessionId: 's-9',
  })
})

test('draftStorageForBinding writes minimal overrides and preserves explicit choices', () => {
  const normalWs = bindingContextOf('ws-1', 's-1')
  assert.deepEqual(
    draftStorageForBinding({ level: 'workspace', workspaceId: 'ws-1', sessionId: undefined }, normalWs, false),
    { workspaceId: null, linkedSessionId: 'reset' },
  )
  assert.deepEqual(
    draftStorageForBinding({ level: 'workspace', workspaceId: 'ws-1', sessionId: undefined }, normalWs, true),
    { workspaceId: 'ws-1', linkedSessionId: null },
  )
  assert.deepEqual(
    draftStorageForBinding({ level: 'session', workspaceId: 'ws-1', sessionId: 's-1' }, normalWs, false),
    { workspaceId: null, linkedSessionId: 's-1' },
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
    draftStorageForBinding({ level: 'workspace', workspaceId: 'ws-2', sessionId: undefined }, normalWs, true),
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

test('bindingStateKey and describeDestination format compact pill text and accessible labels', () => {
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
    text: 'Demo · 当前会话',
    label: '已绑定会话 · Demo · 当前会话',
  })
  assert.deepEqual(describeDestination(session, 'Demo', 'Talk 1', key => en[key]), {
    text: 'Demo · Talk 1',
    label: 'Linked to session · Demo · Talk 1',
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
