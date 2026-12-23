import assert from 'node:assert/strict'
import test from 'node:test'
import { NOTE_BUDGET, SUMMARY_INSTRUCTION_BUDGET, textWeight } from '../src/client/domain/budget.ts'

test('全角文字的密度按西文字母的两倍计算', () => {
  for (const [text, weight] of [
    ['', 0], ['note', 4], ['便笺', 4], ['ノート', 6], ['메모', 4], ['заметка', 7],
    ['，。「」！', 10], [',.!', 3], ['修复 CSV 乱码', 13],
  ] as const) assert.equal(textWeight(text), weight, text)
})

test('读者看到的一个字符只计一次', () => {
  assert.equal(textWeight('e\u0301'), 1, 'a combining accent adds nothing')
  assert.equal(textWeight('👩‍👩‍👧‍👦'), 2, 'a joined emoji is one wide character')
  assert.equal(textWeight('𠮷'), 2, 'a surrogate pair is one Han character')
})

test('同一 budget 容纳的西文字母是汉字的两倍', () => {
  assert.equal(textWeight('字'.repeat(280)), NOTE_BUDGET)
  assert.equal(textWeight('a'.repeat(560)), NOTE_BUDGET)
  assert.equal(textWeight('字'.repeat(500)), SUMMARY_INSTRUCTION_BUDGET)
})
