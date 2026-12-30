import assert from 'node:assert/strict'
import test from 'node:test'
import { bootBundle } from './testkit/bundle.mts'
import { pressRowButton } from './testkit/menu.mts'

const WORKSPACE_KEY = 'dsh.sideby-note.workspaces'
const UNASSIGNED = 'sideby-note:unassigned'
const lines = (name: string, count: number) => Array.from({ length: count }, (_, index) => `${name}${index + 1}`).join('\n')

/** jsdom has no layout: give each text line 20px and let `columns` wrap long lines. */
async function openPanel(t, texts: Record<string, string>) {
  let columns = Infinity
  const observers = new Set<{ callback: () => void; nodes: Set<Element> }>()
  const app = await bootBundle(t, { prepare: window => {
    window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify({ version: 1, workspaces: { [UNASSIGNED]: {
      workspaceId: UNASSIGNED, updatedAt: 1,
      items: Object.entries(texts).map(([id, text], index) => ({ id, text, done: false, createdAt: 100 - index, updatedAt: 1 })),
    } } }))
    const computed = window.getComputedStyle.bind(window)
    window.getComputedStyle = (node, pseudo) => node.classList?.contains('dsh-an-text') ? { lineHeight: '20px' } : computed(node, pseudo)
    Object.defineProperty(window.HTMLElement.prototype, 'scrollHeight', { configurable: true, get() {
      if (!this.classList.contains('dsh-an-text')) return 0
      return 20 * this.textContent.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / columns)), 0)
    } })
    window.ResizeObserver = class {
      entry = { callback: undefined as unknown as () => void, nodes: new Set<Element>() }
      constructor(callback) { this.entry.callback = callback; observers.add(this.entry) }
      observe(node) { this.entry.nodes.add(node) }
      disconnect() { observers.delete(this.entry) }
    }
  } })
  const row = (id: string) => [...app.document.querySelectorAll('.dsh-an-row')].find(node => node.dataset.rowId.includes(id))
  const state = (id: string) => ({
    folded: row(id).querySelector('.dsh-an-text').hasAttribute('data-folded'),
    button: row(id).querySelector('.dsh-an-foldToggle')?.getAttribute('aria-label') ?? undefined,
  })
  return {
    app, row, state,
    toggle: (id: string) => app.act(async () => { row(id).querySelector('.dsh-an-foldToggle').click() }),
    resize: (next: number) => app.act(async () => {
      columns = next
      for (const { callback, nodes } of [...observers]) {
        if ([...nodes].some(node => node.classList.contains('dsh-an-text'))) callback()
      }
    }),
  }
}

const FOLDED = { folded: true, button: '展开' }
const EXPANDED = { folded: false, button: '收起' }
const SHORT = { folded: false, button: undefined }

test('长便笺默认折叠，逐条展开和收起，重开面板后恢复折叠', async t => {
  const { app, row, state, toggle } = await openPanel(t, { seven: lines('短', 7), eight: lines('甲', 8), many: lines('乙', 40) })
  await app.open()
  assert.deepEqual(state('seven'), SHORT, 'folding a single line away would save no space')
  assert.deepEqual(state('eight'), FOLDED)
  assert.deepEqual(state('many'), FOLDED)
  const text = row('many').querySelector('.dsh-an-text')
  const button = row('many').querySelector('.dsh-an-foldToggle')
  assert.equal(text.textContent, lines('乙', 40), 'the hidden lines stay in the document')
  assert.equal(button.getAttribute('aria-expanded'), 'false')
  assert.equal(button.getAttribute('aria-controls'), text.id)
  assert.equal(button.textContent, '', 'the arrow carries no visible words; its name is the label')

  await toggle('many')
  assert.deepEqual(state('many'), EXPANDED)
  assert.ok(row('many').querySelector('.dsh-an-foldToggle') === button, 'focus stays on the same button')
  assert.equal(button.getAttribute('aria-expanded'), 'true')
  assert.deepEqual(state('eight'), FOLDED, 'each note opens on its own')
  await toggle('many')
  assert.deepEqual(state('many'), FOLDED)

  await toggle('many')
  await app.act(async () => { app.popover.querySelector('.dsh-an-popClose').click() })
  await app.settle(260)
  await app.open()
  assert.deepEqual(state('many'), FOLDED)
  await app.dispose()
})

test('折叠按当前宽度下的行数判断', async t => {
  const { app, state, toggle, resize } = await openPanel(t, { wrapped: '宽'.repeat(280) })
  await app.open()
  assert.deepEqual(state('wrapped'), SHORT)
  await resize(22)
  assert.deepEqual(state('wrapped'), FOLDED)
  await toggle('wrapped')
  await resize(24)
  assert.deepEqual(state('wrapped'), EXPANDED, 'resizing keeps an opened note open')
  await resize(48)
  assert.deepEqual(state('wrapped'), SHORT)
  await app.dispose()
})

test('收起长便笺后，便笺开头回到视野内', async t => {
  const { app, row, toggle } = await openPanel(t, { many: lines('乙', 40) })
  await app.open()
  const list = app.popover.querySelector('.dsh-an-listArea')
  Object.defineProperty(row('many'), 'offsetTop', { value: 100 })
  for (const [scrolled, expected] of [[500, 76], [10, 10]]) {
    await toggle('many')
    list.scrollTop = scrolled
    await toggle('many')
    // The start lands right below the 24px sticky head, and only if it was above it.
    assert.equal(list.scrollTop, expected)
  }
  await app.dispose()
})

test('折叠不影响归档和退回使用的正文', async t => {
  const full = lines('乙', 40)
  const { app, row, state } = await openPanel(t, { many: full })
  await app.open()
  await pressRowButton(app.act, row('many'), '复制并归档')
  await app.settle(40)
  await app.act(async () => { app.popover.querySelector('.dsh-an-doneHead .dsh-an-doneToggle').click() })
  assert.deepEqual(state('many'), FOLDED, 'archived notes fold too')
  await pressRowButton(app.act, row('many'), '退回')
  await app.settle(20)
  assert.equal(app.popover.querySelector('.dsh-an-input').value, full)
  await app.dispose()
})
