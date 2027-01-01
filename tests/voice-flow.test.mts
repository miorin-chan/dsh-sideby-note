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

async function startDictation(t, { transcribe = speech.transcribe, draft = '', selection, locale, touch = false, catalog = speech.catalog, plan, postProcess, props, services = {} } = {}) {
  const stopTrack = t.mock.fn()
  const app = await bootBundle(t, {
    props,
    serial: (event, ...args) =>
      event === 'miorin/dictation-refine/post-process' ? postProcess?.(...args) : plan?.(event, ...args),
    prepare: window => {
      if (touch) window.matchMedia = () => ({ matches: false })
      installCaptureFakes(window, stopTrack)
    },
    services: { remote: { speech: { catalog, transcribe } }, ...(locale && { locale }), ...services },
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
  const mic = app.document.querySelector('[data-voice-action="start"]')
  assert.ok(mic)
  await app.act(async () => { mic.click() })
  await app.settle(40)
  const row = app.document.querySelector('[data-voice-activity]')
  assert.ok(row, 'recording starts after catalog and permission: ' + app.document.querySelector('.dsh-an-add')?.textContent)
  assert.match(row.textContent, /0:0/)
  const stop = row.querySelector('[data-voice-action="stop"]')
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
  assert.ok(!app.document.querySelector('[data-voice-activity]'), 'no extra voice status after insertion')
  assert.ok(app.document.querySelector('[data-voice-action="start"]:enabled'))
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
  assert.equal(refinement(app), null)
  await escape()
  assert.ok(!app.document.querySelector('.dsh-an-popover'))
})

const refinement = app => app.document.querySelector('.dsh-an-composerTools > [data-voice-action]:not([data-voice-action="start"])')
const voiceButton = (app, action) => app.document.querySelector(`.dsh-an-composerTools > [data-voice-action="${action}"]`)
const review = app => app.document.querySelector('.dsh-an-add > [data-voice-review]')
const tomorrow = async () => ({ ok: true, value: { text: '明天' } })
const planFor = (refine, automatic = false, extra = {}) => async event => {
  if (event === 'miorin/dictation-refine/post-process') return undefined
  assert.equal(event, 'miorin/dictation-refine/plan')
  return { model: 'Local', automatic, ...extra, refine }
}

test('manual retry and the in-place comparison only replace the dictated selection', async t => {
  const transcribe = t.mock.fn(tomorrow)
  const requests = []
  const plan = planFor(async (text, signal, trigger) => {
    requests.push([text, trigger])
    if (requests.length === 1) return { status: 'timeout' }
    return { status: 'polished', text: '今天下午', items: [{ before: '明天', after: '今天' }], termCount: 2 }
  }, false, { termsEnabled: true })
  const { app, textarea, stop, click, edit } = await startDictation(t, {
    draft: '记得稍后开会', selection: [2, 4], transcribe, plan,
  })
  await click(stop)
  assertIdleDraft(app, textarea, '记得明天开会', 4)
  const button = refinement(app)
  assert.match(button.getAttribute('aria-label'), /润色本次听写 · Local · 参考个人术语/)
  assert.deepEqual(requests, [])
  await click(button)
  assert.equal(button.getAttribute('data-voice-action'), 'timeout')
  assert.match(button.getAttribute('aria-label'), /润色超时，已保留原文/)
  assert.equal(textarea.value, '记得明天开会')
  await click(button)
  assertIdleDraft(app, textarea, '记得今天下午开会', 6)
  // The comparison opens over the text itself and always shows the draft.
  const compared = () => [...review(app).querySelectorAll('[data-voice-edit]')]
    .map(e => [e.textContent, e.getAttribute('aria-label'), e.getAttribute('aria-pressed')])
  assert.equal(review(app).textContent, textarea.value)
  assert.equal(textarea.style.opacity, '0')
  assert.deepEqual(compared(), [['今天下午', '原文 明天 · 润色后 今天下午', 'true']])
  // Each word switches in place without another request.
  await click(review(app).querySelector('[data-voice-edit]'))
  assert.equal(textarea.value, '记得明天开会')
  assert.deepEqual(compared(), [['明天', '原文 明天 · 润色后 今天下午', 'false']])
  await click(voiceButton(app, 'redo'))
  assertIdleDraft(app, textarea, '记得今天下午开会', 6)
  await click(voiceButton(app, 'undo'))
  assertIdleDraft(app, textarea, '记得明天开会', 4)
  await click(voiceButton(app, 'redo'))
  // Done returns the text field. Only the comparison stays offered, with the warning on it.
  await click(voiceButton(app, 'done'))
  assert.equal(review(app), null)
  assert.equal(textarea.style.opacity, '')
  assert.equal(voiceButton(app, 'undo'), null)
  const compare = voiceButton(app, 'compare')
  assert.match(compare.getAttribute('aria-label'), /对照原文 · Local · 术语 2 · 请核对这些变化.*明天.*今天/)
  assert.ok(compare.querySelector('[data-voice-warning]'))
  await click(compare)
  assert.ok(review(app))
  assert.equal(transcribe.mock.callCount(), 1)
  assert.deepEqual(requests, Array(2).fill(['明天', 'manual']))
  await edit('手动改写')
  assert.equal(refinement(app), null)
})

test('dictation, refinement and glossary review take turns using the note editor', async t => {
  const pending = Promise.withResolvers()
  const glossaryService = {
    subscribe: () => () => {},
    match({ text }) {
      const start = text.indexOf('提醒')
      if (start < 0) return undefined
      return {
        version: 'v1',
        label: '术语校对',
        patches: [{ start, end: start + 2, to: '记得', preselect: true, source: 'global' }],
        sourceTitle: s => `术语校对 · ${s}`,
      }
    },
  }
  const { app, stop, click } = await startDictation(t, {
    draft: '提醒', transcribe: tomorrow, plan: planFor(() => pending.promise),
    services: { miorinDraftGlossary: glossaryService },
  })
  assert.ok(!voiceButton(app, 'glossary'), 'recording hides the proactive glossary trigger')
  await click(stop)
  await app.settle(220)
  assert.ok(voiceButton(app, 'glossary') && voiceButton(app, 'refine'), 'glossary and manual refinement coexist after stopping')
  await click(voiceButton(app, 'refine'))
  assert.ok(!voiceButton(app, 'glossary'), 'a pending refinement hides the glossary trigger')
  await app.act(async () => { pending.resolve({ status: 'polished', text: '今天' }) })
  assert.ok(review(app))
  assert.ok(!voiceButton(app, 'glossary'), 'open review hides the glossary trigger')
  await click(voiceButton(app, 'done'))
  await app.settle(220)
  assert.ok(voiceButton(app, 'glossary') && voiceButton(app, 'compare') && voiceButton(app, 'start'))
  await click(voiceButton(app, 'glossary'))
  assert.ok(review(app))
  assert.equal(review(app).querySelectorAll('[data-voice-edit]').length, 2)
})

test('selecting draft text offers to refine it without a dictation', async t => {
  const requests = []
  const plan = t.mock.fn(planFor(async (text, signal, trigger) => {
    requests.push([text, trigger])
    return { status: 'polished', text: '明早' }
  }))
  const { app, textarea, click, edit, escape } = await startDictation(t, { plan })
  await escape()
  await edit('记得嗯明天早上开会')
  const select = async (start, end) => {
    await app.act(async () => {
      textarea.focus()
      textarea.setSelectionRange(start, end)
      app.document.dispatchEvent(new app.window.Event('selectionchange'))
    })
    await app.settle()
  }
  assert.equal(refinement(app), null)
  await select(2, 7)
  assert.equal(refinement(app).getAttribute('data-voice-action'), 'selection')
  assert.match(refinement(app).getAttribute('aria-label'), /润色选中文字 · Local/)
  await select(2, 2)
  assert.equal(refinement(app), null)
  await select(2, 7)
  assert.deepEqual(requests, [])
  await click(refinement(app))
  assertIdleDraft(app, textarea, '记得明早开会', 4)
  assert.deepEqual(requests, [['嗯明天早上', 'manual']])
  await click(voiceButton(app, 'undo'))
  assert.equal(textarea.value, '记得嗯明天早上开会')
  // Escape closes the comparison first and leaves the editor open.
  textarea.focus()
  await escape()
  assert.equal(review(app), null)
  assert.ok(textarea.isConnected)
})

test('auto refinement runs before conflict confirmation and remains undoable after prepending text', async t => {
  const refine = t.mock.fn(async () => ({ status: 'polished', text: '下午三点开会', termCount: 0 }))
  const plan = t.mock.fn(planFor(refine, true))
  const { app, textarea, stop, click, edit } = await startDictation(t, { plan })
  await edit('提醒')
  await click(stop)
  assert.equal(plan.mock.callCount(), 1)
  assert.equal(refine.mock.callCount(), 1)
  await click(app.document.querySelector('[data-voice-action="insert"]'))
  assert.equal(textarea.value, '提醒下午三点开会')
  await edit('明天提醒下午三点开会')
  assert.equal(review(app), null)
  await click(voiceButton(app, 'compare'))
  await click(voiceButton(app, 'undo'))
  assert.equal(textarea.value, '明天提醒今天下午三点开会')
  assert.equal(plan.mock.callCount(), 1)
  assert.equal(refine.mock.callCount(), 1)
  const [text, , trigger] = refine.mock.calls[0].arguments
  assert.deepEqual([text, trigger], ['今天下午三点开会', 'auto'])
})

test('auto refinement keeps full original on Escape or keep button and reports an unchanged result', async t => {
  const pending = Promise.withResolvers()
  const refine = t.mock.fn((_text, _signal, trigger) =>
    trigger === 'auto' ? pending.promise : Promise.resolve({ status: 'unchanged', termCount: 1 }))
  const { app, textarea, stop, click, escape } = await startDictation(t, {
    transcribe: tomorrow, plan: planFor(refine, true),
  })
  await app.act(async () => { stop.click() })
  await app.settle()
  const row = app.document.querySelector('[data-voice-activity="refining"]')
  assert.ok(row)
  assert.match(row.textContent, /正在润色 · Local/)
  assert.equal(row.querySelector('[data-voice-action="keep"]')?.textContent, '保留原文')
  assert.equal(textarea.value, '')
  await escape()
  await app.settle()
  assertIdleDraft(app, textarea, '明天')
  const button = refinement(app)
  assert.equal(button.getAttribute('data-voice-action'), 'refine')
  await click(button)
  assert.equal(button.getAttribute('data-voice-action'), 'unchanged')
  assert.match(button.getAttribute('aria-label'), /原文未改动 · Local · 术语 1/)
  await click(button)
  assert.equal(refine.mock.callCount(), 2)
  assert.ok((app.document.querySelector('.dsh-an-composerTools [role="dialog"]')) == null)
})

test('dictation past the budget inserts in full, attaches refinement, and asks only on submit', async t => {
  const draft = '甲'.repeat(280)
  const plan = t.mock.fn(planFor(async text => ({ status: 'polished', text }), false))
  const { app, textarea, stop, click } = await startDictation(t, { transcribe: tomorrow, draft, plan })
  await click(stop)
  assertIdleDraft(app, textarea, draft + '明天')
  assert.equal(refinement(app)?.getAttribute('data-voice-action'), 'refine')
  await click(app.document.querySelector('.dsh-an-addBtn'))
  assert.equal(app.document.querySelector('[data-test-toast="warning"]')?.textContent, '这条便笺有点长，再按一次回车就保存')
  assert.ok(app.document.querySelector('.dsh-an-text') == null)
  assert.equal(textarea.value, draft + '明天')
  assert.equal(refinement(app)?.getAttribute('data-voice-action'), 'refine')
  await click(app.document.querySelector('.dsh-an-addBtn'))
  assert.equal(app.document.querySelector('.dsh-an-text')?.textContent, draft + '明天')
  assert.equal(textarea.value, '')
})

test('refinement can expand a draft past the budget without a notice until submit', async t => {
  const draft = '甲'.repeat(278)
  const { app, textarea, stop, click, edit } = await startDictation(t, {
    draft, transcribe: tomorrow, plan: planFor(async () => ({ status: 'polished', text: '明天上午' })),
  })
  await click(stop)
  await click(refinement(app))
  assertIdleDraft(app, textarea, draft + '明天上午', 282)
  assert.ok(review(app))
  assert.ok((app.document.querySelector('[data-test-toast="warning"]')) == null)
  await click(app.document.querySelector('.dsh-an-addBtn'))
  assert.equal(app.document.querySelector('[data-test-toast="warning"]')?.textContent, '这条便笺有点长，再按一次回车就保存')
  assert.ok(app.document.querySelector('.dsh-an-text') == null)
  assert.equal(textarea.value, draft + '明天上午')
  await edit(draft + '明早')
  await click(app.document.querySelector('.dsh-an-addBtn'))
  assert.equal(app.document.querySelector('.dsh-an-text')?.textContent, draft + '明早')
  assert.equal(textarea.value, '')
})

for (const reason of ['edit', 'submit', 'session switch', 'new recording', 'close']) {
  test(`pending refinement is cancelled and late text ignored on ${reason}`, async t => {
    const late = Promise.withResolvers()
    const refine = t.mock.fn(() => late.promise)
    const { app, textarea, stop, click, edit, escape } = await startDictation(t, {
      transcribe: tomorrow, plan: planFor(refine),
    })
    await click(stop)
    await click(refinement(app))
    const busy = refinement(app)
    assert.equal(busy.getAttribute('aria-busy'), 'true')
    assert.match(busy.getAttribute('aria-label'), /保留原文/)
    assert.equal(refine.mock.callCount(), 1)
    if (reason === 'edit') await edit('改写')
    if (reason === 'submit') await click(app.document.querySelector('.dsh-an-addBtn'))
    if (reason === 'session switch') await app.render({ sessionId: 'session-2' })
    if (reason === 'new recording') {
      await click(app.document.querySelector('[data-voice-action="start"]'))
      await escape()
    }
    if (reason === 'close') await escape()
    assert.equal(refine.mock.calls[0].arguments[1].aborted, true)
    await app.act(async () => late.resolve({ status: 'polished', text: '迟到' }))
    if (reason === 'new recording') assert.equal(refinement(app)?.getAttribute('data-voice-action'), 'refine')
    else assert.equal(refinement(app), null)
    assert.equal(textarea.value, reason === 'edit' ? '改写' : reason === 'submit' ? '' : '明天')
    if (reason === 'submit') assert.equal(app.document.querySelector('.dsh-an-text').textContent, '明天')
  })
}

test('refine button sits to the left of the mic and consecutive manual dictations merge into one polish', async t => {
  const spoken = ['嗯第一段', '然后第二段']
  const requests = []
  const { app, textarea, stop, click } = await startDictation(t, {
    transcribe: async () => ({ ok: true, value: { text: spoken.shift() } }),
    plan: planFor(async (text, _signal, trigger) => {
      requests.push([text, trigger])
      return { status: 'polished', text: text.replace(/嗯|然后/g, '') }
    }),
  })
  await click(stop)
  assertIdleDraft(app, textarea, '嗯第一段')
  const tools = [...app.document.querySelectorAll('.dsh-an-composerTools > [data-voice-action]')]
  assert.deepEqual(tools.map(el => el.getAttribute('data-voice-action')), ['refine', 'start'])
  // Second consecutive recording merges with the first into a single refinement.
  await click(voiceButton(app, 'start'))
  await click(app.document.querySelector('[data-voice-action="stop"]'))
  assertIdleDraft(app, textarea, '嗯第一段然后第二段')
  await click(refinement(app))
  assertIdleDraft(app, textarea, '第一段第二段')
  assert.deepEqual(requests, [['嗯第一段然后第二段', 'manual']])
})

test('editing during capture requires a decision and explicit insertion also finishes silently', async t => {
  const { app, textarea, stop, click, edit } = await startDictation(t)
  const enter = init => textarea.dispatchEvent(new app.window.KeyboardEvent('keydown', {
    key: 'Enter', bubbles: true, cancelable: true, ...init,
  }))
  assert.equal(enter({ shiftKey: true }), true, 'voice must not consume line breaks')
  assert.equal(enter({ isComposing: true }), true, 'voice must not consume IME confirmation')
  assert.equal(enter({}), false, 'plain Enter cannot submit during capture')
  await edit('保留')
  await click(stop)
  await hidePage(app)
  assert.equal(textarea.value, '保留')
  const tools = app.document.querySelector('.dsh-an-composerTools')
  assert.match(tools.textContent, /请确认插入位置/)
  assert.doesNotMatch(tools.textContent, /\d+ 字/)
  assert.ok(tools.querySelector('.dsh-an-addBtn:disabled'))
  await click(tools.querySelector('[data-voice-action="insert"]'))
  assertIdleDraft(app, textarea, '保留今天下午三点开会')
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
  assert.ok(app.document.querySelector('[data-voice-action="start"]:enabled'))
})

test('the cloud label is visible before sending audio, and hiding the page cancels recording', async t => {
  const transcribe = t.mock.fn(speech.transcribe)
  const catalog = async () => {
    const value = await speech.catalog()
    value.value.providers[0].location = 'cloud'
    return value
  }
  const { app, stopTrack } = await startDictation(t, {
    catalog, transcribe,
  })
  assert.match(app.document.querySelector('[data-voice-activity]').textContent, /云端/)
  await hidePage(app)
  assert.equal(stopTrack.mock.callCount(), 1)
  assert.equal(transcribe.mock.callCount(), 0)
  assert.ok(app.document.querySelector('[data-voice-action="start"]:enabled'))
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
  assert.ok(app.document.querySelector('[data-voice-action="retry"]:enabled'))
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
  assert.equal(tools.querySelector('[data-voice-action="cancel"]').getAttribute('aria-label'), '丢弃录音')
  await click(tools.querySelector('[data-voice-action="retry"]'))
  assert.equal(attempts.length, 2)
  assert.equal(attempts[0], attempts[1])
  assertIdleDraft(app, textarea, '今天下午三点开会')
})

test('native voice controls and labels stay in the toolbar and Escape rejects a late transcript', async t => {
  const late = Promise.withResolvers()
  let signal
  const { app, textarea, mic, stop, click, escape } = await startDictation(t, {
    draft: '原文',
    locale: { getSnapshot: () => ({ active: 'en' }) },
    transcribe: (_request, abort) => { signal = abort; return late.promise },
  })
  assert.equal(mic.getAttribute('data-test-button'), 'sm')
  assert.equal(mic.getAttribute('aria-label'), 'Start dictation')
  assert.ok(mic.querySelector('[data-test-icon="mic"]'))
  assert.equal(stop.getAttribute('aria-label'), 'Stop and transcribe')
  assert.ok(app.document.activeElement === stop)
  const stopEnter = new app.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  stop.dispatchEvent(stopEnter)
  assert.equal(stopEnter.defaultPrevented, false, 'Enter inside the active voice row is not intercepted by the composer')
  await click(stop)
  const tools = app.document.querySelector('.dsh-an-composerTools')
  assert.ok(tools.querySelector('[data-test-dot="ongoing"]'))
  assert.equal(tools.querySelector('[role="status"]').textContent, 'Transcribing…')
  await escape()
  assert.equal(signal.aborted, true)
  await app.act(async () => { late.resolve({ ok: true, value: { text: '迟到' } }) })
  await app.settle()
  assert.equal(textarea.value, '原文')
  assert.ok(app.document.activeElement === tools.querySelector('[data-voice-action="start"]'))
  let micEnter
  await app.act(async () => {
    micEnter = new app.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    app.document.activeElement.dispatchEvent(micEnter)
  })
  assert.equal(micEnter.defaultPrevented, true, 'Enter on the focused mic submits the draft instead of recording')
  assert.ok(!app.document.querySelector('[data-voice-activity]'))
  assert.equal(textarea.value, '')
  assert.equal(app.document.querySelector('.dsh-an-text')?.textContent, '原文')
  assert.ok(app.document.querySelector('.dsh-an-popover'))
})

test('in-place comparison toggles with Space while Enter submits the displayed draft', async t => {
  const { app, textarea, stop, click } = await startDictation(t, {
    draft: '记得稍后开会',
    selection: [2, 4],
    transcribe: tomorrow,
    plan: planFor(async () => ({ status: 'polished', text: '今天下午' })),
  })
  await click(stop)
  await click(refinement(app))
  const chip = review(app)?.querySelector('[data-voice-edit]')
  assert.ok(chip)
  assert.equal(textarea.value, '记得今天下午开会')
  const prevInner = {
    innerWidth: Object.getOwnPropertyDescriptor(globalThis, 'innerWidth'),
    innerHeight: Object.getOwnPropertyDescriptor(globalThis, 'innerHeight'),
  }
  Object.defineProperty(globalThis, 'innerWidth', { configurable: true, value: app.window.innerWidth })
  Object.defineProperty(globalThis, 'innerHeight', { configurable: true, value: app.window.innerHeight })
  t.after(() => {
    for (const [key, descriptor] of Object.entries(prevInner)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  })
  await app.act(async () => {
    chip.focus()
    chip.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
  })
  assert.equal(textarea.value, '记得明天开会')
  assert.equal(chip.getAttribute('aria-pressed'), 'false')
  await app.act(async () => {
    chip.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
  })
  assert.equal(textarea.value, '记得今天下午开会')
  assert.equal(chip.getAttribute('aria-pressed'), 'true')
  let chipEnter
  await app.act(async () => {
    chipEnter = new app.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    chip.dispatchEvent(chipEnter)
  })
  assert.equal(chipEnter.defaultPrevented, true, 'Enter on a diff chip submits the draft instead of toggling it')
  assert.equal(textarea.value, '')
  assert.equal(app.document.querySelector('.dsh-an-text')?.textContent, '记得今天下午开会')
  assert.ok(!review(app))
})

test('selecting text after the microphone is denied replaces the notice with selection refinement', async t => {
  const app = await bootBundle(t, {
    serial: planFor(async () => ({ status: 'polished', text: 'API' })),
    prepare: window => {
      installCaptureFakes(window, () => {})
      const denied = {
        getUserMedia: async () => { throw Object.assign(new Error('denied'), { name: 'NotAllowedError' }) },
      }
      for (const scope of [globalThis, window]) {
        Object.defineProperty(scope.navigator, 'mediaDevices', { configurable: true, value: denied })
      }
    },
    services: { remote: { speech } },
  })
  await app.open()
  const textarea = app.document.querySelector('.dsh-an-input')
  await app.act(async () => {
    const setter = Object.getOwnPropertyDescriptor(app.window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(textarea, '查看 A P I。')
    textarea.dispatchEvent(new app.window.Event('input', { bubbles: true }))
  })
  await app.act(async () => { voiceButton(app, 'start').click() })
  await app.settle()
  assert.match(app.document.querySelector('[data-voice-activity="notice"]')?.textContent ?? '', /请允许使用麦克风/)

  await app.act(async () => {
    textarea.focus()
    textarea.setSelectionRange(3, 8)
    app.document.dispatchEvent(new app.window.Event('selectionchange'))
  })
  await app.settle()
  assert.ok(!app.document.querySelector('[data-voice-activity]'), 'the notice closes')
  assert.equal(refinement(app)?.getAttribute('data-voice-action'), 'selection')
})

test('speech post-processing formats raw transcripts before insertion', async t => {
  const { app, textarea, stop, click } = await startDictation(t, {
    transcribe: async () => ({ ok: true, value: { text: '第一句。第二句。' } }),
    postProcess: async () => ({ smartOmitPeriod: true, sentenceSeparator: 'newline' }),
  })
  await click(stop)
  assertIdleDraft(app, textarea, '第一句\n第二句')
})
