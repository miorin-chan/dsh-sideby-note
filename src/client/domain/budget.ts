/**
 * Soft length budgets. Going over one asks for a second Enter. Nothing is cut or refused.
 *
 * Characters differ in density: a Han character says about as much, and takes
 * about as much room, as two Latin letters. Wide characters therefore weigh 2
 * and everything else 1, so one idea costs about the same in any language.
 */

/** About 280 Han characters or 560 Latin letters. */
export const NOTE_BUDGET = 560
/** About 500 Han characters or 1000 Latin letters. */
export const SUMMARY_INSTRUCTION_BUDGET = 1000

const WIDE = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{Emoji_Presentation}\u3000\uFF01-\uFF60]/u
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** Weigh what the reader sees: a joined emoji or an accented letter counts once. */
export function textWeight(text: string): number {
  let weight = 0
  for (const { segment } of graphemes.segment(text)) weight += WIDE.test(segment) ? 2 : 1
  return weight
}
