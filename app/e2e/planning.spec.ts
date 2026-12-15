import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Phase 4: the Tasks board moves a date by dragging (with Undo); Upcoming and Calendar read the calendar; Windows needs a calendar link for them. */
const main = join(import.meta.dirname, '../out/main/index.js')
/** screenshots (light and dark, 1440 and 1100 wide) go here when set */
const shots = process.env.YOGURT_P4_SHOTS

async function launch(env: Record<string, string> = {}) {
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-planning-')), ...env } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
  await size(app, 1440)
  return { app, page }
}
const size = async (app: ElectronApplication, width: number) => {
  await app.evaluate(({ BrowserWindow }, w) => { BrowserWindow.getAllWindows()[0].setContentSize(w, 900) }, width)
}
const ymd = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` }
const dayAt = (add: number, h = 12, m = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add, h, m).getTime() }
const task = (page: Page, text: string) => page.evaluate(text => window.yogurt.tasks.list().then(list => list.find(x => x.text === text)), text)

async function shoot(app: ElectronApplication, page: Page, name: string, ready: () => Promise<void>) {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  for (const width of [1440, 1100]) {
    await size(app, width)
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme })
      await ready()
      await page.waitForTimeout(350)
      await page.screenshot({ path: join(shots, `${name}-${theme}-${width}.png`) })
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await size(app, 1440)
}

test('dragging a card on the board moves its date, and Undo puts it back', async () => {
  const { app, page } = await launch()
  try {
    for (const text of ['Send the deck', 'Book the room', 'Draft the agenda', 'Call the printer']) await page.evaluate(text => window.yogurt.tasks.create({ text }), text)
    const deck = (await task(page, 'Send the deck'))!
    await page.evaluate(([id, at]) => window.yogurt.tasks.update(id, { dueAt: at, priority: 1 }), [deck.id, dayAt(0)] as const)
    const room = (await task(page, 'Book the room'))!
    await page.evaluate(([id, at]) => window.yogurt.tasks.update(id, { dueAt: at, hasDueTime: true, priority: 2 }), [room.id, dayAt(1, 9, 30)] as const)
    const agenda = (await task(page, 'Draft the agenda'))!
    await page.evaluate(([id, at]) => window.yogurt.tasks.update(id, { dueAt: at, priority: 3 }), [agenda.id, dayAt(-2)] as const)

    await page.getByTestId('nav-timeline').click()
    await expect(page.getByTestId('tasks-page')).toBeVisible()
    // the list: groups by day, overdue first; a task without a date is in the Inbox until it waits on someone
    await expect(page.getByTestId('task-group').first()).toHaveAttribute('data-group', 'overdue')
    await expect(page.locator('[data-testid=task-group][data-group=none]')).toContainText('Inbox')
    await page.getByTestId('task-groups').getByTestId('task-row').filter({ hasText: 'Call the printer' }).getByTestId('task-menu').click()
    await page.getByTestId('task-waiting').click()
    await expect(page.getByTestId('task-group').first()).toHaveAttribute('data-group', 'waiting')
    await expect(page.getByTestId('task-group').first()).toContainText('Call the printer')
    expect((await task(page, 'Call the printer'))!.waitingSince).toBeGreaterThan(0)
    if (shots) await shoot(app, page, 'tasks-list', async () => { await expect(page.getByTestId('task-groups')).toBeVisible() })
    await page.getByTestId('tasks-view-menu').click()
    await page.getByTestId('view-layout-board').click()
    await page.keyboard.press('Escape')
    const board = page.getByTestId('task-board')
    await expect(board).toBeVisible()
    const column = (key: string) => board.locator(`[data-column="${key}"]`)
    const card = column('day:0').getByTestId('task-card').filter({ hasText: 'Send the deck' })
    await expect(card).toBeVisible()
    if (shots) await shoot(app, page, 'tasks-board', async () => { await expect(card).toBeVisible() })

    // drag Today → Tomorrow
    const from = (await card.boundingBox())!, to = (await column('day:1').boundingBox())!
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 4 })
    await page.mouse.move(to.x + to.width / 2, to.y + 120, { steps: 12 })
    await expect(column('day:1')).toHaveAttribute('data-over', 'true')
    await page.mouse.up()
    await expect.poll(async () => ymd((await task(page, 'Send the deck'))!.dueAt!)).toBe(ymd(dayAt(1)))
    expect((await task(page, 'Send the deck'))!.dueAt).toBe(dayAt(1))
    await expect(column('day:1').getByTestId('task-card').filter({ hasText: 'Send the deck' })).toBeVisible()
    await expect(page.getByTestId('task-move-toast')).toContainText('Task moved')
    await page.getByTestId('task-move-undo').click()
    await expect.poll(async () => (await task(page, 'Send the deck'))!.dueAt).toBe(dayAt(0))
    await expect(card).toBeVisible()

    // a task with a time keeps it on its new day; Undo keeps its time too
    const roomCard = column('day:1').getByTestId('task-card').filter({ hasText: 'Book the room' })
    await column('day:2').scrollIntoViewIfNeeded()
    const a = (await roomCard.boundingBox())!, b = (await column('day:2').boundingBox())!
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, b.y + 100, { steps: 12 })
    await page.mouse.up()
    await expect.poll(async () => (await task(page, 'Book the room'))!.dueAt).toBe(dayAt(2, 9, 30))
    expect((await task(page, 'Book the room'))!.hasDueTime).toBe(true)
    await page.getByTestId('task-move-undo').click()
    await expect.poll(async () => (await task(page, 'Book the room'))!.dueAt).toBe(dayAt(1, 9, 30))
    expect((await task(page, 'Book the room'))!.hasDueTime).toBe(true)

    // overdue takes no card; a press without a move opens the peek
    await card.click()
    await expect(page.getByTestId('peek')).toHaveAttribute('data-kind', 'task')
    await page.getByTestId('peek-close').click()

    // a view saved as a tab stays after a reload
    await page.getByTestId('tasks-view-save').click()
    await page.keyboard.type('My board')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('tasks-view-tab').filter({ hasText: 'My board' })).toHaveAttribute('aria-selected', 'true')
    await page.reload()
    await expect(page.getByTestId('tasks-page')).toBeVisible()
    await page.getByTestId('tasks-view-tab').filter({ hasText: 'My board' }).click()
    await expect(page.getByTestId('task-board')).toBeVisible()
    // saved from a saved view: a view of its own, the first one kept
    await page.getByTestId('tasks-view-save').click()
    await page.keyboard.type('Second board')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('tasks-view-tab')).toHaveText(['All tasks', 'My board', 'Second board'])
    await expect(page.getByTestId('tasks-view-tab').filter({ hasText: 'Second board' })).toHaveAttribute('aria-selected', 'true')

    // the table sorts by a column's head
    await page.getByTestId('tasks-view-tab').first().click()
    await page.getByTestId('tasks-view-menu').click()
    await page.getByTestId('view-layout-table').click()
    await page.keyboard.press('Escape')
    await page.getByTestId('task-table-sort-priority').click()
    await expect(page.getByTestId('task-table-row').first()).toContainText('Send the deck')
    if (shots) await shoot(app, page, 'tasks-table', async () => { await expect(page.getByTestId('task-table')).toBeVisible() })
    await page.getByTestId('task-table-sort-title').click()
    await expect(page.getByTestId('task-table-row').first()).toContainText('Book the room')
    // the timeline is the other tab
    await page.getByRole('radio', { name: 'Timeline' }).click()
    await expect(page.getByTestId('timeline-rail-section')).toBeVisible()
  } finally { await app.close() }
})

test('Upcoming and Calendar show a week of 30 events in their calendars’ colours, with due tasks; an event opens in the peek', async () => {
  const { app, page } = await launch()
  try {
    // the week starts on the locale's first day (Sunday in en-US, Monday in most of Europe), as the app's does
    const firstDay = await page.evaluate(() => { const l = new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number } }; return l.getWeekInfo?.().firstDay ?? 1 })
    const back = (new Date().getDay() - firstDay % 7 + 7) % 7
    const weekStart = dayAt(-back)
    const at = (day: number, h: number, m = 0) => { const d = new Date(weekStart); d.setDate(d.getDate() + day); d.setHours(h, m, 0, 0); return d.getTime() }
    const cals = [{ calendarId: 'work', calendar: 'Work', calendarColor: '#3478F6' }, { calendarId: 'home', calendar: 'Home', calendarColor: '#2FA896' }]
    const events = Array.from({ length: 28 }, (_, i) => {
      const day = i % 7, start = at(day, 8 + Math.floor(i / 7) * 2, i % 2 ? 30 : 0)
      return { id: `week-${i}`, title: `Meeting ${i}`, start: new Date(start).toISOString(), end: new Date(start + 45 * 60_000).toISOString(), attendees: [], url: null, calendarSource: 'Example account', ...cals[i % 2] }
    })
    const today = back
    events.push({ id: 'overlap-a', title: 'Overlap A', start: new Date(at(today, 15)).toISOString(), end: new Date(at(today, 16)).toISOString(), attendees: [{ name: 'Ann Lee', email: 'ann@example.com' }] as never, url: null, calendarSource: 'Example account', ...cals[0] })
    events.push({ id: 'overlap-b', title: 'Overlap B', start: new Date(at(today, 15, 30)).toISOString(), end: new Date(at(today, 16, 30)).toISOString(), attendees: [], url: null, calendarSource: 'Example account', ...cals[1] })
    await app.evaluate((_e, events) => (globalThis as any).__fake__.calendarEvents(events), events)
    await page.evaluate(() => window.yogurt.tasks.create({ text: 'Bring the slides' }))
    const slides = (await task(page, 'Bring the slides'))!
    await page.evaluate(([id, at]) => window.yogurt.tasks.update(id, { dueAt: at }), [slides.id, dayAt(1)] as const)
    await page.reload()

    // Upcoming: seven days from today, events tinted by their calendar, the task on its day
    await page.getByTestId('nav-upcoming').click()
    await expect(page.getByTestId('upcoming-page')).toBeVisible()
    const days = page.getByTestId('upcoming-day')
    await expect(days).toHaveCount(7)
    await expect(days.first()).toHaveAttribute('data-today', 'true')
    const overlap = days.first().getByTestId('cal-event').filter({ hasText: 'Overlap B' })
    await expect(overlap).toBeVisible()
    expect(await overlap.evaluate(el => getComputedStyle(el).getPropertyValue('--cal').trim())).toBe('#2FA896')
    await expect(days.nth(1).getByTestId('cal-task').filter({ hasText: 'Bring the slides' })).toBeVisible()
    if (shots) await shoot(app, page, 'upcoming', async () => { await expect(overlap).toBeVisible() })

    // Calendar: the week, all 30 in it, overlaps side by side, the line at now
    const started = Date.now()
    await page.getByTestId('nav-calendar').click()
    const grid = page.getByTestId('calendar-grid')
    await expect(grid.getByTestId('cal-event')).toHaveCount(30)
    expect(Date.now() - started).toBeLessThan(3000)
    await expect(page.getByTestId('calendar-now')).toHaveCount(1)
    const [boxA, boxB] = [(await grid.getByTestId('cal-event').filter({ hasText: 'Overlap A' }).boundingBox())!, (await grid.getByTestId('cal-event').filter({ hasText: 'Overlap B' }).boundingBox())!]
    // the overlap shares its day column side by side, each in its own lane of equal width, the later start lower
    expect(boxB.x).toBeGreaterThanOrEqual(boxA.x + boxA.width)
    expect(Math.abs(boxB.width - boxA.width)).toBeLessThan(1)
    expect(boxB.y).toBeGreaterThan(boxA.y)
    // a week away and back is read again without delay (the range is kept), and still smooth: no frame over 200 ms while it renders
    const longest = await page.evaluate(async () => {
      let worst = 0, last = performance.now(), running = true
      const tick = () => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; if (running) requestAnimationFrame(tick) }
      requestAnimationFrame(tick)
      for (const id of ['calendar-later', 'calendar-earlier']) {
        document.querySelector<HTMLButtonElement>(`[data-testid=${id}]`)!.click()
        await new Promise(r => setTimeout(r, 400))
      }
      running = false
      return worst
    })
    expect(longest).toBeLessThan(200)
    await expect(grid.getByTestId('cal-event')).toHaveCount(30)
    if (shots) await shoot(app, page, 'calendar-week', async () => { await expect(grid.getByTestId('cal-event')).toHaveCount(30) })

    // an event opens in the peek with Prepare (Record while it is today and not over)
    await grid.getByTestId('cal-event').filter({ hasText: 'Overlap A' }).click()
    const peek = page.getByTestId('peek')
    await expect(peek).toHaveAttribute('data-kind', 'event')
    await expect(page.getByTestId('peek-title')).toHaveText('Overlap A')
    await expect(peek.getByTestId('peek-event-record')).toBeVisible()
    await expect(peek.getByTestId('peek-person')).toHaveText('Ann Lee')
    if (shots) await shoot(app, page, 'calendar-event-peek', async () => { await expect(peek).toBeVisible() })
    await page.getByTestId('peek-close').click()

    // Record while another recording runs: that one opens, and the event gets no note
    const running = await page.evaluate(() => window.yogurt.meetings.start(null))
    if ('error' in running) throw new Error('no recording started')
    await page.getByTestId('nav-calendar').click()
    await grid.getByTestId('cal-event').filter({ hasText: 'Overlap A' }).click()
    await peek.getByTestId('peek-event-record').click()
    await expect(page.getByTestId('peek-event-message')).toContainText('Stop the recording first')
    await expect.poll(() => page.evaluate(() => window.yogurt.nav.current())).toBe(`/note/${running.id}`)
    await page.evaluate(id => window.yogurt.meetings.stop(id), running.id)
    await expect.poll(() => page.evaluate(async () => (await window.yogurt.meetings.cards({ limit: 5 })).some(c => c.state === 'recording'))).toBe(false)
    await page.getByTestId('nav-calendar').click()
    await expect(grid.getByTestId('cal-event').filter({ hasText: 'Overlap A' })).not.toHaveAttribute('data-noted', 'true')

    // a week at 1100 with the Inbox open: narrow day columns keep the title, its full text in the tooltip
    await size(app, 1100)
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1100)
    const tight = grid.getByTestId('cal-event').filter({ hasText: 'Meeting 1' }).first()
    await expect(tight.locator('.cal-event-clock')).toHaveCount(0)
    await expect(tight.locator('.cal-event-title')).toBeVisible()
    await expect(tight).toHaveAttribute('title', /Meeting 1/)
    await size(app, 1440)
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440)
    await expect(tight.locator('.cal-event-title')).toBeVisible()

    // too narrow for the peek: the event's details open beside it, and a click alone prepares nothing
    await size(app, 1000)
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1000)
    await grid.getByTestId('cal-event').filter({ hasText: 'Overlap B' }).click()
    const popover = page.getByTestId('cal-event-popover')
    await expect(popover.getByTestId('peek-event-prepare')).toBeVisible()
    expect(await page.evaluate(() => window.yogurt.nav.current())).toBe('/calendar')
    if (shots) {
      mkdirSync(shots, { recursive: true })
      for (const theme of ['light', 'dark'] as const) { await page.emulateMedia({ colorScheme: theme }); await page.waitForTimeout(300); await page.screenshot({ path: join(shots, `calendar-event-popover-${theme}-1000.png`) }) }
      await page.emulateMedia({ colorScheme: 'light' })
    }
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
    await expect(grid.getByTestId('cal-event').filter({ hasText: 'Overlap B' })).not.toHaveAttribute('data-noted', 'true')
    // its Prepare button (not the click) writes the note, and opens it
    await grid.getByTestId('cal-event').filter({ hasText: 'Overlap B' }).click()
    await popover.getByTestId('peek-event-prepare').click()
    await expect.poll(() => page.evaluate(() => window.yogurt.nav.current())).toMatch(/^\/note\//)
    await page.getByTestId('nav-calendar').click()
    await expect(grid.getByTestId('cal-event').filter({ hasText: 'Overlap B' })).toHaveAttribute('data-noted', 'true')
    await size(app, 1440)
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1440)
    await grid.getByTestId('cal-event').filter({ hasText: 'Overlap A' }).click()
    await peek.getByTestId('peek-event-prepare').click()
    await expect(page.getByTestId('peek')).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => window.yogurt.nav.current())).toMatch(/^\/note\//)
    await page.getByTestId('nav-calendar').click()
    await expect(grid.getByTestId('cal-event').filter({ hasText: 'Overlap A' })).toHaveAttribute('data-noted', 'true')

    // month and day
    await page.getByRole('radio', { name: 'Month' }).click()
    await expect(page.getByTestId('calendar-month')).toBeVisible()
    await expect(page.getByTestId('calendar-month').locator('[data-today=true]')).toHaveCount(1)
    if (shots) await shoot(app, page, 'calendar-month', async () => { await expect(page.getByTestId('calendar-month')).toBeVisible() })
    await page.getByRole('radio', { name: 'Day' }).click()
    await expect(page.getByTestId('calendar-day')).toHaveCount(1)
    await expect(page.getByTestId('calendar-grid').getByTestId('cal-event').filter({ hasText: 'Overlap B' })).toBeVisible()
  } finally { await app.close() }
})

function serve(): Promise<{ server: Server; base: string }> {
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const start = Date.now() + 30 * 60_000
  const feed = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Team calendar\r\nBEGIN:VEVENT\r\nUID:plan@example.com\r\nSUMMARY:Launch planning\r\nDTSTART:${stamp(start)}\r\nDTEND:${stamp(start + 30 * 60_000)}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`
  const server = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/calendar' }); res.end(feed) })
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, base: `http://127.0.0.1:${(server.address() as { port: number }).port}` })))
}

test('@everywhere on win32: Upcoming and Calendar show only once a calendar link is connected', async () => {
  const { server, base } = await serve()
  const { app, page } = await launch({ YOGURT_FAKE_PLATFORM: 'win32' })
  try {
    await expect(page.getByTestId('nav-today')).toBeVisible()
    await expect(page.getByTestId('nav-upcoming')).toHaveCount(0)
    await expect(page.getByTestId('nav-calendar')).toHaveCount(0)
    expect(await page.evaluate(url => window.yogurt.calendar.addLink(url), `${base}/cal.ics`)).toMatchObject({ ok: true })
    await expect(page.getByTestId('nav-upcoming')).toBeVisible()
    await page.getByTestId('nav-upcoming').click()
    await expect(page.getByTestId('upcoming-day').first().getByTestId('cal-event').filter({ hasText: 'Launch planning' })).toBeVisible()
  } finally { await app.close(); server.close() }
})
