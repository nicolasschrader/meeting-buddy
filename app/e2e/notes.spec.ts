import { _electron as electron, expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const shots = process.env.YOGURT_NOTES_SHOTS

test('a note made from Notes is typed in, listed under Notes and never under Meetings', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-notes-')),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const meetingsBefore = await page.getByTestId('past-note').count()
    // the sidebar: Notes sits between Meetings and Timeline & Tasks
    const order = await page.locator('nav .workspace-nav').evaluateAll(nav => nav.map(n => n.getAttribute('data-testid')))
    expect(order.slice(order.indexOf('nav-home'), order.indexOf('nav-home') + 3)).toEqual(['nav-home', 'nav-notes', 'nav-timeline'])
    // ⌘4 opens Notes; a first visit says what belongs there and offers one action
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+4' : 'Control+4')
    await expect(page.getByTestId('notes-page')).toBeVisible()
    await expect(page.getByTestId('nav-notes')).toHaveAttribute('aria-current', 'page')
    await expect(page.getByTestId('notes-empty')).toContainText('No notes yet')
    if (shots) {
      mkdirSync(shots, { recursive: true })
      await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1440, 900) })
      await page.waitForTimeout(400)
      await page.screenshot({ path: join(shots, 'notes-empty-light-1440.png') })
    }
    await page.getByTestId('notes-empty-new').click()

    // a note opens in the note page with My notes only: no transcript, no recording controls
    const editor = page.getByTestId('note-mine')
    await expect(editor).toBeVisible()
    await expect(page.getByTestId('note-notes-tab')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('note-transcript-toggle')).toHaveCount(0)
    await expect(page.getByTestId('note-start')).toHaveCount(0)
    await editor.click()
    await page.keyboard.type('Seeds to order before spring')
    await expect(page.getByTestId('note-save-status')).toHaveAttribute('data-state', 'saved', { timeout: 10_000 })
    if (shots) await page.screenshot({ path: join(shots, 'note-open-light-1440.png') })

    // reopened from Notes, the words are there
    await page.getByTestId('nav-notes').click()
    const card = page.getByTestId('notes-card')
    await expect(card).toHaveCount(1)
    await expect(card).toContainText('Seeds to order before spring')
    await card.click()
    await expect(page.getByTestId('note-mine')).toHaveText('Seeds to order before spring')

    // never under Meetings
    await page.getByTestId('nav-home').click()
    await expect(page.getByTestId('home')).toBeVisible()
    await expect(page.getByTestId('past-note')).toHaveCount(meetingsBefore)
    await expect(page.getByTestId('past-note').filter({ hasText: 'Seeds to order' })).toHaveCount(0)

    // agent things live only in Settings: Today's dock has no Agents button and no automations chip
    await page.getByTestId('nav-today').click()
    await expect(page.getByTestId('today-dock')).toBeVisible()
    await expect(page.getByTestId('dock-agents')).toHaveCount(0)
    await expect(page.getByTestId('today-count-automations')).toHaveCount(0)

    if (shots) {
      // a few more so the grid reads as a grid
      for (const text of ['Reading list: Thinking in Systems, The Design of Everyday Things', '- [ ] Book the venue\n- [ ] Send invites']) {
        await page.getByTestId('nav-notes').click()
        await page.getByTestId('notes-new').click()
        await page.getByTestId('note-mine').click()
        await page.keyboard.type(text)
        await expect(page.getByTestId('note-save-status')).toHaveAttribute('data-state', 'saved', { timeout: 10_000 })
      }
      await page.getByTestId('nav-notes').click()
      await expect(page.getByTestId('notes-card')).toHaveCount(3)
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme })
        await page.mouse.move(5, 890)
        await page.waitForTimeout(400)
        await page.screenshot({ path: join(shots, `notes-${theme}-1440.png`) })
      }
      writeFileSync(join(shots, 'size.txt'), JSON.stringify(await page.evaluate(() => [innerWidth, innerHeight])))
      await page.emulateMedia({ colorScheme: 'light' })
    }
  } finally {
    await app.close()
  }
})

test('a note that starts recording becomes a meeting: transcript, controls, and listed under Meetings', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-notes-rec-')),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const meetingsBefore = await page.getByTestId('past-note').count()
    await page.getByTestId('nav-notes').click()
    await page.getByTestId('notes-empty-new').click()
    await page.getByTestId('note-mine').click()
    await page.keyboard.type('Questions for the call')
    await expect(page.getByTestId('note-save-status')).toHaveAttribute('data-state', 'saved', { timeout: 10_000 })
    await page.getByTestId('note-menu-button').click()
    await page.getByTestId('note-menu-record').click()
    await expect(page.getByTestId('note-stop')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('note-transcript-toggle')).toBeVisible()
    await page.getByTestId('note-stop').click()
    await expect(page.getByTestId('note-stop')).toHaveCount(0, { timeout: 15_000 })
    await page.getByTestId('nav-notes').click()
    await expect(page.getByTestId('notes-empty')).toBeVisible()
    await page.getByTestId('nav-home').click()
    await expect(page.getByTestId('past-note')).toHaveCount(meetingsBefore + 1)
  } finally {
    await app.close()
  }
})
