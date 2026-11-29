import assert from 'node:assert/strict'
import test from 'node:test'
import { clampRange, insertTranscript } from '../src/client/voice/insertDraft.ts'

test('empty transcript is reported as empty', () => {
  assert.deepEqual(insertTranscript('hello', '', { start: 0, end: 0 }, 100), { kind: 'empty' })
  assert.deepEqual(insertTranscript('hello', '   \n ', { start: 0, end: 5 }, 100), { kind: 'empty' })
})

test('inserting into an empty draft keeps the transcript verbatim', () => {
  assert.deepEqual(insertTranscript('', '你好', { start: 0, end: 0 }, 100), {
    kind: 'inserted',
    text: '你好',
    inserted: '你好',
    start: 0,
    end: 2,
    truncated: 0,
  })
})

test('CJK text joins without spaces', () => {
  assert.deepEqual(insertTranscript('今天', '你好', { start: 2, end: 2 }, 100), {
    kind: 'inserted',
    text: '今天你好',
    inserted: '你好',
    start: 2,
    end: 4,
    truncated: 0,
  })

  assert.deepEqual(insertTranscript('甲乙', '丙', { start: 1, end: 1 }, 100), {
    kind: 'inserted',
    text: '甲丙乙',
    inserted: '丙',
    start: 1,
    end: 2,
    truncated: 0,
  })

  // CJK wins over the word-spacing rule.
  assert.deepEqual(insertTranscript('abc', '中文', { start: 3, end: 3 }, 100), {
    kind: 'inserted',
    text: 'abc中文',
    inserted: '中文',
    start: 3,
    end: 5,
    truncated: 0,
  })
})

test('Latin words gain a separating space on both sides', () => {
  assert.deepEqual(insertTranscript('hello', 'world', { start: 5, end: 5 }, 100), {
    kind: 'inserted',
    text: 'hello world',
    inserted: ' world',
    start: 5,
    end: 11,
    truncated: 0,
  })

  assert.deepEqual(insertTranscript('world', 'hello', { start: 0, end: 0 }, 100), {
    kind: 'inserted',
    text: 'hello world',
    inserted: 'hello ',
    start: 0,
    end: 6,
    truncated: 0,
  })

  assert.deepEqual(insertTranscript('ab cd', 'X', { start: 2, end: 2 }, 100), {
    kind: 'inserted',
    text: 'ab X cd',
    inserted: ' X',
    start: 2,
    end: 4,
    truncated: 0,
  })
})

test('existing whitespace is not doubled', () => {
  assert.deepEqual(insertTranscript('hello ', 'world', { start: 6, end: 6 }, 100), {
    kind: 'inserted',
    text: 'hello world',
    inserted: 'world',
    start: 6,
    end: 11,
    truncated: 0,
  })

  assert.deepEqual(insertTranscript('hello\n', 'world', { start: 6, end: 6 }, 100), {
    kind: 'inserted',
    text: 'hello\nworld',
    inserted: 'world',
    start: 6,
    end: 11,
    truncated: 0,
  })

  assert.deepEqual(insertTranscript(' world', 'hello', { start: 0, end: 0 }, 100), {
    kind: 'inserted',
    text: 'hello world',
    inserted: 'hello',
    start: 0,
    end: 5,
    truncated: 0,
  })
})

test('punctuation binds to its neighbour instead of gaining a space', () => {
  assert.deepEqual(insertTranscript('hello', '，你好', { start: 5, end: 5 }, 100), {
    kind: 'inserted',
    text: 'hello，你好',
    inserted: '，你好',
    start: 5,
    end: 8,
    truncated: 0,
  })

  assert.deepEqual(insertTranscript('hello', '!?', { start: 5, end: 5 }, 100), {
    kind: 'inserted',
    text: 'hello!?',
    inserted: '!?',
    start: 5,
    end: 7,
    truncated: 0,
  })

  // A word after existing punctuation still gets its leading space.
  assert.deepEqual(insertTranscript('hello.', 'world', { start: 6, end: 6 }, 100), {
    kind: 'inserted',
    text: 'hello. world',
    inserted: ' world',
    start: 6,
    end: 12,
    truncated: 0,
  })

  // A trailing period in the transcript is followed by the right-hand space.
  assert.deepEqual(insertTranscript('world', 'hello.', { start: 0, end: 0 }, 100), {
    kind: 'inserted',
    text: 'hello. world',
    inserted: 'hello. ',
    start: 0,
    end: 7,
    truncated: 0,
  })
})

test('replacing a selection reuses its space', () => {
  assert.deepEqual(insertTranscript('hello world', 'there', { start: 6, end: 11 }, 100), {
    kind: 'inserted',
    text: 'hello there',
    inserted: 'there',
    start: 6,
    end: 11,
    truncated: 0,
  })

  assert.deepEqual(insertTranscript('甲乙丙', '丁', { start: 1, end: 2 }, 100), {
    kind: 'inserted',
    text: '甲丁丙',
    inserted: '丁',
    start: 1,
    end: 2,
    truncated: 0,
  })

  assert.deepEqual(insertTranscript('hello world', 'there', { start: 6, end: 11 }, 12), {
    kind: 'inserted',
    text: 'hello there',
    inserted: 'there',
    start: 6,
    end: 11,
    truncated: 0,
  })
})

test('exactly max characters fits without truncation', () => {
  const result = insertTranscript('', 'a'.repeat(280), { start: 0, end: 0 }, 280)
  assert.equal(result.kind, 'inserted')
  if (result.kind !== 'inserted') return
  assert.equal(result.text.length, 280)
  assert.equal(result.inserted.length, 280)
  assert.equal(result.truncated, 0)
  assert.equal(result.end, 280)
})

test('one character over max overflows instead of dropping text', () => {
  assert.deepEqual(insertTranscript('', 'a'.repeat(281), { start: 0, end: 0 }, 280), {
    kind: 'overflow',
    remaining: 280,
    over: 1,
  })
})

test('remaining follows the replaced selection', () => {
  assert.deepEqual(insertTranscript('hello world', 'abcde', { start: 6, end: 11 }, 10), {
    kind: 'overflow',
    remaining: 4,
    over: 1,
  })

  const fits = insertTranscript('hello world', 'abcd', { start: 6, end: 11 }, 10)
  assert.equal(fits.kind, 'inserted')
  if (fits.kind !== 'inserted') return
  assert.equal(fits.text, 'hello abcd')
  assert.equal(fits.text.length, 10)
})

test('zero remaining space overflows', () => {
  assert.deepEqual(insertTranscript('中中', '好', { start: 0, end: 0 }, 2), {
    kind: 'overflow',
    remaining: 0,
    over: 1,
  })
  assert.deepEqual(insertTranscript('中中', '好', { start: 0, end: 0 }, 2, { truncate: true }), {
    kind: 'overflow',
    remaining: 0,
    over: 1,
  })
})

test('truncation cuts transcript characters to fit max', () => {
  assert.deepEqual(insertTranscript('', 'abcdef', { start: 0, end: 0 }, 3, { truncate: true }), {
    kind: 'inserted',
    text: 'abc',
    inserted: 'abc',
    start: 0,
    end: 3,
    truncated: 3,
  })

  assert.deepEqual(insertTranscript('hello', 'worldwide', { start: 5, end: 5 }, 10, { truncate: true }), {
    kind: 'inserted',
    text: 'hello worl',
    inserted: ' worl',
    start: 5,
    end: 10,
    truncated: 5,
  })
})

test('truncation leaves a fitting transcript untouched', () => {
  assert.deepEqual(insertTranscript('', 'ok', { start: 0, end: 0 }, 10, { truncate: true }), {
    kind: 'inserted',
    text: 'ok',
    inserted: 'ok',
    start: 0,
    end: 2,
    truncated: 0,
  })
})

test('clampRange orders and clamps both ends', () => {
  assert.deepEqual(clampRange({ start: -5, end: 99 }, 3), { start: 0, end: 3 })
  assert.deepEqual(clampRange({ start: 5, end: 2 }, 10), { start: 2, end: 5 })
  assert.deepEqual(clampRange({ start: 2, end: 2 }, 0), { start: 0, end: 0 })
  assert.deepEqual(clampRange({ start: 1, end: 4 }, 3), { start: 1, end: 3 })
})

test('insertTranscript clamps an out-of-range selection', () => {
  assert.deepEqual(insertTranscript('abc', 'd', { start: -2, end: 99 }, 100), {
    kind: 'inserted',
    text: 'd',
    inserted: 'd',
    start: 0,
    end: 1,
    truncated: 0,
  })

  assert.deepEqual(insertTranscript('abc', 'X', { start: 1, end: 99 }, 100), {
    kind: 'inserted',
    text: 'a X',
    inserted: ' X',
    start: 1,
    end: 3,
    truncated: 0,
  })
})
