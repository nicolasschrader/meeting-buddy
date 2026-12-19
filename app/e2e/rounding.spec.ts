import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { openFromCorner } from './cornerNavigation'

/** Phase 7: Favorites, a Trash for tasks, Analytics, Markdown import and CSV export */
const main = join(import.meta.dirname, '../out/main/index.js')
/** screenshots (light and dark, 1440 wide) go here when set */
const shots = process.env.YOGURT_P7_SHOTS

async function launch(env: Record<string, string> = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-rounding-'))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ welcomed: true }))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: profile, ...env } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1440, 900) })
  return { app, page }
}
const meetings = (app: ElectronApplication, n: number) =>
  app.evaluate((_e, n) => (globalThis as unknown as { __fake__: { manyMeetings: (n: number) => unknown } }).__fake__.manyMeetings(n), n)
const go = (app: ElectronApplication, route: string) =>
  app.evaluate((_e, route) => (globalThis as unknown as { __fake__: { go: (r: string) => void } }).__fake__.go(route), route)
async function shoot(page: Page, name: string, ready: () => Promise<void>) {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await ready()
    await page.screenshot({ path: join(shots, `${name}-${scheme}.png`), animations: 'disabled' })
  }
  await page.emulateMedia({ colorScheme: null })
}
const openSettings = async (page: Page, section: string) => {
  await openFromCorner(page, 'settings-open')
  await page.getByTestId('settings-nav-' + section).click()
  await expect(page.getByTestId('settings-page-' + section)).toBeVisible()
}

test('a starred note, task and person show on the Favorites page and in the sidebar, newest first', async () => {
  const { app, page } = await launch()
  try {
    await meetings(app, 3)
    await page.reload()
    const note = { id: await page.evaluate(async () => { const id = await window.yogurt.notes.create(); await window.yogurt.meetings.rename(id, 'Garden plan'); return id }) }
    await page.evaluate(() => window.yogurt.tasks.create({ text: 'Water the roses' }))
    // a note: from its menu
    await go(app, `/note/${note.id}`)
    await expect(page.getByTestId('note')).toBeVisible()
    await page.getByTestId('note-menu-button').click()
    await expect(page.getByTestId('note-favorite')).toHaveAttribute('aria-pressed', 'false')
    await page.getByTestId('note-favorite').click()
    // a task: from its menu on the Tasks page
    await page.getByTestId('nav-timeline').click()
    const row = page.getByTestId('task-groups').getByTestId('task-row').filter({ hasText: 'Water the roses' })
    await row.getByTestId('task-menu').click()
    await page.getByTestId('task-favorite').click()
    // a person: from the star on their page
    const email = (await page.evaluate(() => window.yogurt.people.list())).find(p => p.email)!.email!
    await go(app, `/person/${encodeURIComponent(email)}`)
    await page.getByTestId('person-favorite').click()
    await expect(page.getByTestId('person-favorite')).toHaveAttribute('aria-pressed', 'true')

    await page.getByTestId('sidebar-favorites-open').click()
    await expect(page.getByTestId('favorites-page')).toBeVisible()
    await expect(page.getByTestId('favorite-row')).toHaveCount(3)
    expect(await page.getByTestId('favorite-row').evaluateAll(rows => rows.map(r => r.getAttribute('data-kind')))).toEqual(['person', 'task', 'note'])
    await expect(page.getByTestId('favorite-row').nth(2)).toContainText('Garden plan')
    await expect(page.getByTestId('sidebar-favorite')).toHaveCount(3)
    await shoot(page, 'favorites', async () => { await expect(page.getByTestId('favorite-row')).toHaveCount(3) })
    // removing one takes it off both lists
    await page.getByTestId('favorite-row').filter({ hasText: 'Water the roses' }).getByTestId('favorite-remove').click()
    await expect(page.getByTestId('favorite-row')).toHaveCount(2)
    await expect(page.getByTestId('sidebar-favorite')).toHaveCount(2)
    await page.getByTestId('favorite-row').filter({ hasText: 'Garden plan' }).getByTestId('favorite-open').click()
    await expect(page.getByTestId('note')).toBeVisible()
    await expect(page.getByTestId('note')).toContainText('Garden plan')
  } finally { await app.close() }
})

test('a deleted task waits in Settings › Trash and comes back when restored', async () => {
  const { app, page } = await launch()
  try {
    await page.evaluate(() => window.yogurt.tasks.create({ text: 'Book the venue' }))
    await page.getByTestId('nav-timeline').click()
    const row = page.getByTestId('task-groups').getByTestId('task-row').filter({ hasText: 'Book the venue' })
    await row.getByTestId('task-menu').click()
    await page.getByTestId('task-delete').click()
    await expect(page.getByText('“Book the venue” moves to the Trash.')).toBeVisible()
    await page.getByTestId('task-delete-yes').click()
    await expect(row).toHaveCount(0)
    await expect(page.getByText('Moved to the Trash', { exact: true })).toBeVisible()

    await openSettings(page, 'trash')
    const trashed = page.getByTestId('trash-task')
    await expect(trashed).toHaveCount(1)
    await expect(trashed).toContainText('Book the venue')
    await expect(page.getByTestId('trash-page')).toContainText('Meetings, notes and tasks in the Trash are deleted for good after 30 days.')
    await shoot(page, 'trash-tasks', async () => { await expect(trashed).toHaveCount(1) })
    await trashed.hover()
    await trashed.getByTestId('trash-task-restore').click()
    await expect(trashed).toHaveCount(0)
    expect((await page.evaluate(() => window.yogurt.tasks.list({ done: false }))).map(t => t.text)).toContain('Book the venue')
    // /trash still lands on the same section
    await page.keyboard.press('Escape')
    await go(app, '/trash')
    await expect(page.getByTestId('settings-page-trash')).toBeVisible()
  } finally { await app.close() }
})

test('Analytics counts meetings, hours and tasks from what is stored', async () => {
  const { app, page } = await launch()
  try {
    await meetings(app, 40)
    await page.evaluate(() => window.yogurt.tasks.create({ text: 'Send the agenda' }))
    await page.reload()
    await go(app, '/settings/analytics')
    const analytics = page.getByTestId('analytics-page')
    await expect(analytics).toBeVisible()
    await expect(analytics.getByRole('button', { name: '14d', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(analytics.locator('.time-chart li')).toHaveCount(14)
    await analytics.getByRole('button', { name: '8w', exact: true }).click()
    await expect(analytics.locator('.time-chart li')).toHaveCount(56)
    const data = await page.evaluate(() => window.yogurt.analytics.get(8))
    const sum = data.weeks.reduce((n, w) => n + w.meetings, 0)
    await expect(page.getByTestId('analytics-meetings-value')).toHaveText(String(sum))
    await expect(page.getByTestId('analytics-week')).toHaveCount(8)
    expect(await page.getByTestId('analytics-week').evaluateAll(rows => rows.reduce((n, r) => n + Number(r.getAttribute('data-meetings')), 0))).toBe(sum)
    expect(data.tasks.created).toBeGreaterThan(0)
    await expect(page.getByTestId('analytics-tasks-created')).toContainText(String(data.tasks.created))
    await shoot(page, 'analytics', async () => { await expect(analytics).toBeVisible() })
  } finally { await app.close() }
})

test('Markdown files are previewed, then added as notes whose "- [ ]" lines are tasks; tasks export as CSV', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-md-'))
  const files = ['retro.md', 'ideas.md', 'skip.md'].map(name => join(dir, name))
  writeFileSync(files[0], '---\ntitle: Sprint retro\n---\nWhat went well\n\n- [ ] Fix the build\n- [x] Ship the beta\n')
  writeFileSync(files[1], '# Product ideas\n\n- [ ] Try dark covers\n')
  writeFileSync(files[2], 'Not this one\n- [ ] Never imported\n')
  const csv = join(dir, 'tasks.csv')
  const { app, page } = await launch({ YOGURT_MARKDOWN_PATHS: files.join(delimiter), YOGURT_CSV_PATH: csv })
  try {
    await openSettings(page, 'data')
    await page.getByTestId('markdown-import-pick').click()
    const preview = page.getByTestId('markdown-import-preview')
    await expect(preview).toBeVisible()
    await expect(page.getByTestId('markdown-import-file')).toHaveCount(3)
    await expect(page.getByTestId('markdown-import-file').nth(0)).toContainText('Sprint retro')
    await expect(page.getByTestId('markdown-import-file').nth(1)).toContainText('Product ideas')
    await shoot(page, 'markdown-preview', async () => { await expect(preview).toBeVisible() })
    await page.getByTestId('markdown-import-file').nth(2).getByRole('checkbox').uncheck()
    await page.getByTestId('markdown-import-run').click()
    await expect(page.getByTestId('markdown-import-said')).toContainText('Added 2 notes.')
    const notes = await page.evaluate(() => window.yogurt.notes.list())
    const titles = notes.map(n => n.title)
    expect(titles).toEqual(expect.arrayContaining(['Sprint retro', 'Product ideas']))
    expect(titles).not.toContain('skip')
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.tasks.list({}))).map(t => t.text).sort())
      .toEqual(expect.arrayContaining(['Fix the build', 'Try dark covers']))
    const open = await page.evaluate(() => window.yogurt.tasks.list({}))
    expect(open.map(t => t.text)).not.toContain('Never imported')
    // picked again: the two made before say so and are left unticked
    await page.getByTestId('markdown-import-pick').click()
    const again = page.getByTestId('markdown-import-file')
    await expect(again).toHaveCount(3)
    for (const i of [0, 1]) {
      await expect(again.nth(i)).toContainText('Imported before')
      await expect(again.nth(i).getByRole('checkbox')).not.toBeChecked()
    }
    await expect(again.nth(2)).not.toContainText('Imported before')
    await shoot(page, 'markdown-again', async () => { await expect(again).toHaveCount(3) })
    await page.getByTestId('markdown-import-cancel').click()

    await page.getByTestId('settings-nav-tasks').click()
    await page.getByTestId('tasks-export-csv').click()
    await expect(page.getByTestId('tasks-csv-said')).toBeVisible()
    const text = readFileSync(csv, 'utf8').replace(/^﻿/, '')
    const lines = text.trim().split('\r\n')
    expect(lines[0]).toBe('Task,Done,Priority,Due,Owner,Email,Kind,From,From date,Created,Completed,Notes')
    expect(lines.some(l => l.startsWith('Fix the build,'))).toBe(true)
    expect(lines.some(l => l.startsWith('Try dark covers,'))).toBe(true)
  } finally { await app.close() }
})

test('Settings search finds the rows of the new sections', async () => {
  const { app, page } = await launch()
  try {
    // Empty Trash is there only with something in the Trash
    await page.evaluate(async () => { const task = await window.yogurt.tasks.create({ text: 'Old errand' }); await window.yogurt.tasks.delete(task!.id) })
    await openFromCorner(page, 'settings-open')
    const sidebar = page.getByTestId('settings-sheet')
    const filter = page.getByRole('textbox', { name: 'Search settings' })
    for (const [query, row, section] of [
      ['theme', 'Theme', 'appearance'], ['csv', 'Export tasks as CSV', 'tasks'], ['markdown', 'Import Markdown', 'data'],
      ['ai apps', 'AI apps', 'ai'], ['updates', 'Updates', 'about'], ['meetings per week', 'Meetings per week', 'analytics'],
      ['without notes', 'Meetings without notes', 'analytics'], ['keyboard', 'Keyboard shortcuts', 'shortcuts'],
      ['calendars', 'Calendars', 'calendar'], ['empty trash', 'Empty Trash', 'trash'],
    ] as const) {
      await filter.fill(query)
      const result = sidebar.locator('.settings-nav-result').filter({ hasText: row }).first()
      await expect(result).toBeVisible()
      await result.click()
      await expect(page.getByTestId('settings-page-' + section)).toBeVisible()
    }
  } finally { await app.close() }
})
