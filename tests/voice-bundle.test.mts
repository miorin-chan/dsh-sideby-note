import assert from 'node:assert/strict'
import test from 'node:test'
import { Context, Service } from '@deepseek-ai/cordis'
import { bootBundle } from './testkit/bundle.mts'

const CATALOG = {
  providers: [{
    id: 'sensevoice-local',
    name: 'SenseVoice',
    location: 'host-local',
    languages: ['zh', 'en'],
    preparation: { phase: 'unprepared' },
  }],
  selection: { providerId: 'sensevoice-local', language: 'zh' },
  maxAudioBytes: 4 * 1024 * 1024,
  maxDurationSeconds: 120,
}

test('voice entry is absent until the speech Remote is mounted', async t => {
  const app = await bootBundle(t)
  await app.open()
  assert.equal(app.document.querySelector('[data-voice-action="start"]'), null)
  assert.equal(app.document.querySelector('[data-voice-activity]'), null)
})

test('the mounted speech Remote adds the mic and explains an unprepared provider', async t => {
  let opened = ''
  const speech = {
    catalog: async () => ({ ok: true, value: CATALOG }),
    transcribe: async () => ({ ok: false, error: { message: 'not used in this test' } }),
  }
  const app = await bootBundle(t, {
    services: {
      remote: { speech },
      pluginNavigation: { openBundle: id => { opened = id } },
    },
  })
  await app.open()
  const mic = app.document.querySelector('[data-voice-action="start"]')
  assert.ok(mic, 'the ready Remote must add the microphone')
  await app.act(async () => { mic.click() })
  await app.settle(30)
  const notice = app.document.querySelector('[data-voice-activity="notice"] [role="status"]')
  assert.ok(notice, 'an unprepared provider must explain itself in the composer')
  assert.match(notice.textContent, /尚未就绪/)
  const prepare = app.document.querySelector('[data-voice-action="settings"]')
  assert.ok(prepare, 'the setup path must be one click away')
  assert.match(prepare.textContent, /语音设置/)
  await app.act(async () => { prepare.click() })
  assert.equal(opened, '@deepseek-ai/dsh-experimental-voice-input-bundle')
  assert.equal(app.document.querySelector('[data-voice-activity]'), null, 'no capture starts before setup')
})

test('real Cordis Context mounts and withdraws remote.speech without uninjected remote property access', async t => {
  const root = new Context()
  let observedGuard = false
  root.plugin({
    name: 'guard-prober',
    inject: ['slots'],
    apply(ctx) {
      ctx.inject(['remote:speech'], scope => {
        assert.throws(
          () => (scope as unknown as { remote?: unknown }).remote,
          /cannot get property "remote" without inject/,
        )
        observedGuard = true
      })
    },
  })

  const app = await bootBundle(t, { cordisRoot: root })
  await app.open()
  assert.equal(app.document.querySelector('[data-voice-action="start"]'), null, 'no mic before remote.speech mounts')

  // 1. Standalone remote.speech without a parent `remote` service (where `scope.get("remote")` is undefined).
  class StandaloneSpeechService extends Service {
    constructor(ctx: Context) {
      super(ctx, 'remote:speech')
    }
    catalog() {
      return Promise.resolve({ ok: true as const, value: CATALOG })
    }
    transcribe() {
      return Promise.resolve({ ok: false as const, error: { message: 'unused' } })
    }
  }

  let standaloneFiber!: ReturnType<Context['plugin']>
  await app.act(async () => {
    standaloneFiber = root.plugin(StandaloneSpeechService)
    await standaloneFiber
  })
  assert.equal(observedGuard, true)
  assert.ok(app.document.querySelector('[data-voice-action="start"]'), 'standalone remote.speech renders microphone')

  await app.act(async () => {
    await standaloneFiber.dispose()
  })
  assert.equal(app.document.querySelector('[data-voice-action="start"]'), null, 'disposing remote.speech removes microphone')

  // 2. Full DSH gateway shape (`remote` + `remote.speech` + `pluginNavigation`) on real Cordis Context.
  let openedBundle = ''
  class GatewayRemoteService extends Service {
    constructor(ctx: Context) {
      super(ctx, 'remote')
    }
  }
  let gatewayFiber!: ReturnType<Context['plugin']>
  let navFiber!: ReturnType<Context['plugin']>
  await app.act(async () => {
    gatewayFiber = root.plugin({
      name: 'fake-api-gateway',
      apply(ctx) {
        new GatewayRemoteService(ctx)
        ctx.plugin(StandaloneSpeechService)
      },
    })
    navFiber = root.plugin({
      name: 'fake-plugin-nav',
      apply(ctx) {
        ctx.provide('pluginNavigation', {
          openBundle(pkg: string) { openedBundle = pkg },
        })
      },
    })
    await Promise.all([gatewayFiber, navFiber])
  })

  const mic = app.document.querySelector('[data-voice-action="start"]') as HTMLButtonElement | null
  assert.ok(mic, 'gateway remote.speech renders microphone')
  await app.act(async () => { mic.click() })
  await app.settle(30)
  const prepare = app.document.querySelector('[data-voice-action="settings"]') as HTMLButtonElement | null
  assert.ok(prepare)
  await app.act(async () => { prepare.click() })
  assert.equal(openedBundle, '@deepseek-ai/dsh-experimental-voice-input-bundle')

  await app.act(async () => {
    await Promise.all([gatewayFiber.dispose(), navFiber.dispose()])
  })
  assert.equal(app.document.querySelector('[data-voice-action="start"]'), null)
})

test('disposing remote.speech removes only the microphone and keeps active selection review', async t => {
  const root = new Context()
  root.on('miorin/dictation-refine/plan' as never, (async () => ({
    model: 'Rules',
    refine: async () => ({ status: 'polished' as const, text: 'API' }),
  })) as never)
  const app = await bootBundle(t, { cordisRoot: root })
  await app.open()
  class LiveSpeechService extends Service {
    constructor(ctx: Context) { super(ctx, 'remote:speech') }
    catalog() { return Promise.resolve({ ok: true as const, value: CATALOG }) }
    transcribe() { return Promise.resolve({ ok: false as const, error: { message: 'unused' } }) }
  }
  let speechFiber!: ReturnType<Context['plugin']>
  await app.act(async () => {
    speechFiber = root.plugin(LiveSpeechService)
    await speechFiber
  })
  assert.ok(app.document.querySelector('[data-voice-action="start"]'))

  const textarea = app.document.querySelector('.dsh-an-input') as HTMLTextAreaElement
  await app.act(async () => {
    const setter = Object.getOwnPropertyDescriptor(app.window.HTMLTextAreaElement.prototype, 'value')!.set!
    setter.call(textarea, '查看 A P I。')
    textarea.dispatchEvent(new app.window.Event('input', { bubbles: true }))
  })
  await app.act(async () => {
    textarea.focus()
    textarea.setSelectionRange(3, 8)
    app.document.dispatchEvent(new app.window.Event('selectionchange'))
  })
  await app.settle()
  const selectBtn = app.document.querySelector('[data-voice-action="selection"]') as HTMLButtonElement | null
  assert.ok(selectBtn)
  await app.act(async () => { selectBtn.click() })
  await app.settle()
  assert.equal(textarea.value, '查看 API。')
  assert.ok(app.document.querySelector('[data-voice-review]'))

  await app.act(async () => { await speechFiber.dispose() })
  assert.ok(!app.document.querySelector('[data-voice-action="start"]'), 'microphone disappears')
  assert.ok(app.document.querySelector('[data-voice-review]'), 'in-place review stays open')
  const undo = app.document.querySelector('[data-voice-action="undo"]') as HTMLButtonElement | null
  assert.ok(undo)
  await app.act(async () => { undo.click() })
  assert.equal(textarea.value, '查看 A P I。')
})
