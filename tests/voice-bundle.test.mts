import assert from 'node:assert/strict'
import test from 'node:test'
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
  assert.equal(app.document.querySelector('.dsh-an-voiceMic'), null)
  assert.equal(app.document.querySelector('.dsh-an-voiceRow'), null)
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
  const mic = app.document.querySelector('.dsh-an-voiceMic')
  assert.ok(mic, 'the ready Remote must add the microphone')
  await app.act(async () => { mic.click() })
  await app.settle(30)
  const notice = app.document.querySelector('.dsh-an-voiceNoticeText')
  assert.ok(notice, 'an unprepared provider must explain itself in the composer')
  assert.match(notice.textContent, /尚未就绪/)
  const prepare = app.document.querySelector('.dsh-an-voiceAction')
  assert.ok(prepare, 'the setup path must be one click away')
  assert.match(prepare.textContent, /去准备/)
  await app.act(async () => { prepare.click() })
  assert.equal(opened, '@deepseek-ai/dsh-experimental-voice-input-bundle')
  assert.equal(app.document.querySelector('.dsh-an-voiceRow'), null, 'no capture starts before setup')
})
