import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Phase 5: ⌘1…⌘9 by the new table, the blocks ("/", the bar, ⌥⌘1…⌥⌘7, ⌘/) and ⌘K's line read as a task. */
const main = join(import.meta.dirname, '../out/main/index.js')
/** screenshots (light and dark, 1440 wide) go here when set */
const shots = process.env.YOGURT_P5_SHOTS

async function launch(dir = mkdtempSync(join(tmpdir(), 'yogurt-quick-'))) {
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_FAKE_SHORTCUTS_HINT: '1', YOGURT_USER_DATA: dir } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1440, 900) })
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440)
  return { app, page }
}
async function shoot(page: Page, name: string, ready: () => Promise<void>) {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme })
    await ready()
    await page.waitForTimeout(350)
    await page.screenshot({ path: join(shots, `${name}-${theme}-1440.png`) })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}
const mine = (page: Page, id: string) => page.evaluate(id => window.yogurt.notes.get(id).then(n => n?.mine ?? ''), id)
const noteId = async (page: Page) => (await page.evaluate(() => window.yogurt.nav.current())).replace('/note/', '')

test('⌘1 … ⌘9 open the pages by the table; ⌘7 is Analytics and ⌥⌘1 is no page; no hint on a fresh profile', async () => {
  const { app, page } = await launch()
  try {
    await expect(page.getByTestId('shortcuts-changed')).toHaveCount(0)
    for (const [key, screen] of [['1', 'today-page'], ['2', 'upcoming-page'], ['3', 'calendar-page'], ['4', 'home'], ['5', 'tasks-page'],
      ['6', 'notes-page'], ['8', 'trash-page'], ['9', 'people-page']]) {
      await page.keyboard.press(`Meta+${key}`)
      await expect(page.getByTestId(screen)).toBeVisible()
    }
    await page.keyboard.press('Meta+7')
    await expect(page.getByTestId('analytics-page')).toBeVisible()
    await page.keyboard.press('Meta+Alt+1')
    await expect(page.getByTestId('people-page')).toBeVisible()
    // ⌘N makes the page's item: a task on the task pages, a note elsewhere
    await page.keyboard.press('Meta+5')
    await page.keyboard.press('Meta+n')
    await expect(page.getByTestId('search-input')).toHaveAttribute('placeholder', /^New task/)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('search')).toHaveCount(0)
    await page.keyboard.press('Meta+6')
    await page.keyboard.press('Meta+n')
    await expect(page.getByTestId('note-mine')).toBeVisible()
    // ⌃⌘R records
    await page.keyboard.press('Meta+4')
    await page.keyboard.press('Control+Meta+r')
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await page.getByTestId('note-stop').click()
    // the shortcut list says the same
    await page.keyboard.press('Meta+/')
    const row = (label: string) => page.getByTestId('shortcut-row').filter({ has: page.getByText(label, { exact: true }) }).first()
    for (const [label, keys] of [['Today', '⌘1'], ['Upcoming', '⌘2'], ['Calendar', '⌘3'], ['Meetings', '⌘4'], ['Tasks', '⌘5'], ['Notes', '⌘6'], ['Trash', '⌘8'], ['People', '⌘9'],
      ['Ask Buddy', '⇧⌘A'], ['New task', '⌃⌘T'], ['New note', '⌥⌘N'], ['Start recording', '⌃⌘R'], ['More blocks', '⌘/'], ['Actual Size', '⌘0']]) await expect(row(label)).toContainText(keys)
    await shoot(page, 'shortcuts', async () => { await expect(page.getByTestId('shortcuts-dialog')).toBeVisible() })
    await page.keyboard.press('Escape')
    // seconds in, still no hint: this profile is new
    await expect(page.getByTestId('shortcuts-changed')).toHaveCount(0)
  } finally { await app.close() }
})

test('a profile in use before the update is told once that the shortcuts changed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-quick-'))
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ theme: 'light' }))
  const first = await launch(dir)
  try {
    const hint = first.page.getByTestId('shortcuts-changed')
    await expect(hint).toContainText('⌘1 is Today, ⌘4 is Meetings')
    await first.page.getByTestId('shortcuts-changed-show').click()
    await expect(first.page.getByTestId('shortcuts-dialog')).toBeVisible()
  } finally { await first.app.close() }
  const again = await launch(dir)
  try {
    await again.page.waitForTimeout(1500)
    await expect(again.page.getByTestId('shortcuts-changed')).toHaveCount(0)
  } finally { await again.app.close() }
})

test('the blocks: "/" by keyboard, the bar, ⌥⌘1 … ⌥⌘7 and ⌘/; each is in the saved Markdown', async () => {
  const { app, page } = await launch()
  try {
    // ⌥⌘N: a new note, open
    // finished meetings to link (Budget review among them), with Ann Lee at some
    await app.evaluate(() => (globalThis as unknown as { __fake__: { manyMeetings(o: { n: number; clean: boolean }): void } }).__fake__.manyMeetings({ n: 6, clean: true }))
    await page.keyboard.press('Meta+Alt+n')
    const editor = page.getByTestId('note-mine')
    await expect(editor).toBeVisible()
    const id = await noteId(page)
    await editor.click()
    await expect(page.getByTestId('block-bar')).toBeVisible()
    // "/" opens the menu; letters narrow it; arrows move; Escape leaves the "/" as typed
    await page.keyboard.type('/')
    const menu = page.getByTestId('block-menu')
    await expect(menu).toBeVisible()
    await expect(menu.getByTestId('block-option')).toHaveCount(13)
    await shoot(page, 'slash-menu', async () => { await expect(menu).toBeVisible() })
    await page.keyboard.type('head')
    await expect(menu.getByTestId('block-option')).toHaveCount(3)
    await page.keyboard.press('ArrowDown')
    await expect(menu.locator('[aria-selected=true]')).toHaveAttribute('data-block', 'heading2')
    // the editor names the open menu and its chosen row, for a screen reader
    await expect(editor).toHaveAttribute('aria-expanded', 'true')
    await expect(editor).toHaveAttribute('aria-activedescendant', (await menu.locator('[aria-selected=true]').getAttribute('id'))!)
    await expect(editor).toHaveAttribute('aria-controls', (await menu.getByRole('listbox').getAttribute('id'))!)
    await page.keyboard.press('Enter')
    await expect(menu).toHaveCount(0)
    await expect(editor).not.toHaveAttribute('aria-expanded', 'true')
    await expect(editor).not.toHaveAttribute('aria-activedescendant')
    await page.keyboard.type('Plan')
    await expect.poll(() => mine(page, id)).toBe('## Plan')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/zzz')
    await expect(page.getByTestId('block-menu-empty')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace')
    // ⌥⌘1 a task, ⌥⌘7 a quote
    await page.keyboard.type('Send the deck')
    await page.keyboard.press('Meta+Alt+1')
    await expect.poll(() => mine(page, id)).toMatch(/^## Plan\n- \[ \] Send the deck \^t[0-9a-z]{8}$/)
    await page.keyboard.press('Enter'); await page.keyboard.press('Enter')
    await page.keyboard.type('Said in the room')
    await page.keyboard.press('Meta+Alt+7')
    await expect.poll(() => mine(page, id)).toContain('\n> Said in the room')
    // ⌥⌘2 after a word: a meeting link, the menu lists only meetings
    await page.keyboard.press('Enter'); await page.keyboard.press('Enter')
    await page.keyboard.type('Prep')
    await page.keyboard.press('Meta+Alt+2')
    // a person by that name is no meeting: nothing to link here
    await page.keyboard.type('Ann', { delay: 20 })
    await expect(page.getByTestId('mention-empty')).toBeVisible()
    for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace')
    await page.keyboard.type('Budget', { delay: 20 })
    const links = page.getByTestId('mention-menu').getByTestId('mention-option')
    await expect(links.filter({ hasText: 'Budget review' }).first()).toBeVisible()
    await expect(editor).toHaveAttribute('aria-activedescendant', (await links.first().getAttribute('id'))!)
    expect(new Set(await links.evaluateAll((els) => els.map((el) => el.getAttribute('data-kind'))))).toEqual(new Set(['meeting']))
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('mention-menu')).toHaveCount(0)
    await expect.poll(() => mine(page, id)).toMatch(/\nPrep \[Budget review\]\(meetingbuddy:\/\/meeting\/[^)]+\)/)
    // a typed "@" after it lists everything again: people too
    await page.keyboard.type('@Ann', { delay: 20 })
    await expect(links.filter({ hasText: 'Ann Lee' }).first()).toHaveAttribute('data-kind', 'person')
    await page.keyboard.press('Escape')
    for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace')
    // ⌘/ in the editor is More blocks (the shortcut list elsewhere); a divider from it
    await page.keyboard.press('Enter'); await page.keyboard.press('Enter')
    await page.keyboard.press('Meta+/')
    await expect(menu).toBeVisible()
    await expect(page.getByTestId('shortcuts-dialog')).toHaveCount(0)
    await expect(menu.getByTestId('block-option')).toHaveCount(13)
    while (await menu.locator('[aria-selected=true]').getAttribute('data-block') !== 'divider') await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(menu).toHaveCount(0)
    await expect.poll(() => mine(page, id)).toContain('\n---')
    // the bar's table: Markdown with a header row
    await page.getByTestId('block-bar-table').click()
    await expect(editor.locator('table')).toHaveCount(1)
    await expect.poll(() => mine(page, id)).toContain('| --- | --- | --- |')
    await shoot(page, 'block-bar', async () => { await editor.locator('table td').first().click(); await expect(page.getByTestId('block-bar')).toBeVisible() })
    // in a table cell only text and links are offered
    await editor.locator('table td').first().click()
    await page.keyboard.type('/')
    await expect(menu.getByTestId('block-option')).toHaveCount(3)
    await page.keyboard.press('Escape')
    // More from the bar
    await page.getByTestId('block-bar-more').click()
    await expect(menu).toContainText('More blocks')
    await shoot(page, 'more-blocks', async () => { await expect(menu).toBeVisible() })
  } finally { await app.close() }
})

test('a line with a date, priority or person offers a task above the results; Return on that row adds it, plain Return never does', async () => {
  const { app, page } = await launch()
  try {
    const tasks = () => page.evaluate(() => window.yogurt.tasks.list())
    const before = (await tasks()).length
    // words only: no task row
    await page.keyboard.press('Meta+k')
    const input = page.getByTestId('search-input')
    await input.fill('Buy milk')
    await expect(page.getByTestId('search-primary-hint')).toBeVisible()
    await expect(page.getByTestId('search-create')).toHaveCount(0)
    // the dropdown hangs from the pill, at its width
    // (once its opening scale has settled)
    const pill = (await page.getByTestId('search-open').boundingBox())!
    await expect.poll(async () => { const panel = (await page.getByTestId('search').boundingBox())!; return Math.max(Math.abs(panel.width - pill.width), Math.abs(panel.x - pill.x)) }).toBeLessThanOrEqual(1)
    // a smart line: the preview row says what it would make, and Return elsewhere leaves it be
    await input.fill('Call Anna tomorrow 10:00 !!')
    const create = page.getByTestId('search-create')
    await expect(create).toContainText('Task: Call Anna')
    await expect(create).toContainText('Tomorrow')
    await expect(create).toContainText('High')
    await expect(page.locator('#search-results')).toHaveAttribute('aria-busy', 'false')
    await expect(create).toHaveAttribute('aria-selected', 'false')
    await shoot(page, 'smart-input', async () => { await expect(create).toBeVisible() })
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('search')).toHaveCount(0)
    await page.waitForTimeout(300)
    expect((await tasks()).length).toBe(before)
    // priority or person alone: offered too, still never the default
    for (const line of ['Fix login bug !!', 'Prepare slides ! @maria']) {
      await page.keyboard.press('Escape')
      await page.keyboard.press('Meta+4')
      await page.keyboard.press('Meta+k')
      await input.fill(line)
      await expect(create).toBeVisible()
      await expect(page.locator('#search-results')).toHaveAttribute('aria-busy', 'false')
      await expect(create).toHaveAttribute('aria-selected', 'false')
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('search')).toHaveCount(0)
      await page.waitForTimeout(300)
      expect((await tasks()).length).toBe(before)
    }
    // Return on the preview row adds it, with its date, time and priority
    await page.keyboard.press('Escape')
    await page.keyboard.press('Meta+4')
    await page.keyboard.press('Meta+k')
    await input.fill('Call Anna tomorrow 10:00 !!')
    await expect(create).toBeVisible()
    // once the results are in, so the selection stays where the arrows put it
    await expect(page.locator('#search-results')).toHaveAttribute('aria-busy', 'false')
    while (await create.getAttribute('aria-selected') !== 'true') await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('smart-task-added')).toBeVisible()
    await expect(page.getByTestId('search')).toHaveCount(0)
    const added = (await tasks()).find(x => x.text === 'Call Anna')!
    const d = new Date(); const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 10).getTime()
    expect(added).toMatchObject({ priority: 1, dueAt: at, hasDueTime: true })
    // ⌃⌘T: the line is the task, Return adds it
    await page.keyboard.press('Control+Meta+t')
    await expect(input).toBeFocused()
    await input.fill('Pay rent ! @sam')
    await expect(create).toHaveAttribute('aria-selected', 'true')
    await shoot(page, 'new-task', async () => { await expect(create).toBeVisible() })
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await tasks()).find(x => x.text === 'Pay rent')).toMatchObject({ priority: 2, owner: 'sam' })
  } finally { await app.close() }
})
