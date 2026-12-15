import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')
/** where the screenshots for review go (the design pass reads them); the test's own output folder when unset */
const SHOTS = process.env.P6_SHOTS

async function launch(theme: 'light' | 'dark') {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-panel-'))
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ welcomed: true, theme }))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_BACKGROUND: '1', YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
  app.context().setDefaultTimeout(15_000)
  const page = await app.firstWindow()
  await page.emulateMedia({ colorScheme: theme })
  await expect(page.getByTestId('home')).toBeVisible()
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
const shot = async (panel: Page, name: string, info: { outputPath(n: string): string }) => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  await panel.screenshot({ path: SHOTS ? join(SHOTS, name) : info.outputPath(name), animations: 'disabled' })
}

for (const theme of ['light', 'dark'] as const) test(`menu bar panel in ${theme}: tabs, a timestamped quick task while recording, ↗ into the main window`, async ({}, info) => {
  test.setTimeout(120_000)
  const { app, page } = await launch(theme)
  try {
    // no panel window until it is first opened: the main window stays the app's first
    expect(app.windows().filter((p) => p.url().includes('#panel'))).toHaveLength(0)
    // something to show: a task due today and a note
    await page.evaluate(async () => {
      const t = await window.yogurt.tasks.create({ text: 'Send the recap' })
      const noon = new Date(); noon.setHours(23, 0, 0, 0)
      await window.yogurt.tasks.update(t!.id, { dueAt: noon.getTime(), hasDueTime: true })
      await window.yogurt.tasks.create({ text: 'Book the room' })
    })
    await fake(app, 'panelOpen')
    const panel = await windowOf(app, '#panel')
    await panel.emulateMedia({ colorScheme: theme })
    await expect(panel.getByTestId('menu-panel')).toBeVisible()
    expect(await fake<{ open: boolean; bounds: { width: number; height: number } }>(app, 'panel')).toMatchObject({ open: true, bounds: { width: 380, height: 560 } })
    // not recording: it opens on Today
    await expect(panel.getByTestId('panel-tab-today')).toHaveAttribute('aria-selected', 'true')
    await expect(panel.getByTestId('panel-today').getByText('Send the recap')).toBeVisible()
    await expect(panel.getByRole('tab')).toHaveText(['Now', 'Today', 'Calendar', 'Tasks', 'Notes'])
    // agent features live in Settings only
    await expect(panel.getByText(/agent/i)).toHaveCount(0)
    await shot(panel, `panel-today-${theme}.png`, info)
    for (const [tab, card] of [['calendar', 'panel-calendar'], ['tasks', 'panel-tasks'], ['notes', 'panel-notes'], ['now', 'panel-now']] as const) {
      await panel.getByTestId(`panel-tab-${tab}`).click()
      await expect(panel.getByTestId(card)).toBeVisible()
      await shot(panel, `panel-${tab}-${theme}.png`, info)
    }
    await expect(panel.getByTestId('panel-now-empty')).toBeVisible()
    await panel.getByTestId('panel-tab-tasks').click()
    await expect(panel.getByTestId('panel-group-today')).toContainText('Send the recap')
    await expect(panel.getByTestId('panel-group-someday')).toContainText('Book the room')
    // the search field looks across tasks, events and notes
    await panel.getByTestId('panel-search').fill('recap')
    await expect(panel.getByTestId('panel-search-results').getByText('Send the recap')).toBeVisible()
    await panel.getByTestId('panel-search').fill('')

    // ↗ opens the page in the main window and closes the panel
    await panel.getByTestId('panel-open-in-main').click()
    await expect.poll(async () => (await fake<{ route: string }>(app, 'main')).route).toBe('/timeline')
    await expect.poll(async () => (await fake<{ open: boolean }>(app, 'panel')).open).toBe(false)
    await expect(page.getByTestId('tasks-page')).toBeVisible()
    // a route the main window may not go to is refused
    expect(await panel.evaluate(() => window.yogurt.panel.openInMain('https://example.com'))).toBe(false)

    // recording: the panel opens on Now, and a quick task carries the time into the recording
    await fake(app, 'go', '')
    await expect(page.getByTestId('home')).toBeVisible()
    await page.locator('#workspace-actions').getByRole('button', { name: 'Record', exact: true }).click()
    await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
    await page.waitForTimeout(2200)
    await fake(app, 'panelOpen')
    await expect(panel.getByTestId('panel-tab-now')).toHaveAttribute('aria-selected', 'true')
    await expect(panel.getByTestId('panel-now')).toBeVisible()
    await expect(panel.getByTestId('panel-elapsed')).not.toHaveText('0:00')
    await panel.getByTestId('panel-quick-task').fill('Follow up with Ann')
    await panel.getByTestId('panel-quick-task').press('Enter')
    await expect(panel.getByTestId('panel-quick-task-added')).toHaveText(/^Added at \d+:\d\d$/)
    const meetingId = await panel.evaluate(async () => (await window.yogurt.panel.now())!.id)
    const added = await page.evaluate(async (id) => (await window.yogurt.tasks.list({ meetingId: id })).find((t) => t.text === 'Follow up with Ann'), meetingId)
    expect(added?.body).toMatch(/^⏱ \d+:\d\d$/)
    expect(Number(added!.body!.slice(2).split(':')[0]) * 60 + Number(added!.body!.split(':')[1])).toBeGreaterThanOrEqual(2)
    // the latest transcript lines follow the recording
    await expect(panel.getByTestId('panel-line').first()).toBeVisible({ timeout: 40_000 })
    await shot(panel, `panel-now-recording-${theme}.png`, info)
    // ↗ on Now opens the recording's note
    await panel.getByTestId('panel-open-in-main').click()
    await expect.poll(async () => (await fake<{ route: string }>(app, 'main')).route).toBe(`/note/${meetingId}`)
    // losing focus closes it
    await fake(app, 'panelOpen')
    await fake(app, 'panelBlur')
    expect((await fake<{ open: boolean }>(app, 'panel')).open).toBe(false)
    await page.getByTestId('note-stop').click()

    // a task falling due: one notification, the badge counts today's and overdue tasks
    await fake(app, 'dueRefresh')
    // only a time passing between two checks is announced: one already past when set stays quiet
    await page.evaluate(async () => {
      const past = await window.yogurt.tasks.create({ text: 'Already past' })
      await window.yogurt.tasks.update(past!.id, { dueAt: Date.now() - 60_000, hasDueTime: true })
      const t = await window.yogurt.tasks.create({ text: 'Due right now' })
      await window.yogurt.tasks.update(t!.id, { dueAt: Date.now() + 1500, hasDueTime: true })
    })
    await page.waitForTimeout(2000)
    await fake(app, 'dueRefresh')
    await fake(app, 'dueRefresh')
    const notices = await fake<Array<{ body: string; kind: string }>>(app, 'dueNotices')
    expect(notices.filter((n) => n.body === 'Due right now')).toHaveLength(1)
    expect(notices.filter((n) => n.body === 'Already past')).toHaveLength(0)
    expect(await fake<number>(app, 'dueBadge')).toBe(3)

    // Settings: the panel on, due-task notifications on, the briefing off, the badge on
    await page.keyboard.press('Meta+Comma')
    await expect(page.getByTestId('settings')).toBeVisible()
    await page.getByTestId('settings-nav-notifications').click()
    await expect(page.getByTestId('due-tasks-toggle')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('daily-briefing-toggle')).toHaveAttribute('aria-checked', 'false')
    await expect(page.getByTestId('dock-badge-toggle')).toHaveAttribute('aria-checked', 'true')
    await page.getByTestId('daily-briefing-toggle').click()
    await expect(page.getByTestId('daily-briefing-time')).toHaveValue('08:30')
    await page.getByTestId('dock-badge-toggle').click()
    await expect.poll(() => fake<number>(app, 'dueBadge')).toBe(0)
    await page.screenshot({ path: SHOTS ? join(SHOTS, `settings-notifications-${theme}.png`) : info.outputPath('settings-notifications.png'), animations: 'disabled' })
    await page.getByTestId('settings-nav-general').click()
    await expect(page.getByTestId('menu-panel-toggle')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('panel-shortcut-toggle')).toHaveAttribute('aria-checked', 'false')
    await page.getByTestId('menu-panel-toggle').scrollIntoViewIfNeeded()
    await page.screenshot({ path: SHOTS ? join(SHOTS, `settings-general-${theme}.png`) : info.outputPath('settings-general.png'), animations: 'disabled' })
  } finally {
    await app.close()
  }
})

test('ticking a task in the panel ticks its line in the note open in the main window, and the editor keeps it', async () => {
  test.setTimeout(90_000)
  const { app, page } = await launch('light')
  try {
    await page.getByTestId('nav-today').click()
    const editor = page.getByTestId('today-day-editor')
    await editor.click()
    await page.keyboard.type('Plan\n')
    await page.keyboard.type('[ ] Call the printer')
    await page.getByTestId('today-heading').click()
    const line = editor.locator('li.note-task-item').filter({ hasText: 'Call the printer' })
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.tasks.list({ done: false }))).some((t) => t.text === 'Call the printer'), { timeout: 10_000 }).toBe(true)
    await fake(app, 'panelOpen', 'today')
    const panel = await windowOf(app, '#panel')
    const row = panel.getByTestId('panel-today').getByTestId('panel-task').filter({ hasText: 'Call the printer' })
    await row.getByRole('checkbox').click()
    await expect(line).toHaveAttribute('data-checked', 'true')
    // typing on in the open note keeps the tick
    await editor.locator('p').filter({ hasText: 'Plan' }).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' ahead')
    await page.getByTestId('today-heading').click()
    await page.waitForTimeout(1500)
    expect((await page.evaluate(() => window.yogurt.tasks.list())).find((t) => t.text === 'Call the printer')?.done).toBe(true)
    await expect(line).toHaveAttribute('data-checked', 'true')
  } finally {
    await app.close()
  }
})
