/**
 * Pure draft editing for a voice transcript.
 *
 * The module deliberately has no imports and touches no DOM state so the same
 * functions can run in the browser and in Node tests. The caller owns the
 * draft, the caret and the decision to truncate.
 */

export interface DraftRange {
  start: number
  end: number
}

export type InsertResult =
  | { kind: 'inserted'; text: string; inserted: string; start: number; end: number; truncated: number }
  | { kind: 'overflow'; remaining: number; over: number }
  | { kind: 'empty' }

const CJK =
  /[\u2E80-\u2FFF\u3000-\u303F\u3040-\u30FF\u3100-\u312F\u31A0-\u31BF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF\uAC00-\uD7AF\u{20000}-\u{2FA1F}]/u
const WORD = /[0-9A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u1E00-\u1EFF]/
const WHITESPACE = /\s/
const PUNCTUATION = /\p{P}/u

/** Whether a space belongs between two adjacent fragments, judging each edge. */
function needsSpace(left: string | undefined, right: string | undefined): boolean {
  if (left === undefined || right === undefined) return false
  // Existing whitespace already separates the fragments; never double it.
  if (WHITESPACE.test(left) || WHITESPACE.test(right)) return false
  // CJK text and punctuation sit flush against their neighbours.
  if (CJK.test(left) || CJK.test(right)) return false
  // Punctuation binds to the fragment before it.
  if (PUNCTUATION.test(right)) return false
  return WORD.test(left) || WORD.test(right)
}

/** First code point of `text` as a string, or undefined for an empty string. */
function firstChar(text: string): string | undefined {
  if (text.length === 0) return undefined
  const code = text.codePointAt(0)
  return code === undefined ? undefined : String.fromCodePoint(code)
}

/** Code point that ends `text`, or undefined for an empty string. */
function lastChar(text: string): string | undefined {
  return charBefore(text, text.length)
}

/** Code point that ends `text` at `end`, or undefined when `end` is 0. */
function charBefore(text: string, end: number): string | undefined {
  if (end <= 0) return undefined
  const tail = text.charCodeAt(end - 1)
  if (tail >= 0xdc00 && tail <= 0xdfff && end >= 2) {
    const code = text.codePointAt(end - 2)
    if (code !== undefined) return String.fromCodePoint(code)
  }
  return text[end - 1]
}

function clampIndex(value: number, length: number): number {
  if (!Number.isFinite(value)) return 0
  if (value <= 0) return 0
  if (value >= length) return length
  return Math.trunc(value)
}

/** Clamp both ends of a selection into `[0, length]` and order them. */
export function clampRange(range: DraftRange, length: number): DraftRange {
  const limit = Number.isFinite(length) && length > 0 ? Math.trunc(length) : 0
  const start = clampIndex(range.start, limit)
  const end = clampIndex(range.end, limit)
  return start <= end ? { start, end } : { start: end, end: start }
}

/** Edit a draft by inserting `transcript`, reporting overflow instead of dropping it silently. */
export function insertTranscript(
  draft: string,
  transcript: string,
  range: DraftRange,
  max: number,
  options?: { truncate?: boolean },
): InsertResult {
  const spoken = transcript.trim()
  if (spoken.length === 0) return { kind: 'empty' }

  const { start, end } = clampRange(range, draft.length)
  const before = draft.slice(0, start)
  const after = draft.slice(end)
  const left = needsSpace(lastChar(before), firstChar(spoken)) ? ' ' : ''
  const right = needsSpace(lastChar(spoken), firstChar(after)) ? ' ' : ''
  const inserted = left + spoken + right
  const remaining = max - (draft.length - (end - start))

  if (inserted.length <= remaining) {
    return {
      kind: 'inserted',
      text: before + inserted + after,
      inserted,
      start,
      end: start + inserted.length,
      truncated: 0,
    }
  }

  if (options?.truncate !== true) {
    return { kind: 'overflow', remaining, over: Math.max(1, inserted.length - remaining) }
  }

  if (remaining <= 0) {
    return { kind: 'overflow', remaining, over: Math.max(1, inserted.length) }
  }

  // Cut transcript characters from the end until the joined fragment fits.
  let keep = Math.min(spoken.length, Math.max(0, remaining - left.length))
  while (keep > 0) {
    const tail = charBefore(spoken, keep)
    if (tail === undefined || WHITESPACE.test(tail)) {
      keep -= 1
      continue
    }
    const tailSpace = needsSpace(tail, firstChar(after)) ? ' ' : ''
    if (left.length + keep + tailSpace.length <= remaining) {
      const kept = spoken.slice(0, keep)
      const actual = left + kept + tailSpace
      return {
        kind: 'inserted',
        text: before + actual + after,
        inserted: actual,
        start,
        end: start + actual.length,
        truncated: spoken.length - kept.length,
      }
    }
    keep -= 1
  }

  return { kind: 'overflow', remaining, over: Math.max(1, inserted.length) }
}
