import assert from 'node:assert/strict'
import test from 'node:test'
import { bootBundle } from './testkit/bundle.mts'

/** A browser-shaped capture stub; it keeps the real WAV/state-machine code in the path. */
function installCaptureFakes(window) {
  const track = { stop() {}, addEventListener() {} }
  const devices = { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) }
  for (const scope of [globalThis, window]) {
    Object.defineProperty(scope.navigator, 'mediaDevices', { configurable: true, value: devices })
  }
  class FakeMediaRecorder {
    state = 'inactive'
    mimeType = 'audio/webm'
    listeners = new Map()
    constructor() {}
    addEventListener(type, listener) {
      const list = this.listeners.get(type) ?? []
      list.push(listener)
      this.listeners.set(type, list)
    }
    dispatch(type, event = {}) {
      for (const listener of this.listeners.get(type) ?? []) listener(event)
    }
    start() { this.state = 'recording' }
    stop() {
      this.state = 'inactive'
      this.dispatch('dataavailable', { data: new Blob([new Uint8Array(32000)], { type: 'audio/webm' }) })
      this.dispatch('stop')
    }
  }
  class FakeAudioContext {
    destination = {}
    resume() { return Promise.resolve() }
    close() { return Promise.resolve() }
    createAnalyser() { return { fftSize: 0, connect() {}, getFloatTimeDomainData() {} } }
    createMediaStreamSource() { return { connect() {} } }
    createGain() { return { gain: { value: 0 }, connect() {} } }
    decodeAudioData(data, done) { done({ duration: 1, getChannelData: () => new Float32Array(16000) }) }
  }
  class FakeOfflineAudioContext {
    destination = {}
    createBufferSource() { return { buffer: null, connect() {}, start() {} } }
    startRendering() { return Promise.resolve({ getChannelData: () => new Float32Array(16000) }) }
  }
  for (const scope of [globalThis, window]) {
    scope.MediaRecorder = FakeMediaRecorder
    scope.AudioContext = FakeAudioContext
    scope.OfflineAudioContext = FakeOfflineAudioContext
  }
}

const speech = {
  catalog: async () => ({
    ok: true,
    value: {
      providers: [{
        id: 'sensevoice-local', name: 'SenseVoice', location: 'host-local', languages: ['zh', 'en'],
        preparation: { phase: 'ready' },
      }],
      selection: { providerId: 'sensevoice-local', language: 'zh' },
      maxAudioBytes: 4 * 1024 * 1024,
      maxDurationSeconds: 120,
    },
  }),
  transcribe: async request => ({
    ok: true,
    value: { text: request.audioBase64 ? '今天下午三点开会' : '', audioSeconds: 1, inferenceSeconds: 0.1 },
  }),
}

test('record, stop and insert a transcript into the draft without saving it', async t => {
  const app = await bootBundle(t, {
    prepare: installCaptureFakes,
    services: { remote: { speech } },
  })
  await app.open()
  const mic = app.document.querySelector('.dsh-an-voiceMic')
  assert.ok(mic)
  await app.act(async () => { mic.click() })
  await app.settle(40)
  const row = app.document.querySelector('.dsh-an-voiceRow')
  assert.ok(row, 'recording starts after catalog and permission: ' + app.document.querySelector('.dsh-an-add')?.textContent)
  assert.match(row.textContent, /0:0/)
  const stop = row.querySelector('.dsh-an-voiceStop')
  assert.ok(stop)
  await app.act(async () => { stop.click() })
  await app.settle(80)
  const textarea = app.document.querySelector('.dsh-an-input')
  assert.ok(textarea)
  assert.equal(textarea.value, '今天下午三点开会')
  const notice = app.document.querySelector('.dsh-an-voiceNoticeText')
  assert.ok(notice)
  assert.match(notice.textContent, /已插入/)
  // The transcript is a draft, not a saved note.
  assert.equal(app.document.querySelectorAll('.dsh-an-text').length, 0, 'the transcript must stay a draft')
})
