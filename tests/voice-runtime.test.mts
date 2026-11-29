import assert from 'node:assert/strict'
import test from 'node:test'
import { Recording } from '../src/client/voice/capture.ts'
import { VoiceRuntime } from '../src/client/voice/runtime.ts'

test('an unattached runtime reports unavailable instead of throwing', async () => {
  const runtime = new VoiceRuntime()
  assert.equal(runtime.getSnapshot(), false)
  assert.deepEqual(await runtime.catalog(), {
    ok: false,
    error: { code: 'unavailable', message: 'Voice input is unavailable' },
  })
  assert.deepEqual(await runtime.transcribe({ audioBase64: '' }), {
    ok: false,
    error: { code: 'unavailable', message: 'Voice input is unavailable' },
  })
})

test('attach forwards catalog and transcribe and detach withdraws them', async () => {
  const runtime = new VoiceRuntime()
  const signal = new AbortController().signal
  const calls: string[] = []
  const speech = {
    catalog: async () => {
      calls.push('catalog')
      return { ok: true as const, value: { providers: [], selection: { providerId: 'p', language: 'zh' }, maxAudioBytes: 1, maxDurationSeconds: 2 } }
    },
    transcribe: async (request, abort) => {
      calls.push(`transcribe:${request.audioBase64}:${abort === signal}`)
      return { ok: true as const, value: { text: 'hi', audioSeconds: 1, inferenceSeconds: 0.1 } }
    },
  }
  let notifications = 0
  const unsubscribe = runtime.subscribe(() => { notifications++ })
  runtime.attach(speech)
  assert.equal(runtime.getSnapshot(), true)
  assert.equal(notifications, 1)
  assert.equal((await runtime.catalog()).ok, true)
  const result = await runtime.transcribe({ audioBase64: 'AAAA' }, signal)
  assert.equal(result.ok, true)
  assert.deepEqual(calls, ['catalog', 'transcribe:AAAA:true'])
  runtime.detach(speech)
  assert.equal(runtime.getSnapshot(), false)
  assert.equal(notifications, 2)
  unsubscribe()
  assert.ok(runtime.createRecording() instanceof Recording)
})
