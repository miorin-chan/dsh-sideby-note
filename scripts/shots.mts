import { readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startDemoConversation, type Page, type Pilot } from '@miorin/dsh-plugin-shots'

const query = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`
const panel = (locale: string) => query(`.dsh-an-popover[role="dialog"][aria-label=${JSON.stringify(locale === 'zh' ? '边记部' : 'Sideby Note')}]`)
const toggles = [query('.dsh-an-sectionHead .dsh-an-doneToggle'), query('.dsh-an-doneHead .dsh-an-doneToggle')]
const day = (date: number) => Date.UTC(2025, 8, date, 12)
const notes = (locale: string) => locale === 'zh' ? [
  { id: 'shot-note-1', text: '草稿补上发布前的核对项', done: false, createdAt: day(18), updatedAt: day(18) },
  { id: 'shot-note-2', text: '让面板在暗色下也清楚易读', done: false, createdAt: day(17), updatedAt: day(17) },
  { id: 'shot-note-3', text: '梳理帮助文档里的使用入口', done: true, createdAt: day(15), updatedAt: day(16), completedAt: day(16) },
  { id: 'shot-note-4', text: '确认窄屏下的面板留白', done: true, createdAt: day(14), updatedAt: day(15), completedAt: day(15) },
] : [
  { id: 'shot-note-1', text: 'Add pre-release checks to the draft', done: false, createdAt: day(18), updatedAt: day(18) },
  { id: 'shot-note-2', text: 'Keep the panel readable in dark mode', done: false, createdAt: day(17), updatedAt: day(17) },
  { id: 'shot-note-3', text: 'Tidy the getting-started entry in docs', done: true, createdAt: day(15), updatedAt: day(16), completedAt: day(16) },
  { id: 'shot-note-4', text: 'Check panel spacing on narrow screens', done: true, createdAt: day(14), updatedAt: day(15), completedAt: day(15) },
]
const badge = (locale: string) => {
  const items = notes(locale)
  const pendingCount = String(items.filter(note => !note.done).length)
  const prefix = locale === 'zh' ? '打开边记部 ·' : 'Open Sideby Note ·'
  return `[...document.querySelectorAll('.dsh-an-headerBtn')].find(button => {
  const r = button.getBoundingClientRect()
  return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth
    && button.getAttribute('aria-label')?.startsWith(${JSON.stringify(prefix)})
    && button.querySelector('.dsh-an-headerCount')?.textContent === ${JSON.stringify(pendingCount)}
}) ?? null`
}

const expectedRows = (locale: string) => [
  notes(locale).filter(note => !note.done).sort((a, b) => b.createdAt - a.createdAt).map(note => note.text),
  notes(locale).filter(note => note.done).sort((a, b) => b.updatedAt - a.updatedAt).map(note => note.text),
]

async function click(page: Page, finder: string) {
  const outcome = await page.click(finder)
  if (typeof outcome === 'string') throw new Error(`Sideby Note click ${outcome}: ${finder}`)
}

async function startWithHeaderEntry(page: Page, locale: string) {
  // The plugin hides its header entry at rest by default; show it for the entry shot.
  await page.eval(`localStorage.setItem('dsh.aside-note.hide-header-entry', 'false')`)
  await page.reload()
  await page.waitFor(`document.readyState === 'complete' && Boolean(document.querySelector('[contenteditable="true"]'))`)
  await page.waitFor(`['light', 'dark'].includes(getComputedStyle(document.documentElement).colorScheme)`)
  await startDemoConversation(page, locale as 'zh' | 'en')
}

async function pointerAway(page: Page) {
  await page.session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 })
  await page.eval('document.activeElement?.blur()')
}

const pilot: Pilot = {
  locales: ['zh', 'en'],
  async seed({ home, workspace }, context) {
    const items = notes(context.locale)
    // dsh-web-dev prepare has already assigned the fixture a workspace ID.
    const storages = join(home, 'storages')
    const { global, tables } = JSON.parse(await readFile(join(storages, 'workspace.json'), 'utf8'))
    const workspaceId: unknown = global?.defaultWorkspaceId
    if (typeof workspaceId !== 'string' || tables?.workspaces?.[workspaceId]?.path !== await realpath(workspace)) {
      throw new Error('Sideby Note fixture needs the prepared default workspace')
    }
    await writeFile(join(storages, 'aside_note.json'), JSON.stringify({
      unit: { name: 'aside_note', version: 1 },
      global: { version: 1, sidebyNoteScopeMode: 'workspace' },
      tables: {
        sessions: {},
        workspaces: { [workspaceId]: { workspaceId, updatedAt: day(18), items, seededSessionIds: [] } },
        forwarded: {},
      },
    }, null, 2) + '\n', { flag: 'wx' })
  },
  scenes: [
    {
      id: 'main',
      async capture(page, context) {
        const badgeFinder = badge(context.locale)
        const panelFinder = panel(context.locale)
        await startWithHeaderEntry(page, context.locale)
        await page.waitFor(`Boolean(${badgeFinder})`, 30_000)
        if (!(await page.eval(`Boolean(${panelFinder})`))) await click(page, badgeFinder)
        await page.waitFor(`Boolean(${panelFinder}) && [${toggles.join(',')}].every(Boolean)`)
        for (const toggle of toggles) {
          if (await page.eval(`${toggle}?.getAttribute('aria-expanded') === 'false'`)) await click(page, toggle)
        }
        // Enlarge the real panel with its resize handle so the last archive row is outside the scroll fade.
        const handle = await page.center(query('.dsh-an-resizeHandle'))
        if (handle === null) throw new Error('Sideby Note panel resize handle is missing')
        await page.session.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...handle, button: 'left', buttons: 1, clickCount: 1 })
        const bottom = { x: handle.x, y: handle.y + 64 }
        await page.session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...bottom, button: 'left', buttons: 1 })
        await page.session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...bottom, button: 'left', clickCount: 1 })
        await pointerAway(page)
        const witness = await page.waitFor(`(() => {
          const dialog = ${panelFinder}
          const list = dialog?.querySelector('.dsh-an-listArea')
          if (!list || dialog.querySelector('.dsh-an-storageStatus, .dsh-an-popFoot, .dsh-an-listViewport[data-bottom="true"]')) return false
          const sections = [...list.querySelectorAll('.dsh-an-listSection')].map(section => {
            const toggle = section.querySelector('.dsh-an-doneToggle')
            return {
              label: toggle?.innerText.trim(),
              count: toggle?.querySelector('.dsh-an-sectionCount')?.textContent,
              expanded: toggle?.getAttribute('aria-expanded'),
              order: section.querySelector('.dsh-an-sectionSort')?.value,
              notes: [...section.querySelectorAll('.dsh-an-row')].map(row => ({
                text: row.querySelector('.dsh-an-text')?.textContent,
                age: row.querySelector('.dsh-an-meta')?.textContent,
                archived: row.classList.contains('dsh-an-rowArchived'),
              })),
            }
          })
          const rowsMatch = JSON.stringify(sections.map(section => section.notes.map(note => note.text)))
            === ${JSON.stringify(JSON.stringify(expectedRows(context.locale)))}
          // Confirm both sections are actually visible in the crop, and the opening motion has settled.
          if (!rowsMatch || list.scrollTop !== 0 || list.scrollHeight > list.clientHeight + 1
            || dialog.getAnimations().some(animation => animation.playState === 'running')) return false
          const scope = dialog.querySelector('.dsh-an-scopeBtn[aria-pressed="true"]')
          return {
            title: dialog.getAttribute('aria-label'),
            scope: scope?.getAttribute('data-scope-mode') ?? 'global',
            scopes: [...dialog.querySelectorAll('.dsh-an-scopeBtn, .dsh-an-scopeSummaryContent')]
              .map(element => element.getAttribute('aria-label') ?? element.getAttribute('title')),
            scrollTop: list.scrollTop,
            sections,
          }
        })()`)
        return { finder: panelFinder, padding: 26, isolate: true, witness }
      },
    },
    {
      id: 'entry',
      async capture(page, context) {
        const badgeFinder = badge(context.locale)
        const panelFinder = panel(context.locale)
        await startWithHeaderEntry(page, context.locale)
        await page.waitFor(`Boolean(${badgeFinder})`, 30_000)
        if (await page.eval(`Boolean(${panelFinder})`)) await click(page, query('.dsh-an-popover .dsh-an-popClose'))
        await pointerAway(page)
        const witness = await page.waitFor(`(() => {
          const button = ${badgeFinder}
          if (!button || button.getAttribute('aria-expanded') !== 'false' || ${panelFinder}) return false
          return {
            label: button.getAttribute('aria-label'),
            anchor: button.getAttribute('data-anchor'),
            scope: button.getAttribute('data-scope'),
            expanded: button.getAttribute('aria-expanded'),
            count: button.querySelector('.dsh-an-headerCount').textContent,
          }
        })()`)
        // The count is positioned 2px outside the button's box.
        return { finder: badgeFinder, padding: 8, witness }
      },
    },
  ],
}

export default pilot
