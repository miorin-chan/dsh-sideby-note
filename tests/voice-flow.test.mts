import assert from 'node:assert/strict'
import test from 'node:test'
import { bootBundle, panelFade } from './testkit/bundle.mts'

/** A browser-shaped capture stub; it keeps the real WAV/state-machine code in the path. */
function installCaptureFakes(window, stopTrack) {
  const track = { stop: stopTrack, addEventListener() {} }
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

async function startDictation(t, { transcribe = speech.transcribe, draft = '', selection, locale, touch = false, catalog = speech.catalog } = {}) {
  const stopTrack = t.mock.fn()
  const app = await bootBundle(t, {
    prepare: window => {
      if (touch) window.matchMedia = () => ({ matches: false })
      installCaptureFakes(window, stopTrack)
    },
    services: { remote: { speech: { catalog, transcribe } }, ...(locale && { locale }) },
  })
  await app.open()
  const textarea = app.document.querySelector('.dsh-an-input')
  const edit = async value => app.act(async () => {
    const setter = Object.getOwnPropertyDescriptor(app.window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(textarea, value)
    textarea.dispatchEvent(new app.window.Event('input', { bubbles: true }))
  })
  if (draft) await edit(draft)
  if (selection) textarea.setSelectionRange(...selection)
  const mic = app.document.querySelector('.dsh-an-voiceMic')
  assert.ok(mic)
  await app.act(async () => { mic.click() })
  await app.settle(40)
  const row = app.document.querySelector('.dsh-an-voiceRow')
  assert.ok(row, 'recording starts after catalog and permission: ' + app.document.querySelector('.dsh-an-add')?.textContent)
  assert.match(row.textContent, /0:0/)
  const stop = row.querySelector('.dsh-an-voiceStop')
  assert.ok(stop)
  const click = async button => {
    await app.act(async () => { button.click() })
    await app.settle()
  }
  const escape = async () => app.act(async () => {
    app.document.activeElement.dispatchEvent(new app.window.KeyboardEvent('keydown', {
      key: 'Escape', bubbles: true, cancelable: true,
    }))
  })
  return { app, textarea, mic, stop, click, edit, escape, stopTrack }
}

function assertIdleDraft(app, textarea, value, caret = value.length) {
  assert.equal(textarea.value, value)
  assert.ok(!app.document.querySelector('.dsh-an-voiceNotice, .dsh-an-voiceRow, .dsh-an-add [role="status"]'), 'no extra voice status after insertion')
  assert.ok(app.document.querySelector('.dsh-an-voiceMic:enabled'))
  assert.ok(app.document.activeElement === textarea, 'focus returns to the draft')
  assert.deepEqual([textarea.selectionStart, textarea.selectionEnd], [caret, caret])
  assert.equal(app.document.querySelectorAll('.dsh-an-text').length, 0, 'the transcript must stay a draft')
  assert.equal(app.document.querySelector('[data-composer-input]').value, '', 'the chat draft stays untouched')
}

async function hidePage(app) {
  await app.act(async () => {
    Object.defineProperty(app.document, 'hidden', { configurable: true, value: true })
    app.document.dispatchEvent(new app.window.Event('visibilitychange'))
    Object.defineProperty(app.document, 'hidden', { configurable: true, value: false })
    app.document.dispatchEvent(new app.window.Event('visibilitychange'))
  })
}

test('insertion is silent, restores the caret and lets the very next Escape close the panel', async t => {
  const { app, textarea, stop, click, escape } = await startDictation(t, { draft: '记得明天。', selection: [2, 4] })
  await click(stop)
  assertIdleDraft(app, textarea, '记得今天下午三点开会。', '记得今天下午三点开会'.length)
  await escape()
  assert.ok(!app.document.querySelector('.dsh-an-popover'))
})

test('editing during capture requires a decision and explicit insertion also finishes silently', async t => {
  const { app, textarea, stop, click, edit } = await startDictation(t)
  await edit('保留')
  await click(stop)
  await hidePage(app)
  assert.equal(textarea.value, '保留')
  const tools = app.document.querySelector('.dsh-an-composerTools')
  assert.match(tools.textContent, /草稿已更改/)
  assert.doesNotMatch(tools.textContent, /\d+ 字/)
  assert.ok(tools.querySelector('.dsh-an-addBtn:disabled'))
  await click(tools.querySelector('.dsh-an-voiceAction'))
  assertIdleDraft(app, textarea, '保留今天下午三点开会')
})

test('overflow retains the draft and the full text until the user chooses truncation', async t => {
  const draft = '甲'.repeat(278)
  const { app, textarea, stop, click } = await startDictation(t, { draft })
  await click(stop)
  assert.equal(textarea.value, draft)
  const tools = app.document.querySelector('.dsh-an-composerTools')
  assert.match(tools.textContent, /超出 6 字/)
  assert.match(tools.textContent, /复制全文/)
  const insert = tools.querySelector('.dsh-an-voiceAction')
  assert.equal(insert.textContent, '截断插入')
  await click(insert)
  assertIdleDraft(app, textarea, draft + '今天')
})

test('when the draft is full, focus goes to Copy and making room re-enables insertion', async t => {
  const draft = '甲'.repeat(280)
  const { app, textarea, stop, click, edit } = await startDictation(t, { draft })
  await click(stop)
  assert.equal(textarea.value, draft)
  assert.ok(app.document.querySelector('.dsh-an-voiceAction:disabled'))
  assert.equal(app.document.activeElement.textContent, '复制全文')
  await edit(draft.slice(0, -2))
  const insert = app.document.querySelector('.dsh-an-voiceAction')
  assert.equal(insert.disabled, false)
  assert.equal(insert.textContent, '截断插入')
  await app.act(async () => {
    textarea.focus()
    textarea.setSelectionRange(0, 6)
    app.document.dispatchEvent(new app.window.Event('selectionchange'))
  })
  assert.equal(insert.textContent, '插入')
  assert.ok(app.document.activeElement === textarea)
  await click(insert)
  assertIdleDraft(app, textarea, '今天下午三点开会' + draft.slice(8), 8)
})

test('insertion on a touch screen does not summon the keyboard', async t => {
  const { app, textarea, stop, click } = await startDictation(t, { touch: true })
  await click(stop)
  assert.equal(textarea.value, '今天下午三点开会')
  assert.ok(app.document.activeElement !== textarea)
  assert.equal(textarea.selectionStart, textarea.value.length)
})

test('closing releases the microphone before the panel finishes fading out', async t => {
  const transcribe = t.mock.fn(speech.transcribe)
  const { app, stopTrack } = await startDictation(t, { transcribe })
  const fade = panelFade(t, app.popover)
  await app.act(async () => app.popover.querySelector('.dsh-an-popClose').click())
  assert.ok(app.popover.isConnected)
  assert.equal(stopTrack.mock.callCount(), 1)
  assert.equal(transcribe.mock.callCount(), 0)
  await app.act(async () => fade.resolve())
  assert.equal(app.popover.isConnected, false)
  await app.dispose()
})

test('losing focus during recording releases the microphone without transcribing', async t => {
  const transcribe = t.mock.fn(speech.transcribe)
  const { app, textarea, stopTrack } = await startDictation(t, { transcribe, draft: '原文' })
  await app.act(async () => { app.window.dispatchEvent(new app.window.Event('blur')) })
  assert.equal(stopTrack.mock.callCount(), 1)
  assert.equal(transcribe.mock.callCount(), 0)
  assert.equal(textarea.value, '原文')
  assert.ok(app.document.querySelector('.dsh-an-voiceMic:enabled'))
})

test('the cloud label is visible before sending audio, and hiding the page cancels recording', async t => {
  const transcribe = t.mock.fn(speech.transcribe)
  const catalog = async () => {
    const value = await speech.catalog()
    value.value.providers[0].location = 'cloud'
    return value
  }
  const { app, stopTrack } = await startDictation(t, {
    catalog, transcribe, locale: { bind: ns => key => ns === 'voice-input' ? `native-${key}` : key },
  })
  assert.match(app.document.querySelector('.dsh-an-voiceRow').textContent, /native-dictateCloud/)
  await hidePage(app)
  assert.equal(stopTrack.mock.callCount(), 1)
  assert.equal(transcribe.mock.callCount(), 0)
  assert.ok(app.document.querySelector('.dsh-an-voiceMic:enabled'))
})

test('empty speech keeps the draft and uses bundled labels when the host voice dictionary is absent', async t => {
  const { app, textarea, stop, click } = await startDictation(t, {
    draft: '原文',
    locale: {
      getSnapshot: () => ({ active: 'zh' }),
      bind(ns) {
        if (ns === 'voice-input') throw new Error('no voice dictionary')
        return key => key
      },
    },
    transcribe: async () => ({ ok: true, value: { text: '   ' } }),
  })
  await click(stop)
  assert.equal(textarea.value, '原文')
  assert.match(app.document.querySelector('.dsh-an-composerTools').textContent, /没有听清/)
  assert.ok(app.document.querySelector('.dsh-an-voiceAction:enabled'))
})

test('a failed transcription can retry the same audio in the toolbar without a success banner', async t => {
  const attempts = []
  const { app, textarea, stop, click } = await startDictation(t, {
    transcribe: async request => {
      attempts.push(request.audioBase64)
      if (attempts.length === 1) return { ok: false, error: { message: 'offline' } }
      return speech.transcribe(request)
    },
  })
  await click(stop)
  await hidePage(app)
  assert.equal(textarea.value, '')
  const tools = app.document.querySelector('.dsh-an-composerTools')
  assert.match(tools.textContent, /转写失败/)
  assert.equal(tools.querySelector('.dsh-an-voiceCancel').getAttribute('aria-label'), '丢弃录音')
  await click(tools.querySelector('.dsh-an-voiceAction'))
  assert.equal(attempts.length, 2)
  assert.equal(attempts[0], attempts[1])
  assertIdleDraft(app, textarea, '今天下午三点开会')
})

test('native voice controls and labels stay in the toolbar and Escape rejects a late transcript', async t => {
  const late = Promise.withResolvers()
  let signal
  const { app, textarea, mic, stop, click, escape } = await startDictation(t, {
    draft: '原文',
    locale: { bind: ns => key => ns === 'voice-input' ? `native-${key}` : key },
    transcribe: (_request, abort) => { signal = abort; return late.promise },
  })
  assert.equal(mic.getAttribute('data-test-button'), 'sm')
  assert.equal(mic.getAttribute('aria-label'), 'native-start')
  assert.ok(mic.querySelector('[data-test-icon="mic"]'))
  assert.equal(stop.getAttribute('aria-label'), 'native-stop')
  assert.ok(app.document.activeElement === stop)
  await click(stop)
  const tools = app.document.querySelector('.dsh-an-composerTools')
  assert.ok(tools.querySelector('[data-test-dot="ongoing"]'))
  assert.equal(tools.querySelector('[role="status"]').textContent, 'native-transcribingShort')
  await escape()
  assert.equal(signal.aborted, true)
  await app.act(async () => { late.resolve({ ok: true, value: { text: '迟到' } }) })
  await app.settle()
  assert.equal(textarea.value, '原文')
  assert.ok(app.document.activeElement === tools.querySelector('.dsh-an-voiceMic'))
  assert.ok(app.document.querySelector('.dsh-an-popover'))
})
