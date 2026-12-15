import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const shots = process.env.YOGURT_LINK_SHOTS

async function launch() {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-links-')),
  } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible()
  // six finished meetings; Ann Lee (ann@example.com) is at four of them
  await app.evaluate(() => (globalThis as unknown as { __fake__: { manyMeetings(o: { n: number; clean: boolean }): void } }).__fake__.manyMeetings({ n: 6, clean: true }))
  return { app, page }
}
const size = (app: ElectronApplication, width: number) => app.evaluate(({ BrowserWindow }, w) => { BrowserWindow.getAllWindows()[0].setContentSize(w, 900) }, width)
async function shoot(page: Page, name: string, width: number) {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme })
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(shots, `${name}-${theme}-${width}.png`) })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}
/** "@" and some words in the open editor, then the suggestion with this text */
async function mention(page: Page, typed: string, pick: string, shot?: () => Promise<void>) {
  await page.keyboard.type(typed, { delay: 20 })
  const option = page.getByTestId('mention-menu').getByTestId('mention-option').filter({ hasText: pick })
  await expect(option.first()).toBeVisible()
  await expect(option.first()).toHaveAttribute('aria-selected', 'true')
  if (shot) await shot()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('mention-menu')).toHaveCount(0)
}

test('@ links a meeting and a person from a note; a chip opens it beside the page, the target says what links to it, and People has the person', async () => {
  const { app, page } = await launch()
  try {
    await size(app, 1440)
    await page.getByTestId('nav-notes').click()
    await page.getByTestId('notes-empty-new').click()
    const editor = page.getByTestId('note-mine')
    await editor.click()
    await page.keyboard.type('Prep for ', { delay: 10 })
    await mention(page, '@Budget', 'Budget review')
    await page.keyboard.type('with ', { delay: 10 })
    await mention(page, '@Ann', 'Ann Lee', async () => { await shoot(page, 'mention-menu', 1440); await size(app, 1100); await shoot(page, 'mention-menu', 1100); await size(app, 1440) })
    await page.keyboard.type('today')
    await expect(page.getByTestId('note-save-status')).toHaveAttribute('data-state', 'saved', { timeout: 10_000 })
    const meetingChip = editor.locator('a[href^="meetingbuddy://meeting/"]')
    await expect(meetingChip).toHaveText('Budget review')
    await expect(editor.locator('a[href="meetingbuddy://person/ann%40example.com"]')).toHaveText('Ann Lee')
    // typing on after a mention is not part of the link
    await expect(editor).toHaveText('Prep for Budget review with Ann Lee today')
    const href = (await meetingChip.getAttribute('href'))!

    // the chip opens the meeting in the panel; the page stays the note
    const heading = await page.getByTestId('workspace-heading').textContent()
    await meetingChip.click()
    const peek = page.getByTestId('peek')
    await expect(peek).toHaveAttribute('data-kind', 'meeting')
    await expect(page.getByTestId('peek-title')).toHaveText('Budget review')
    await expect(page.getByTestId('peek-notes')).toContainText('The Q3 budget stays as planned.')
    await expect(page.getByTestId('note-mine')).toBeVisible()
    await expect(page.getByTestId('workspace-heading')).toHaveText(heading!)
    await expect(page.getByTestId('inbox-rail')).toBeHidden()
    await page.getByTestId('peek-tab-linked').click()
    await expect(peek.getByTestId('linked-from-row')).toHaveCount(1)
    await shoot(page, 'peek-meeting', 1440)
    await size(app, 1100)
    await shoot(page, 'peek-meeting', 1100)
    await size(app, 1440)

    // ✕ gives the panel its lists back; the person chip opens the person
    await page.getByTestId('peek-close').click()
    await expect(page.getByTestId('inbox-rail')).toBeVisible()
    await editor.locator('a[href^="meetingbuddy://person/"]').click()
    await expect(peek).toHaveAttribute('data-kind', 'person')
    await expect(page.getByTestId('peek-title')).toHaveText('Ann Lee')
    await expect(peek.getByTestId('person-meeting')).toHaveCount(4)
    await expect(peek.getByTestId('linked-from-row')).toHaveCount(1)
    await shoot(page, 'peek-person', 1440)
    await size(app, 1100)
    await shoot(page, 'peek-person', 1100)
    await size(app, 1440)

    // a task row opens the task (closing gave the focus back to the note the chip is in)
    await page.getByTestId('peek-close').click()
    await expect(editor).toBeFocused()
    await page.getByTestId('task-quick-add').locator('input').fill('Send the agenda')
    await page.keyboard.press('Enter')
    await page.getByTestId('rail-tasks').getByTestId('task-peek').filter({ hasText: 'Send the agenda' }).click()
    await expect(peek).toHaveAttribute('data-kind', 'task')
    await expect(page.getByTestId('peek-title')).toHaveText('Send the agenda')
    // focus goes into the peek; its task menu has nothing for agents (they live in Settings)
    await expect(page.getByTestId('peek-title')).toBeFocused()
    await peek.getByTestId('task-menu').click()
    await expect(page.getByTestId('task-draft-email')).toBeVisible()
    await expect(page.getByTestId('task-send-agent')).toHaveCount(0)
    // Escape closes the menu first, then the peek, and focus goes back to the row that opened it
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('task-draft-email')).toHaveCount(0)
    await expect(peek).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(peek).toHaveCount(0)
    const opener = page.getByTestId('rail-tasks').getByTestId('task-peek').filter({ hasText: 'Send the agenda' })
    await expect(opener).toBeFocused()
    await page.getByTestId('rail-tasks').getByTestId('task-menu').first().click()
    await expect(page.getByTestId('task-draft-email')).toBeVisible()
    await expect(page.getByTestId('task-send-agent')).toHaveCount(0)
    await page.keyboard.press('Escape')

    // the panel's lists: Today holds only what is due today; adding is the Inbox's
    await page.getByTestId('rail-view-menu').click()
    await expect(page.getByTestId('rail-view-overdue')).toBeVisible()
    await shoot(page, 'rail-switcher', 1440)
    await page.getByTestId('rail-view-today').click()
    await expect(page.getByTestId('inbox-rail')).toHaveAttribute('data-view', 'today')
    await expect(page.getByTestId('rail-tasks').getByTestId('task-peek').filter({ hasText: 'Send the agenda' })).toHaveCount(0)
    await expect(page.getByTestId('inbox-rail').getByTestId('task-quick-add')).toHaveCount(0)
    await shoot(page, 'rail-today', 1440)
    await page.getByTestId('rail-view-menu').click()
    await page.getByTestId('rail-view-inbox').click()
    await expect(page.getByTestId('inbox-rail').getByTestId('task-quick-add')).toBeVisible()

    const inbox = page.getByTestId('chrome-inbox')
    await expect(inbox).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('chrome-rail').press('Enter')
    await expect(page.getByTestId('inbox-rail')).toHaveCount(0)
    await inbox.press('Enter')
    await expect(page.getByTestId('inbox-rail')).toHaveAttribute('data-view', 'inbox')

    // ↗ opens the meeting in full: its notes say what links to it, and that opens beside it
    await meetingChip.click()
    await page.getByTestId('peek-open').click()
    await expect(page.getByTestId('workspace-heading')).toHaveText('Budget review')
    await expect(page.getByTestId('peek')).toHaveCount(0)
    const linked = page.getByTestId('linked-from')
    await expect(linked).toBeVisible()
    await expect(linked.getByTestId('linked-from-row')).toHaveCount(1)
    await linked.scrollIntoViewIfNeeded()
    await shoot(page, 'meeting-linked-from', 1440)
    await linked.getByTestId('linked-from-row').click()
    await expect(peek).toHaveAttribute('data-kind', 'note')
    await expect(page.getByTestId('peek-notes')).toContainText('Prep for Budget review with Ann Lee today')

    // People: everyone met; Ann's page has her meetings, what links to her, and fields of her own
    await page.getByTestId('peek-close').click()
    await page.getByTestId('nav-people').click()
    await expect(page.getByTestId('people-page')).toBeVisible()
    await expect(page.getByTestId('person-card').first()).toContainText('Ann Lee')
    await expect(page.getByTestId('people-no-email')).toHaveText('People without an email address have no page of their own and can’t be linked yet.')
    await expect(page.getByTestId('person-card').filter({ hasText: 'Bo Park' })).toHaveAttribute('data-linkable', 'false')
    await shoot(page, 'people', 1440)
    await size(app, 1100)
    await shoot(page, 'people', 1100)
    await size(app, 1440)
    await page.getByTestId('person-card').filter({ hasText: 'Ann Lee' }).click()
    await expect(page.getByTestId('person-name')).toHaveText('Ann Lee')
    await expect(page.getByTestId('nav-people')).toHaveAttribute('aria-current', 'page')
    await expect(page.getByTestId('person-page').getByTestId('person-meeting')).toHaveCount(4)
    await expect(page.getByTestId('person-page').getByTestId('linked-from-row')).toHaveCount(1)
    await page.getByTestId('person-role').fill('Finance lead')
    await page.getByTestId('person-company').click()
    await page.getByTestId('nav-people').click()
    await expect(page.getByTestId('person-card').filter({ hasText: 'Ann Lee' })).toContainText('Finance lead')
    await page.getByTestId('person-card').filter({ hasText: 'Ann Lee' }).click()
    await expect(page.getByTestId('person-role')).toHaveValue('Finance lead')
    await shoot(page, 'person', 1440)
    await size(app, 1100)
    await shoot(page, 'person', 1100)

    // the app's address opens the meeting, from a terminal (the Mac's open-url) or a second launch (Windows, Linux)
    await size(app, 1440)
    await page.getByTestId('nav-notes').click()
    const emit = (event: string, url: string) => app.evaluate(({ app }, [e, u]) => {
      if (e === 'open-url') app.emit('open-url', { preventDefault() {} }, u)
      else app.emit('second-instance', {}, ['/Applications/Meeting Buddy.app', u], process.cwd())
    }, [event, url] as const)
    await emit('open-url', href)
    await expect(page.getByTestId('workspace-heading')).toHaveText('Budget review')
    await page.getByTestId('nav-notes').click()
    await emit('second-instance', 'meetingbuddy://person/ann%40example.com')
    await expect(page.getByTestId('person-name')).toHaveText('Ann Lee')
    // an address that is not one of the app's, or names nothing, opens nothing
    await emit('open-url', 'meetingbuddy://meeting/no-such-meeting')
    await emit('open-url', 'meetingbuddy://settings/connections')
    await page.waitForTimeout(300)
    await expect(page.getByTestId('person-name')).toHaveText('Ann Lee')

    // too narrow for the panel: a chip opens what it names in full
    await page.getByTestId('nav-notes').click()
    await page.getByTestId('notes-card').first().click()
    await size(app, 1000)
    await expect(page.locator('.workspace-rail-gap')).toHaveAttribute('data-open', 'false')
    await page.getByTestId('note-mine').locator('a[href^="meetingbuddy://meeting/"]').click()
    await expect(page.getByTestId('workspace-heading')).toHaveText('Budget review')
  } finally {
    await app.close()
  }
})

test('an address the app is started with opens in its one window, and only if it names someone known', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-links-start-'))
  const start = (link: string) => electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js'), link], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
  const windows = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => /\/renderer\/index\.html$/.test(w.webContents.getURL())).length)
  // nobody met yet: the address opens nothing, the window stays on its usual page
  let app = await start('meetingbuddy://person/ann%40example.com')
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    await expect(page.getByTestId('person-page')).toHaveCount(0)
    expect(await windows(app)).toBe(1)
    await app.evaluate(() => (globalThis as unknown as { __fake__: { manyMeetings(o: { n: number; clean: boolean }): void } }).__fake__.manyMeetings({ n: 6, clean: true }))
  } finally {
    await app.close()
  }
  // once met, the same address opens her page, in the one window
  app = await start('meetingbuddy://person/ann%40example.com')
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('person-name')).toHaveText('Ann Lee')
    await expect(page.getByTestId('nav-people')).toHaveAttribute('aria-current', 'page')
    expect(await windows(app)).toBe(1)
  } finally {
    await app.close()
  }
})

test('a pasted app address becomes a mention, "@ 12" stays words, and a narrow window keeps task text where it is', async () => {
  const { app, page } = await launch()
  try {
    await size(app, 1440)
    await page.getByTestId('nav-notes').click()
    await page.getByTestId('notes-empty-new').click()
    const editor = page.getByTestId('note-mine')
    await editor.click()
    await page.keyboard.type('Lunch @ 12', { delay: 20 })
    await page.waitForTimeout(300)
    await expect(page.getByTestId('mention-menu')).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(editor.locator('a')).toHaveCount(0)
    await app.evaluate(({ clipboard }) => clipboard.writeText('meetingbuddy://person/ann%40example.com'))
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+V' : 'Control+V')
    const pasted = editor.locator('a[href="meetingbuddy://person/ann%40example.com"]')
    await expect(pasted).toHaveText('Ann Lee')
    await expect(editor).toContainText('Lunch @ 12')

    // no room for the panel: a task's words do nothing rather than leave the page
    await page.getByTestId('nav-home').click()
    await page.getByTestId('past-note').filter({ hasText: 'Budget review' }).first().click()
    await expect(page.getByTestId('workspace-heading')).toHaveText('Budget review')
    await size(app, 1000)
    await expect(page.locator('.workspace-rail-gap')).toHaveAttribute('data-open', 'false')
    await page.getByTestId('task-peek').filter({ hasText: 'Send the budget sheet' }).first().click()
    await page.waitForTimeout(300)
    await expect(page.getByTestId('workspace-heading')).toHaveText('Budget review')
  } finally {
    await app.close()
  }
})
