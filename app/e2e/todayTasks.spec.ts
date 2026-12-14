import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Phase 2: a "- [ ]" line typed anywhere is a task, ticking it anywhere ticks the line, and a summary written again keeps what was set on its tasks. */
const main = join(import.meta.dirname, '../out/main/index.js')
const zoom = { bundleId: 'us.zoom.xos', name: 'zoom.us' }
/** screenshots of Today (light and dark, 1440×900) go here when set */
const shots = process.env.YOGURT_P2_SHOTS

async function launch(env: Record<string, string> = {}) {
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-today-tasks-')), ...env } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1440, 900) })
  await expect(page.getByTestId('inbox-rail')).toBeVisible()
  return { app, page }
}
const fake = <T>(app: ElectronApplication, fn: string, arg?: unknown): Promise<T> =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>
const windowOf = async (app: ElectronApplication, hash: string): Promise<Page> => {
  for (let i = 0; i < 100; i++) {
    const w = app.windows().find((p) => p.url().includes(hash))
    if (w) return w
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`no ${hash} window`)
}
const railRow = (page: Page, text: string) => page.getByTestId('rail-tasks').getByTestId('task-row').filter({ hasText: text })
const dayLine = (page: Page, text: string) => page.getByTestId('today-day-editor').locator('li.note-task-item').filter({ hasText: text })
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

test('a line typed in Today is a task in the Inbox; ticked in the rail, its box is set when the day is opened again', async () => {
  const { app, page } = await launch()
  try {
    await page.getByTestId('nav-today').click()
    await expect(page.getByTestId('today-page')).toBeVisible()
    const editor = page.getByTestId('today-day-editor')
    await editor.click()
    await page.keyboard.type('Plan the week\n')
    await page.keyboard.type('[ ] Call the printer')
    await expect(dayLine(page, 'Call the printer')).toHaveCount(1)
    // let go of the editor: the line is taken as typed
    await page.getByTestId('today-heading').click()
    await expect(railRow(page, 'Call the printer')).toHaveCount(1, { timeout: 10_000 })
    await expect(page.getByTestId('today-tasks-list').getByTestId('task-row').filter({ hasText: 'Call the printer' })).toHaveCount(1)
    const task = (await page.evaluate(() => window.yogurt.tasks.list({ done: false }))).find(t => t.text === 'Call the printer')!
    expect(task).toMatchObject({ source: 'note', meetingKind: 'day' })
    expect(ymd(new Date(task.dueAt!))).toBe(ymd(new Date()))

    // ticked in the rail with the day open: the open editor ticks the line and saves it
    await railRow(page, 'Call the printer').getByRole('checkbox').click()
    await expect(dayLine(page, 'Call the printer')).toHaveAttribute('data-checked', 'true')
    await page.getByTestId('nav-timeline').click()
    await page.getByTestId('nav-today').click()
    await expect(dayLine(page, 'Call the printer')).toHaveAttribute('data-checked', 'true', { timeout: 10_000 })

    // with the day closed, the app ticks the line itself
    await page.getByTestId('nav-timeline').click()
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.tasks.list())).find(t => t.text === 'Call the printer')?.done).toBe(true)
    await page.evaluate(id => window.yogurt.tasks.toggle(id, false), task.id)
    await page.getByTestId('nav-today').click()
    await expect(dayLine(page, 'Call the printer')).toHaveAttribute('data-checked', 'false', { timeout: 10_000 })
    await page.getByTestId('nav-timeline').click()
    await expect(railRow(page, 'Call the printer')).toHaveCount(1)
    await railRow(page, 'Call the printer').getByRole('checkbox').click()
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.tasks.list())).find(t => t.text === 'Call the printer')?.done).toBe(true)
    await page.getByTestId('nav-today').click()
    await expect(dayLine(page, 'Call the printer')).toHaveAttribute('data-checked', 'true', { timeout: 10_000 })
    // the day's text is there after a look at another day
    await page.getByRole('button', { name: 'Previous day' }).click()
    await expect(page.getByTestId('today-day-editor')).not.toContainText('Plan the week')
    await page.getByTestId('today-jump').click()
    await expect(page.getByTestId('today-day-editor')).toContainText('Plan the week')
  } finally { await app.close() }
})

test('a line typed in My notes is a task; rewriting a summary keeps a task\'s priority and reminder', async () => {
  const { app, page } = await launch()
  try {
    await fake(app, 'signals', { micApps: [], events: [] })
    await fake(app, 'signals', { micApps: [zoom], events: [] })
    await (await windowOf(app, '#prompt')).getByTestId('prompt-take-notes').click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    // typed while it records: a task of its own, never one of the summary's
    await page.getByTestId('note-mine').click()
    await page.keyboard.type('[ ] Ask Bo about the venue')
    // letting go of the editor takes the line as typed
    await page.getByTestId('note-transcript-toggle').click()
    await expect(railRow(page, 'Ask Bo about the venue')).toHaveCount(1, { timeout: 10_000 })
    await expect(page.getByTestId('transcript-line').filter({ hasText: 'The site goes live on Tuesday' })).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('note-stop').click()
    await page.getByTestId('note-summary-tab').click()
    await expect(page.getByTestId('note-enhanced')).toHaveAttribute('data-status', 'done', { timeout: 60_000 })

    const row = railRow(page, 'Share the launch plan with the team')
    await expect(row).toHaveCount(1, { timeout: 10_000 })
    await row.hover()
    await row.getByTestId('task-priority').click()
    await page.getByTestId('task-priority-1').click()
    await expect(row.getByRole('checkbox')).toHaveAttribute('data-priority', '1')
    await row.hover()
    await row.getByTestId('task-menu').click()
    await page.getByTestId('task-reminder').click()
    await expect(row.getByTestId('task-reminder-badge')).toBeVisible()
    const before = (await page.evaluate(() => window.yogurt.tasks.list())).find(t => t.text === 'Share the launch plan with the team')!
    expect(before.anchor).toMatch(/^[0-9a-z]{8}$/)

    await page.getByTestId('note-menu-button').click()
    await page.getByTestId('note-write-again').click()
    await page.getByTestId('note-write-again-confirm').click()
    await expect(page.getByTestId('note-enhanced')).toHaveAttribute('data-status', 'writing', { timeout: 30_000 })
    await expect(page.getByTestId('note-enhanced')).toHaveAttribute('data-status', 'done', { timeout: 60_000 })
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.tasks.list())).find(t => t.text === 'Share the launch plan with the team'), { timeout: 10_000 })
      .toMatchObject({ id: before.id, priority: 1, reminderId: 'fake-reminder', anchor: before.anchor })
    await expect(row.getByRole('checkbox')).toHaveAttribute('data-priority', '1')
    await expect(row.getByTestId('task-reminder-badge')).toBeVisible()
    // the typed task is still its own
    await expect(railRow(page, 'Ask Bo about the venue')).toHaveCount(1)
    // no anchor shows in the summary as text
    await expect(page.getByTestId('note-enhanced-editor')).not.toContainText('^t')
  } finally { await app.close() }
})

test('Today: what is left from earlier days moves to today, and the day\'s note sits under the list', async () => {
  const { app, page } = await launch()
  try {
    const yesterday = ymd(new Date(Date.now() - 86_400_000)), before = ymd(new Date(Date.now() - 3 * 86_400_000))
    await page.evaluate(async ([yesterday, before]) => {
      const add = async (text: string, day: string, priority: 0 | 1 | 2 | 3) => {
        const t = await window.yogurt.tasks.create({ text })
        await window.yogurt.tasks.moveToDay([t!.id], day)
        if (priority) await window.yogurt.tasks.update(t!.id, { priority })
      }
      await add('Send the invoice to Acme', yesterday, 1)
      await add('Review the hiring plan', yesterday, 2)
      await add('Book flights for the offsite', before, 3)
      await add('Renew the domain', before, 0)
    }, [yesterday, before])
    await page.getByTestId('nav-today').click()
    const card = page.getByTestId('today-rollover')
    await expect(card).toBeVisible()
    await expect(card.getByTestId('task-row')).toHaveCount(4)
    await card.getByTestId('task-row').filter({ hasText: 'Renew the domain' }).getByTestId('today-rollover-move').click()
    await expect(card.getByTestId('task-row')).toHaveCount(3)
    await expect(page.getByTestId('today-tasks-list').getByTestId('task-row').filter({ hasText: 'Renew the domain' })).toHaveCount(1)
    const editor = page.getByTestId('today-day-editor')
    await editor.click()
    await page.keyboard.type('Offsite prep\n[ ] Confirm the caterer\nPrint the agenda')
    await page.getByTestId('today-heading').click()
    await expect(page.getByTestId('today-tasks-list').getByTestId('task-row')).toHaveCount(3, { timeout: 10_000 })
    if (shots) {
      mkdirSync(shots, { recursive: true })
      await page.mouse.move(5, 5)
      const scroller = page.locator('[data-testid="today-page"] .buddy-scroll')
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme })
        await scroller.evaluate(el => { el.scrollTop = 0 })
        await page.waitForTimeout(500)
        await page.screenshot({ path: join(shots, `today-${theme}-1440-top.png`) })
        await scroller.evaluate(el => { el.scrollTop = el.scrollHeight })
        await page.waitForTimeout(400)
        await page.screenshot({ path: join(shots, `today-${theme}-1440-day-note.png`) })
      }
      await page.emulateMedia({ colorScheme: 'light' })
    }
    await card.getByTestId('today-rollover-all').click()
    await expect(card).toHaveCount(0)
    await expect(page.getByTestId('today-tasks-list').getByTestId('task-row')).toHaveCount(6)
  } finally { await app.close() }
})

test('Enter at the start of a task line keeps the task with its words; the new empty line becomes a task of its own', async () => {
  const { app, page } = await launch()
  try {
    await page.getByTestId('nav-today').click()
    await page.getByTestId('today-day-editor').click()
    await page.keyboard.type('[ ] Send the offer')
    await page.getByTestId('today-heading').click()
    await expect(railRow(page, 'Send the offer')).toHaveCount(1, { timeout: 10_000 })
    const before = (await page.evaluate(() => window.yogurt.tasks.list())).find(t => t.text === 'Send the offer')!
    await page.evaluate(id => window.yogurt.tasks.update(id, { priority: 1 }), before.id)
    // the line has its anchor in the editor too: the write that stamped it can't replace the line (and the caret) any more
    await expect(dayLine(page, 'Send the offer')).toHaveAttribute('data-anchor', before.anchor!, { timeout: 10_000 })
    await dayLine(page, 'Send the offer').locator('p').click()
    // to the line's start in one key (on macOS Home only scrolls), until the editor itself has the caret there: the key
    // moves the page's selection first, and an Enter before the editor reads it would split the line at its end
    const atStart = () => page.evaluate(() => {
      const editor = (document.querySelector('[data-testid=today-day-editor].ProseMirror, [data-testid=today-day-editor] .ProseMirror') as HTMLElement & { editor?: { state: { selection: { empty: boolean; $from: { parentOffset: number; parent: { textContent: string } } } } } }).editor
      const s = editor?.state.selection
      return !!s && s.empty && s.$from.parentOffset === 0 && s.$from.parent.textContent === 'Send the offer'
    })
    await expect.poll(async () => { await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home'); return atStart() }).toBe(true)
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('today-day-editor').locator('li.note-task-item')).toHaveCount(2)
    await page.getByTestId('today-heading').click()
    // the saved line with the words still carries the task's anchor
    const mine = () => page.evaluate(id => window.yogurt.notes.get(id), before.meetingId!).then(n => n?.mine ?? '')
    await expect.poll(mine, { timeout: 10_000 }).toContain(`Send the offer ^t${before.anchor}`)
    // Enter at the start: the new empty line sits before the words, not after them
    expect(await mine()).toMatch(new RegExp(`^- \\[ \\] +(\\^t[0-9a-z]{8})?\\n- \\[ \\] Send the offer \\^t${before.anchor}`, 'm'))
    await page.getByTestId('today-day-editor').locator('li.note-task-item:has(p > br.ProseMirror-trailingBreak) p').click()
    await page.keyboard.type('Buy milk')
    await page.getByTestId('today-heading').click()
    await expect(railRow(page, 'Buy milk')).toHaveCount(1, { timeout: 10_000 })
    const after = (await page.evaluate(() => window.yogurt.tasks.list())).filter(t => t.meetingKind === 'day')
    expect(after.filter(t => t.text === 'Send the offer')).toEqual([expect.objectContaining({ id: before.id, anchor: before.anchor, priority: 1 })])
    const milk = after.find(t => t.text === 'Buy milk')!
    expect(milk.id).not.toBe(before.id)
    expect(milk.priority ?? 0).toBe(0)
    const text = await mine()
    expect(text.indexOf('Buy milk')).toBeLessThan(text.indexOf('Send the offer'))
  } finally { await app.close() }
})

test('the day opened as a note offers no recording (it would leave its day)', async () => {
  const { app, page } = await launch()
  try {
    await page.getByTestId('nav-today').click()
    await page.getByTestId('today-day-editor').click()
    await page.keyboard.type('[ ] Water the plants')
    await page.getByTestId('today-heading').click()
    await expect(railRow(page, 'Water the plants')).toHaveCount(1, { timeout: 10_000 })
    await railRow(page, 'Water the plants').hover()
    await railRow(page, 'Water the plants').getByTestId('task-menu').click()
    await page.getByTestId('task-open-meeting').click()
    await page.getByTestId('note-menu-button').click()
    await expect(page.getByTestId('note-rename')).toBeVisible()
    await expect(page.getByTestId('note-menu-record')).toHaveCount(0)
  } finally { await app.close() }
})
