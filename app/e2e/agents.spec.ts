import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Phase 8: Ask Buddy in the right-hand card, and the changes it proposes, applied or rejected by the person */
const main = join(import.meta.dirname, '../out/main/index.js')
/** screenshots (light and dark, 1440 wide) go here when set */
const shots = process.env.YOGURT_P8_SHOTS

async function launch() {
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-agents-'))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ welcomed: true }))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1440, 900) })
  await expect(page.getByTestId('inbox-rail')).toBeVisible()
  return { app, page }
}
const propose = (app: ElectronApplication, tool: string, args: Record<string, unknown>) =>
  app.evaluate((_e, o) => (globalThis as unknown as { __fake__: { propose: (o: unknown) => string } }).__fake__.propose(o), { tool, args })
const fake = (app: ElectronApplication, fn: string, arg?: unknown) =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const)
const openAiView = async (page: Page) => {
  await page.getByTestId('rail-view-menu').click()
  await page.getByTestId('rail-view-ai').click()
  await expect(page.getByTestId('ai-panel')).toBeVisible()
}
async function shoot(page: Page, name: string) {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.screenshot({ path: join(shots, `${name}-${scheme}.png`), animations: 'disabled' })
  }
  await page.emulateMedia({ colorScheme: null })
}
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

test('Ask Buddy is a view of the right-hand card: the app\'s mark, the model by name, suggestions; the name opens Settings › AI', async () => {
  const { app, page } = await launch()
  try {
    await openAiView(page)
    const panel = page.getByTestId('ai-panel')
    await expect(page.getByTestId('rail-view-menu')).toHaveText('Ask Buddy')
    await expect(panel.getByTestId('logo')).toBeVisible()
    await expect(panel.getByTestId('ai-panel-model')).toHaveText('On this Mac')
    await expect(panel.getByTestId('chat-suggestion')).toHaveCount(3)
    await expect(panel.getByTestId('chat-input')).toBeVisible()
    // usage only: setting up agents, webhooks or AI apps lives in Settings
    await expect(panel.getByTestId('ai-apps')).toHaveCount(0)
    await expect(panel.getByText(/webhook/i)).toHaveCount(0)
    await shoot(page, 'ai-panel')
    // the view is kept for the next visit
    await page.reload()
    await expect(page.getByTestId('ai-panel')).toBeVisible()
    await page.getByTestId('ai-panel-model').click()
    await expect(page.getByTestId('settings-overlay')).toBeVisible()
    await expect(page.getByTestId('settings-page-ai')).toBeVisible()
    await expect(page.getByTestId('assistant-confirm-toggle')).toHaveAttribute('aria-checked', 'true')
  } finally { await app.close() }
})

test('a proposed change waits on its card: Apply does exactly it, Reject leaves things as they were', async () => {
  const { app, page } = await launch()
  try {
    await openAiView(page)
    const today = ymd(new Date())
    expect(await propose(app, 'append_to_note', { date: today, markdown: '- [ ] Call the printer' })).toContain('waits for the person')
    const card = page.getByTestId('proposed-changes')
    const first = card.getByTestId('proposed-change').first()
    await expect(first).toHaveAttribute('data-status', 'pending')
    await expect(first).toContainText('Add to note')
    await expect(first).toContainText('Today')
    await expect(first).not.toContainText(today)
    await expect(first.getByTestId('proposed-text')).toContainText('- [ ] Call the printer')
    // nothing changed before Apply
    expect((await page.evaluate(() => window.yogurt.tasks.list({ done: false }))).map(t => t.text)).toEqual([])
    await first.getByTestId('proposed-apply').click()
    await expect(first).toHaveAttribute('data-status', 'applied')
    await expect(first.getByRole('status')).toHaveText('Applied')
    const task = (await page.evaluate(() => window.yogurt.tasks.list({ done: false }))).find(t => t.text === 'Call the printer')!
    expect(task).toMatchObject({ source: 'note', meetingKind: 'day' })

    await propose(app, 'complete_task', { id: task.id })
    await propose(app, 'update_task', { id: task.id, trash: true })
    const trash = card.getByTestId('proposed-change').first(), tick = card.getByTestId('proposed-change').nth(1)
    await expect(trash).toContainText('Move to Trash')
    await expect(trash).toContainText('Call the printer')
    await expect(tick).toContainText('Mark done')
    await shoot(page, 'ai-panel-proposed')
    await trash.getByTestId('proposed-reject').click()
    await expect(trash).toHaveAttribute('data-status', 'rejected')
    await expect(trash.getByTestId('proposed-apply')).toHaveCount(0)
    await tick.getByTestId('proposed-apply').click()
    await expect(tick).toHaveAttribute('data-status', 'applied')
    // ticked as the rail ticks it: the day's line is ticked too, and the task was never binned
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.tasks.list({ done: true }))).map(t => t.text)).toEqual(['Call the printer'])
    expect(await page.evaluate(() => window.yogurt.tasks.trashed())).toEqual([])
    const day = await page.evaluate((key) => window.yogurt.days.note(key), today)
    const notes = await page.evaluate((id) => window.yogurt.notes.get(id), day!.id)
    expect(notes?.mine).toMatch(/^- \[x\] Call the printer/)
  } finally { await app.close() }
})

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

test('a note open beside the card takes an applied change in its editor; what is typed after it keeps both', async () => {
  const { app, page } = await launch()
  try {
    await page.keyboard.press(`${mod}+6`)
    await page.getByTestId('notes-empty-new').click()
    const editor = page.getByTestId('note-mine')
    await editor.click()
    await page.keyboard.type('Plan\n')
    await page.keyboard.type('[ ] Book the venue')
    // letting go of the editor takes the line as a task
    await openAiView(page)
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.tasks.list({ done: false }))).map(t => t.text), { timeout: 10_000 }).toEqual(['Book the venue'])
    const task = (await page.evaluate(() => window.yogurt.tasks.list({ done: false })))[0]
    const noteId = task.meetingId!
    await propose(app, 'update_task', { id: task.id, text: 'Book the big venue' })
    await propose(app, 'append_to_note', { id: noteId, markdown: '- [ ] Call the printer' })
    const card = page.getByTestId('proposed-changes')
    await card.getByTestId('proposed-change').nth(1).getByTestId('proposed-apply').click()
    await expect(card.getByTestId('proposed-change').nth(1)).toHaveAttribute('data-status', 'applied')
    await card.getByTestId('proposed-change').first().getByTestId('proposed-apply').click()
    await expect(card.getByTestId('proposed-change').first()).toHaveAttribute('data-status', 'applied')
    await expect(editor).toContainText('Book the big venue')
    await expect(editor).toContainText('Call the printer')
    // the added line is a task straight away, as one added with the note closed is
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.tasks.list({ done: false }))).map(t => t.text).sort(), { timeout: 10_000 }).toEqual(['Book the big venue', 'Call the printer'])
    // typed straight after: the editor's save keeps the change, nothing is undone
    await editor.click()
    await page.keyboard.press(`${mod}+ArrowDown`)
    await page.keyboard.type('\nRing the caterer')
    await expect(page.getByTestId('note-save-status')).toHaveAttribute('data-state', 'saved', { timeout: 10_000 })
    const kept = (mine: string | undefined, words: string[]) => words.every(w => mine?.includes(w))
    await expect.poll(async () => kept((await page.evaluate((id) => window.yogurt.notes.get(id), noteId))?.mine, ['Plan', 'Book the big venue', 'Call the printer', 'Ring the caterer']), { timeout: 10_000 }).toBe(true)
    expect((await page.evaluate((id) => window.yogurt.notes.get(id), noteId))?.mine).not.toContain('Book the venue')
    expect((await page.evaluate(() => window.yogurt.tasks.list({}))).find(t => t.id === task.id)?.text).toBe('Book the big venue')
  } finally { await app.close() }
})

test('Today open with no note for the day: an applied note shows there, and typing after it keeps it', async () => {
  const { app, page } = await launch()
  try {
    await page.getByTestId('nav-today').click()
    const editor = page.getByTestId('today-day-editor')
    await expect(editor).toBeVisible()
    await openAiView(page)
    const today = ymd(new Date())
    expect(await page.evaluate((key) => window.yogurt.days.note(key), today)).toBeNull()
    await propose(app, 'append_to_note', { date: today, markdown: '- [ ] Water the plants' })
    await page.getByTestId('proposed-change').first().getByTestId('proposed-apply').click()
    await expect(page.getByTestId('proposed-change').first()).toHaveAttribute('data-status', 'applied')
    await expect(editor).toContainText('Water the plants')
    // now the day has its note, open here: the next one goes through its editor
    await propose(app, 'append_to_note', { date: today, markdown: '- [ ] Call Ann' })
    await page.getByTestId('proposed-change').first().getByTestId('proposed-apply').click()
    await expect(page.getByTestId('proposed-change').first()).toHaveAttribute('data-status', 'applied')
    await expect(editor).toContainText('Call Ann')
    await editor.click()
    await page.keyboard.press(`${mod}+ArrowDown`)
    await page.keyboard.type('\nBuy stamps')
    const day = await page.evaluate((key) => window.yogurt.days.note(key), today)
    await expect.poll(async () => { const mine = (await page.evaluate((id) => window.yogurt.notes.get(id), day!.id))?.mine; return ['Water the plants', 'Call Ann', 'Buy stamps'].every(w => mine?.includes(w)) }, { timeout: 10_000 }).toBe(true)
  } finally { await app.close() }
})

test('the card shows the whole change: all of what goes into a note on asking, the note a task is for, a date taken away', async () => {
  const { app, page } = await launch()
  try {
    await fake(app, 'manyMeetings', { n: 1, clean: true })
    const [meeting] = await page.evaluate(() => window.yogurt.meetings.cards({ limit: 1 }))
    const task = (await page.evaluate(() => window.yogurt.tasks.create({ text: 'Old idea' })))!
    await openAiView(page)
    const long = `- [ ] ${'Ask about the venue and the menu. '.repeat(10)}Last words`
    await propose(app, 'append_to_note', { id: meeting.id, markdown: long })
    await propose(app, 'create_task', { text: 'Send the deck', meeting: meeting.id })
    await propose(app, 'update_task', { id: task.id, due: '' })
    const [undated, made, added] = [0, 1, 2].map(i => page.getByTestId('proposed-change').nth(i))
    await expect(undated).toContainText('No date')
    await expect(made.getByTestId('proposed-target')).toHaveText(meeting.title)
    await expect(added.getByTestId('proposed-text')).not.toContainText('Last words')
    await added.getByTestId('proposed-more').click()
    await expect(added.getByTestId('proposed-text')).toContainText('Last words')
    await expect(added.getByTestId('proposed-more')).toHaveCount(0)
    // a task's new words in full on asking; a description taken away and waiting ended are said too
    await propose(app, 'update_task', { id: task.id, text: `${'Call the venue about the menu. '.repeat(10)}End`, description: '', waiting: false })
    const changed = page.getByTestId('proposed-change').first()
    await expect(changed.getByTestId('proposed-text')).not.toContainText('End')
    await expect(changed).toContainText('No description')
    await expect(changed).toContainText('No longer waiting')
    await changed.getByTestId('proposed-more').click()
    await expect(changed.getByTestId('proposed-text')).toContainText('End')
    await shoot(page, 'ai-panel-card')
  } finally { await app.close() }
})
