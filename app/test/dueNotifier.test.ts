import { afterEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { badgeCount, BRIEFING_CALENDAR_MS, briefingAt, createDueNotifier, remindAt, type DueMemory, type DueNotice, type DueSettings } from '../src/main/dueNotifier'
import { noonOf, overdueByDay, dayBounds } from '../src/main/tasks'

const stores: Store[] = []
afterEach(() => { for (const s of stores.splice(0)) s.close() })
const newStore = () => { const s = openStore(':memory:'); stores.push(s); return s }
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime()
const ON: DueSettings = { dueTaskNotifications: true, dailyBriefing: false, dailyBriefingTime: '08:30', dockBadge: true }

/** a notifier on a store, with the clock, the settings and its saved memory in the test's hands */
function rig(store: Store, o: { now: number; settings?: Partial<DueSettings>; memory?: DueMemory; events?: number }) {
  const state = { now: o.now, settings: { ...ON, ...o.settings }, notices: [] as DueNotice[], badges: [] as number[], saved: o.memory ?? { sent: {} } as DueMemory, timers: [] as number[] }
  const notifier = createDueNotifier({
    store, settings: () => state.settings, now: () => state.now, notify: (n) => state.notices.push(n), badge: (n) => state.badges.push(n),
    load: () => JSON.parse(JSON.stringify(state.saved)), save: (m) => { state.saved = JSON.parse(JSON.stringify(m)) },
    eventsToday: o.events === undefined ? undefined : async () => o.events!,
    timers: { set: (_fn, ms) => { state.timers.push(ms); return ms }, clear: () => {} },
  })
  return { ...state, state, notifier }
}
const task = (store: Store, text: string, dueAt: number, hasDueTime = true, meetingId: string | null = null) => {
  const t = store.createTask({ text, meetingId })
  return store.updateTask(t.id, { dueAt, hasDueTime })!
}

describe('due-task notifications', () => {
  it('announces a task at its time, once, and re-arms on the next local minute', async () => {
    const store = newStore()
    task(store, 'Send the deck', at(2026, 12, 15, 10, 0))
    const r = rig(store, { now: at(2026, 12, 15, 9, 59, ) + 30_000 })
    await r.notifier.refresh()
    expect(r.state.notices).toEqual([])
    expect(r.state.timers.at(-1)).toBe(30_000)
    r.state.now = at(2026, 12, 15, 10, 0)
    await r.notifier.refresh()
    await r.notifier.refresh()
    expect(r.state.notices).toEqual([expect.objectContaining({ kind: 'task', body: 'Send the deck', route: '/timeline' })])
  })

  it('never announces done, deleted, trashed or hidden tasks, nor tasks of a meeting in the Trash', async () => {
    const store = newStore()
    const due = at(2026, 12, 15, 10, 0)
    const done = task(store, 'Done', due); store.setTaskDone(done.id, true)
    const gone = task(store, 'Deleted', due); store.deleteTask(gone.id)
    const m = store.createMeeting({ title: 'Trashed call', startedAt: due - 3_600_000, endedAt: null, eventId: null, app: null, attendees: [], state: 'done' })
    task(store, 'In a trashed meeting', due, true, m.id); store.trashMeeting(m.id)
    // a typed line taken out while typing is hidden (trashed_at) until it settles
    const n = store.createMeeting({ title: 'Note', startedAt: due - 3_600_000, endedAt: null, eventId: null, app: null, attendees: [], state: 'prepared', kind: 'note' })
    store.setNotes(n.id, { mine: '- [ ] Hidden line ^taaaa1111' }); const hidden = store.tasks({ meetingId: n.id })[0]
    store.updateTask(hidden.id, { dueAt: due, hasDueTime: true })
    store.setNotes(n.id, { mine: '' }, { typing: true })
    const open = task(store, 'Still open', due)
    const r = rig(store, { now: due - 60_000 })
    await r.notifier.refresh()
    r.state.now = due + 60_000
    await r.notifier.refresh()
    expect(r.state.notices.map((x) => x.body)).toEqual(['Still open'])
    expect(r.state.badges.at(-1)).toBe(1)
    expect(open.id).toBeTruthy()
  })

  it('keeps what it announced across a restart, and announces a task again once moved to a new time', async () => {
    const store = newStore()
    const t = task(store, 'Call Ann', at(2026, 12, 15, 10, 0))
    const first = rig(store, { now: at(2026, 12, 15, 9, 59) })
    await first.notifier.refresh()
    first.state.now = at(2026, 12, 15, 10, 5)
    await first.notifier.refresh()
    expect(first.state.notices).toHaveLength(1)
    const again = rig(store, { now: at(2026, 12, 15, 10, 6), memory: first.state.saved })
    await again.notifier.refresh()
    expect(again.state.notices).toEqual([])
    store.updateTask(t.id, { dueAt: at(2026, 12, 15, 11, 0), hasDueTime: true })
    again.state.now = at(2026, 12, 15, 11, 0)
    await again.notifier.refresh()
    expect(again.state.notices.map((x) => x.body)).toEqual(['Call Ann'])
  })

  it('catches up after a restart with what fell due while closed, today only, never with earlier days', async () => {
    const store = newStore()
    task(store, 'Yesterday', at(2026, 12, 14, 16, 0))
    task(store, 'Before closing', at(2026, 12, 15, 6, 0))
    task(store, 'This morning', at(2026, 12, 15, 8, 0))
    const r = rig(store, { now: at(2026, 12, 15, 12, 0), memory: { sent: {}, lastCheckAt: at(2026, 12, 15, 7, 0) } })
    await r.notifier.refresh()
    expect(r.state.notices.map((x) => x.body)).toEqual(['This morning'])
  })

  it('announces a day alone at 9:00 local time, in any time zone', async () => {
    const saved = process.env.TZ
    try {
      for (const tz of ['Europe/Berlin', 'America/Los_Angeles', 'Pacific/Auckland']) {
        process.env.TZ = tz
        const store = newStore()
        task(store, 'Day only', noonOf('2026-12-15')!, false)
        expect(new Date(remindAt({ dueAt: noonOf('2026-12-15')!, hasDueTime: undefined })!).getHours()).toBe(9)
        const r = rig(store, { now: at(2026, 12, 15, 8, 59) })
        await r.notifier.refresh()
        expect(r.state.notices).toEqual([])
        r.state.now = at(2026, 12, 15, 9, 0)
        await r.notifier.refresh()
        expect(r.state.notices.map((x) => x.body)).toEqual(['Day only'])
      }
    } finally {
      if (saved === undefined) delete process.env.TZ
      else process.env.TZ = saved
    }
  })

  it('stays quiet while turned off, and turning it on later brings no pile of earlier ones', async () => {
    const store = newStore()
    task(store, 'Quiet', at(2026, 12, 15, 10, 0))
    const r = rig(store, { now: at(2026, 12, 15, 9, 59), settings: { dueTaskNotifications: false } })
    await r.notifier.refresh()
    r.state.now = at(2026, 12, 15, 10, 0)
    await r.notifier.refresh()
    r.state.settings = { ...r.state.settings, dueTaskNotifications: true }
    r.state.now += 60_000
    await r.notifier.refresh()
    expect(r.state.notices).toEqual([])
  })

  it('makes one notification when more than three fall due at once', async () => {
    const store = newStore()
    for (const n of [1, 2, 3, 4]) task(store, `Task ${n}`, at(2026, 12, 15, 10, 0))
    const r = rig(store, { now: at(2026, 12, 15, 9, 59) })
    await r.notifier.refresh()
    r.state.now = at(2026, 12, 15, 10, 0)
    await r.notifier.refresh()
    expect(r.state.notices).toEqual([expect.objectContaining({ kind: 'tasks', body: '4 tasks are due now', route: '/today' })])
  })

  it('opens a task’s meeting from its notification', async () => {
    const store = newStore()
    const m = store.createMeeting({ title: 'Weekly', startedAt: at(2026, 12, 15, 9, 0), endedAt: null, eventId: null, app: null, attendees: [], state: 'done' })
    task(store, 'Follow up', at(2026, 12, 15, 10, 0), true, m.id)
    const r = rig(store, { now: at(2026, 12, 15, 9, 59) })
    await r.notifier.refresh()
    r.state.now = at(2026, 12, 15, 10, 0)
    await r.notifier.refresh()
    expect(r.state.notices[0].route).toBe(`/note/${m.id}`)
  })
})

describe('only a time passing is news (gate 12)', () => {
  it('starts quiet: the first check ever announces nothing already due', async () => {
    const store = newStore()
    for (const h of [8, 9, 10, 11]) task(store, `At ${h}`, at(2026, 12, 15, h, 0))
    const r = rig(store, { now: at(2026, 12, 15, 12, 0) })
    await r.notifier.refresh()
    expect(r.state.notices).toEqual([])
    expect(r.state.saved.lastCheckAt).toBe(at(2026, 12, 15, 12, 0))
  })

  it('never announces a task typed into Today, moved to today or dated today at a time already past; a time still ahead comes when it passes', async () => {
    const store = newStore()
    const r = rig(store, { now: at(2026, 12, 15, 14, 0) })
    await r.notifier.refresh()
    const day = store.dayNote('2026-12-15', true)!
    // the editor's path: typing saves, a second save, a second line, then the settle
    store.setNotes(day.id, { mine: '- [ ] Call B ^tcall0001' }, { typing: true }); await r.notifier.refresh()
    store.setNotes(day.id, { mine: '- [ ] Call Bob about the deck ^tcall0001' }, { typing: true }); await r.notifier.refresh()
    store.setNotes(day.id, { mine: '- [ ] Call Bob about the deck ^tcall0001\n\nNotes\n- [ ] Book room ^tbook0001' }, { typing: true }); await r.notifier.refresh()
    store.settleNoteTasks(day.id); r.state.now += 60_000; await r.notifier.refresh()
    expect(store.tasks({ meetingId: day.id }).map((x) => x.text)).toEqual(['Call Bob about the deck', 'Book room'])
    const loose = store.createTask({ text: 'Loose' }); store.moveTasksToDay([loose.id], '2026-12-15'); await r.notifier.refresh()
    const past = store.createTask({ text: 'Earlier today' }); store.updateTask(past.id, { dueAt: at(2026, 12, 15, 11, 0), hasDueTime: true }); await r.notifier.refresh()
    const ahead = store.createTask({ text: 'Later today' }); store.updateTask(ahead.id, { dueAt: at(2026, 12, 15, 16, 0), hasDueTime: true }); await r.notifier.refresh()
    expect(r.state.notices).toEqual([])
    r.state.now = at(2026, 12, 15, 16, 0)
    await r.notifier.refresh()
    expect(r.state.notices.map((x) => x.body)).toEqual(['Later today'])
  })

  it('a stalled calendar never holds up the briefing or the checks behind it', async () => {
    const store = newStore()
    const state = { now: at(2026, 12, 15, 8, 30), notices: [] as DueNotice[] }
    const n = createDueNotifier({ store, settings: () => ({ ...ON, dailyBriefing: true }), now: () => state.now, notify: (x) => state.notices.push(x), badge: () => {},
      load: () => ({ sent: {} }), save: () => {}, eventsToday: () => new Promise<number>(() => {}), timers: { set: () => 0, clear: () => {} } })
    const started = Date.now()
    await n.refresh()
    expect(Date.now() - started).toBeLessThan(BRIEFING_CALENDAR_MS + 1000)
    expect(state.notices.map((x) => x.kind)).toEqual(['briefing'])
  })
})

describe('daily briefing', () => {
  it('comes once a day at its time with the day’s counts, also after a restart within the grace window, never later', async () => {
    const store = newStore()
    task(store, 'Today 1', at(2026, 12, 15, 14, 0))
    task(store, 'Today 2', noonOf('2026-12-15')!, false)
    task(store, 'Overdue', at(2026, 12, 14, 14, 0))
    const r = rig(store, { now: at(2026, 12, 15, 8, 29), settings: { dailyBriefing: true, dueTaskNotifications: false }, events: 3 })
    await r.notifier.refresh()
    expect(r.state.notices).toEqual([])
    r.state.now = at(2026, 12, 15, 8, 30)
    await r.notifier.refresh()
    await r.notifier.refresh()
    expect(r.state.notices).toEqual([{ kind: 'briefing', title: 'Your day', body: '2 tasks due today · 1 overdue · 3 events', route: '/today' }])
    // restarted at 9:00 the same day: already briefed
    const again = rig(store, { now: at(2026, 12, 15, 9, 0), settings: { dailyBriefing: true }, memory: r.state.saved })
    await again.notifier.refresh()
    expect(again.state.notices.filter((n) => n.kind === 'briefing')).toEqual([])
    // the next day, opened at 11:00: within four hours of 8:30
    const late = rig(store, { now: at(2026, 12, 16, 11, 0), settings: { dailyBriefing: true, dueTaskNotifications: false }, memory: r.state.saved })
    await late.notifier.refresh()
    expect(late.state.notices.map((n) => n.kind)).toEqual(['briefing'])
    // opened in the afternoon: no briefing that day
    const afternoon = rig(store, { now: at(2026, 12, 17, 15, 0), settings: { dailyBriefing: true, dueTaskNotifications: false }, memory: late.state.saved })
    await afternoon.notifier.refresh()
    expect(afternoon.state.notices).toEqual([])
  })

  it('follows the time set in Settings, in local time', () => {
    expect(new Date(briefingAt(at(2026, 3, 29, 12, 0), '07:45')).toTimeString().slice(0, 5)).toBe('07:45')
  })
})

describe('Dock badge', () => {
  it('counts what Today lists: due today plus my overdue days, and 0 when off', async () => {
    const store = newStore()
    const now = at(2026, 12, 15, 12, 0)
    task(store, 'Today', at(2026, 12, 15, 17, 0))
    task(store, 'Overdue', at(2026, 12, 13, 9, 0))
    const later = task(store, 'Next week', at(2026, 12, 22, 9, 0))
    const done = task(store, 'Done today', at(2026, 12, 15, 9, 0)); store.setTaskDone(done.id, true)
    const { start, end } = dayBounds(now)
    expect(badgeCount(store, now)).toBe(store.dueTasks(start, end).length + overdueByDay(store, now, now).flatMap((d) => d.tasks).length)
    expect(badgeCount(store, now)).toBe(2)
    const r = rig(store, { now })
    await r.notifier.refresh()
    expect(r.state.badges).toEqual([2])
    store.updateTask(later.id, { dueAt: at(2026, 12, 15, 18, 0), hasDueTime: true })
    await r.notifier.refresh()
    expect(r.state.badges).toEqual([2, 3])
    r.state.settings = { ...r.state.settings, dockBadge: false }
    await r.notifier.refresh()
    expect(r.state.badges).toEqual([2, 3, 0])
  })
})
