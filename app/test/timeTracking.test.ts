import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { localApiServer, newLocalApiToken } from '../src/main/api/server'
import type { CalEvent } from '../src/main/calendar'
import { openStore, type Store } from '../src/main/store'
import { cleanBlock, scheduleTask, unscheduleTask, type BlockMirror } from '../src/main/tasks'
import { createTimeTracking, splitByDay } from '../src/main/timeTracking'

const MIN = 60_000, HOUR = 60 * MIN
const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })

function setup(o: { idle?: () => number; at?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mb-time-'))
  const file = join(dir, 'yogurt.db')
  const store: Store = openStore(file)
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close())
  let at = o.at ?? new Date(2026, 11, 14, 9, 0).getTime()
  const clock = { now: () => at, set: (v: number) => { at = v }, add: (ms: number) => { at += ms } }
  let changes = 0
  const make = () => createTimeTracking({ db: store.db, store, now: clock.now, getIdleSeconds: o.idle, changed: () => { changes++ } })
  return { store, file, clock, tracking: make(), make, changes: () => changes }
}
const event = (o: Partial<CalEvent> & { start: number; end: number }): CalEvent => ({ id: `e${o.start}`, title: 'Event', attendees: [], url: null, ...o })

describe('timer', () => {
  it('starts and stops, labelled after its task, in its meeting\'s workspace', () => {
    const { store, clock, tracking, changes } = setup()
    const folder = store.createFolder('Acme')
    store.setWorkspace(folder.id, { calendarIds: [], autoAssign: true })
    const m = store.createMeeting({ title: 'Kickoff', startedAt: clock.now() - HOUR, endedAt: clock.now() - 30 * MIN, eventId: null, app: null, attendees: [], state: 'done' })
    store.addToFolder(folder.id, m.id)
    const task = store.createTask({ meetingId: m.id, text: 'Write the brief' })
    const started = tracking.start({ taskId: task.id })!
    expect(started).toMatchObject({ taskId: task.id, label: 'Write the brief', workspaceId: folder.id, source: 'timer', endedAt: null, startedAt: clock.now() })
    expect(tracking.active()?.id).toBe(started.id)
    clock.add(25 * MIN)
    const stopped = tracking.stop()!
    expect(stopped.endedAt! - stopped.startedAt).toBe(25 * MIN)
    expect(tracking.active()).toBeNull()
    expect(tracking.stop()).toBeNull()
    expect(changes()).toBeGreaterThanOrEqual(2)
  })

  it('keeps one timer running: a new one stops the last cleanly, and the database refuses a second', () => {
    const { store, clock, tracking } = setup()
    const a = tracking.start({ label: 'Deep work' })!
    clock.add(10 * MIN)
    const b = tracking.start({ label: 'Email' })!
    const first = tracking.list().find((e) => e.id === a.id)!
    expect(first.endedAt).toBe(clock.now())
    expect(tracking.active()?.id).toBe(b.id)
    expect(() => store.db.prepare("INSERT INTO time_entries (id, started_at, source, created_at, updated_at) VALUES ('x', 1, 'timer', 1, 1)").run()).toThrow(/UNIQUE/)
    expect(tracking.list().filter((e) => e.endedAt == null)).toHaveLength(1)
  })

  it('refuses an unknown task, meeting or workspace, and stops only the running timer', () => {
    const { tracking } = setup()
    expect(tracking.start({ taskId: 'nope' })).toBeNull()
    expect(tracking.start({ meetingId: 'nope' })).toBeNull()
    expect(tracking.start({ workspaceId: 'nope' })).toBeNull()
    const t = tracking.start()!
    expect(tracking.stop('another')).toBeNull()
    expect(tracking.stop(t.id)?.id).toBe(t.id)
  })

  it('deletes an entry', () => {
    const { tracking } = setup()
    const t = tracking.start()!
    tracking.stop()
    expect(tracking.delete(t.id)).toBe(true)
    expect(tracking.delete(t.id)).toBe(false)
    expect(tracking.list()).toEqual([])
  })
})

describe('idle protection', () => {
  it('marks idleSince once the Mac is idle past the threshold, and trims the stop there', () => {
    let idle = 0
    const { clock, tracking } = setup({ idle: () => idle })
    const t = tracking.start({ label: 'Focus' })!
    // in use for 20 minutes: ticked every minute, as index.ts does
    for (let i = 0; i < 20; i++) { clock.add(MIN); tracking.tick() }
    expect(tracking.active()?.idleSince).toBeUndefined()
    // away for 40 minutes, checked every minute
    for (let i = 0; i < 40; i++) { clock.add(MIN); idle += 60; tracking.tick() }
    const away = tracking.active()!
    expect(away.idleSince).toBe(t.startedAt + 20 * MIN)
    const stopped = tracking.stop(undefined, { trimIdle: true })!
    expect(stopped.endedAt).toBe(t.startedAt + 20 * MIN)
  })

  it('never logs a 14-hour phantom: a lid closed overnight (idle time back to 0 on wake) is found by the heartbeat gap', () => {
    const { clock, tracking } = setup({ idle: () => 0 })
    const t = tracking.start({ label: 'Evening' })!
    for (let i = 0; i < 30; i++) { clock.add(MIN); tracking.tick() }
    clock.add(14 * HOUR)
    expect(tracking.active()!.idleSince).toBe(t.startedAt + 30 * MIN)
    expect(tracking.stop(undefined, { trimIdle: true })!.endedAt).toBe(t.startedAt + 30 * MIN)
  })

  it('starting the next timer after a night away ends the last one where it went idle', () => {
    const { clock, tracking } = setup({ idle: () => 0 })
    const t = tracking.start({ label: 'Evening' })!
    for (let i = 0; i < 30; i++) { clock.add(MIN); tracking.tick() }
    clock.add(14 * HOUR)
    tracking.start({ label: 'Morning' })
    expect(tracking.list().find((e) => e.id === t.id)!.endedAt).toBe(t.startedAt + 30 * MIN)
  })

  it('finds the gap after a restart too, and stopping without trim keeps the time', () => {
    const { clock, tracking, make } = setup({ idle: () => 0 })
    const t = tracking.start()!
    for (let i = 0; i < 5; i++) { clock.add(MIN); tracking.tick() }
    clock.add(3 * HOUR)
    const again = make()
    expect(again.active()!.idleSince).toBe(t.startedAt + 5 * MIN)
    expect(again.stop()!.endedAt).toBe(clock.now())
  })
})

describe('meeting entries', () => {
  it('a recording that stops becomes one entry in its workspace; stopping again moves the same entry', () => {
    const { store, clock, tracking } = setup()
    const folder = store.createFolder('Clients')
    store.setWorkspace(folder.id, { calendarIds: [], autoAssign: true })
    const m = store.createMeeting({ title: 'Standup', startedAt: clock.now(), endedAt: clock.now() + 15 * MIN, eventId: null, app: 'Zoom', attendees: [], state: 'done' })
    store.addToFolder(folder.id, m.id)
    const first = tracking.recordMeeting(m.id)!
    expect(first).toMatchObject({ source: 'meeting', meetingId: m.id, workspaceId: folder.id, label: 'Standup', startedAt: m.startedAt, endedAt: m.startedAt + 15 * MIN })
    store.updateMeeting(m.id, { endedAt: m.startedAt + 40 * MIN })
    const second = tracking.recordMeeting(m.id)!
    expect(second.id).toBe(first.id)
    expect(second.endedAt).toBe(m.startedAt + 40 * MIN)
    expect(tracking.list().filter((e) => e.meetingId === m.id)).toHaveLength(1)
  })

  it('lasts the time recorded: a paused or resumed recording ends at its stop, without the pause', () => {
    const { store, clock, tracking } = setup()
    const m = store.createMeeting({ title: 'Paused', startedAt: clock.now(), endedAt: clock.now() + HOUR, durationMs: 40 * MIN, eventId: null, app: null, attendees: [], state: 'done' })
    expect(tracking.recordMeeting(m.id)).toMatchObject({ startedAt: m.startedAt + 20 * MIN, endedAt: m.startedAt + HOUR })
  })

  it('a meeting still recording or unknown gets none', () => {
    const { store, clock, tracking } = setup()
    const live = store.createMeeting({ title: 'Live', startedAt: clock.now(), endedAt: null, eventId: null, app: null, attendees: [], state: 'recording' })
    expect(tracking.recordMeeting(live.id)).toBeNull()
    expect(tracking.recordMeeting('missing')).toBeNull()
  })
})

describe('plan vs. actual', () => {
  it('splits a stretch at local midnight', () => {
    const start = new Date(2026, 11, 14, 23, 0).getTime()
    expect(splitByDay(start, start + 2 * HOUR)).toEqual([['2026-12-14', HOUR], ['2026-12-15', HOUR]])
  })

  it('totals planned blocks and meetings against timers and recordings, by day, workspace and task', () => {
    const day = new Date(2026, 11, 14).getTime()
    const { store, clock, tracking } = setup({ at: day + 9 * HOUR })
    const folder = store.createFolder('Acme')
    store.setWorkspace(folder.id, { calendarIds: ['cal-acme'], autoAssign: true })
    const task = store.createTask({ text: 'Draft proposal' })
    store.setTaskEstimate(task.id, 90)
    store.setTaskSchedule(task.id, { start: day + 10 * HOUR, end: day + 11 * HOUR, tz: 'Europe/Berlin' })
    // planned: the task's hour, a 30-min Acme meeting; left out: its own Google block, a declined one, an all-day one
    const events = [event({ start: day + 14 * HOUR, end: day + 14.5 * HOUR, calendar: { id: 'cal-acme', name: 'Acme', source: 'Google' } }),
      event({ start: day + 10 * HOUR, end: day + 11 * HOUR, taskId: task.id }), event({ start: day + 15 * HOUR, end: day + 16 * HOUR, declined: true }),
      event({ start: day, end: day + 24 * HOUR })]
    clock.set(day + 10 * HOUR)
    tracking.start({ taskId: task.id })
    clock.set(day + 10 * HOUR + 45 * MIN)
    tracking.stop()
    const m = store.createMeeting({ title: 'Acme sync', startedAt: day + 14 * HOUR, endedAt: day + 14 * HOUR + 20 * MIN, eventId: null, app: null, attendees: [], state: 'done' })
    store.addToFolder(folder.id, m.id)
    tracking.recordMeeting(m.id)
    clock.set(day + 18 * HOUR)
    const s = tracking.summary({ from: day, to: day + 24 * HOUR }, events)
    expect(s).toMatchObject({ plannedMinutes: 90, trackedMinutes: 65, timerMinutes: 45, meetingMinutes: 20 })
    expect(s.byDay).toEqual([{ day: '2026-12-14', plannedMinutes: 90, trackedMinutes: 65, timerMinutes: 45, meetingMinutes: 20 }])
    expect(s.byWorkspace).toEqual(expect.arrayContaining([
      { workspaceId: null, name: null, plannedMinutes: 60, trackedMinutes: 45, timerMinutes: 45, meetingMinutes: 0 },
      { workspaceId: folder.id, name: 'Acme', plannedMinutes: 30, trackedMinutes: 20, timerMinutes: 0, meetingMinutes: 20 }]))
    expect(s.byTask).toEqual([{ taskId: task.id, text: 'Draft proposal', estimatedMinutes: 90, plannedMinutes: 60, trackedMinutes: 45, timerMinutes: 45, meetingMinutes: 0 }])
  })

  it('counts a running timer to now, cut to the range', () => {
    const day = new Date(2026, 11, 14).getTime()
    const { clock, tracking } = setup({ at: day + 23 * HOUR })
    tracking.start({ label: 'Late' })
    clock.set(day + 25 * HOUR)
    expect(tracking.summary({ from: day, to: day + 24 * HOUR }).timerMinutes).toBe(60)
  })
})

describe('CSV export', () => {
  it('is RFC 4180 with a header, CRLF, quoted fields and defused formulas', () => {
    const day = new Date(2026, 11, 14).getTime()
    const { store, clock, tracking } = setup({ at: day + 9 * HOUR })
    tracking.start({ label: 'Review, "final"' })
    clock.add(30 * MIN)
    tracking.stop()
    tracking.start({ label: '=SUM(A1)' })
    clock.add(15 * MIN)
    tracking.stop()
    const task = store.createTask({ text: 'Plan Q1' })
    store.setTaskSchedule(task.id, { start: day + 13 * HOUR, end: day + 14 * HOUR })
    // a calendar event is planned time too; the task's own Google block is not counted twice
    const events = [event({ start: day + 15 * HOUR, end: day + 15.5 * HOUR, title: 'Client call' }), event({ start: day + 13 * HOUR, end: day + 14 * HOUR, title: 'Plan Q1', taskId: task.id })]
    const csv = tracking.exportCsv({ from: day, to: day + 24 * HOUR }, events)
    expect(csv.split('\r\n')).toEqual([
      'date,source,label,workspace,planned_min,tracked_min',
      '2026-12-14,timer,"Review, ""final""",,,30',
      "2026-12-14,timer,'=SUM(A1),,,15",
      '2026-12-14,plan,Plan Q1,,60,',
      '2026-12-14,calendar,Client call,,30,',
      '',
    ])
  })
})

describe('local API', () => {
  it('serves /time-entries (by workspace name) and /time-summary', async () => {
    const day = new Date(2026, 11, 14).getTime()
    const { store, clock, tracking } = setup({ at: day + 9 * HOUR })
    const folder = store.createFolder('Acme')
    tracking.start({ label: 'A', workspaceId: folder.id }); clock.add(30 * MIN); tracking.stop()
    tracking.start({ label: 'B' }); clock.add(10 * MIN); tracking.stop()
    const token = newLocalApiToken()
    const server = localApiServer({ store, version: '1', token: () => token, allowWrites: () => false, me: () => 'Me', setSummary: () => 'saved', setMyNotes: () => 'saved',
      time: { list: (f) => tracking.list(f), summary: (r) => tracking.summary(r) } })
    await server.apply({ enabled: true, port: 0 })
    cleanup.push(() => server.close())
    const get = async (path: string) => { const r = await fetch(`http://127.0.0.1:${server.state().port}${path}`, { headers: { Authorization: `Bearer ${token}` } }); return { status: r.status, body: await r.json() as any } }
    const all = await get('/api/v1/time-entries?from=2026-12-14&to=2026-12-15')
    expect(all.status).toBe(200)
    expect(all.body.entries.map((e: { label: string }) => e.label)).toEqual(['B', 'A'])
    expect(all.body.entries[0].startedAt).toMatch(/^2026-12-14T/)
    const acme = await get('/api/v1/time-entries?workspace=acme')
    expect(acme.body.entries.map((e: { label: string }) => e.label)).toEqual(['A'])
    const sum = await get(`/api/v1/time-summary?from=${day}&to=${day + 24 * HOUR}`)
    expect(sum.status).toBe(200)
    expect(sum.body).toMatchObject({ trackedMinutes: 40, timerMinutes: 40, plannedMinutes: 0 })
    expect((await get('/api/v1/time-summary?from=2026-12-15&to=2026-12-14')).status).toBe(400)
  })

  it('answers 404 without time tracking wired in', async () => {
    const { store } = setup()
    const token = newLocalApiToken()
    const server = localApiServer({ store, version: '1', token: () => token, allowWrites: () => false, me: () => 'Me', setSummary: () => 'saved', setMyNotes: () => 'saved' })
    await server.apply({ enabled: true, port: 0 })
    cleanup.push(() => server.close())
    const r = await fetch(`http://127.0.0.1:${server.state().port}/api/v1/time-entries`, { headers: { Authorization: `Bearer ${token}` } })
    expect(r.status).toBe(404)
  })
})

describe('timeblocking a task', () => {
  const mirror = (o: { connected?: boolean; write?: boolean; fail?: boolean } = {}) => {
    const calls: string[] = []
    const m: BlockMirror = { status: () => ({ connected: o.connected ?? true }), canWrite: () => o.write ?? true,
      pushBlock: async (task, calendarId) => { calls.push(`push ${task.id} ${task.scheduledStart}-${task.scheduledEnd} ${calendarId ?? ''}`); if (o.fail) throw new Error('quota'); return { eventId: 'ev1', calendarId: 'me@example.com' } },
      removeBlock: async (calendarId, eventId) => { calls.push(`remove ${calendarId} ${eventId}`) } }
    return { m, calls }
  }

  it('adds the columns once (a second open changes nothing) and keeps tasks without a plan as they were', () => {
    const { store, file } = setup()
    const t = store.createTask({ text: 'Plain' })
    expect(Object.keys(store.task(t.id)!)).not.toContain('scheduledStart')
    const again = openStore(file)
    cleanup.push(() => again.close())
    const cols = (again.db.prepare('PRAGMA table_info(meeting_tasks)').all() as Array<{ name: string }>).map((c) => c.name)
    expect(cols).toEqual(expect.arrayContaining(['estimated_minutes', 'scheduled_start', 'scheduled_end', 'scheduled_tz', 'google_event_id', 'google_calendar_id']))
  })

  it('checks a block: end after start, at most a day, a real time zone', () => {
    expect(cleanBlock({ start: 1000, end: 500 })).toBeUndefined()
    expect(cleanBlock({ start: 0, end: 86_400_001 })).toBeUndefined()
    expect(cleanBlock({ start: 1000, end: 2000, tz: 'Mars/Olympus' })).toBeUndefined()
    expect(cleanBlock({ start: 1000, end: 2000, tz: 'Europe/Berlin', syncToGoogle: true })).toEqual({ start: 1000, end: 2000, tz: 'Europe/Berlin', syncToGoogle: true })
  })

  it('schedules locally, mirrors to Google when asked, and moves the Google block with it after', async () => {
    const { store } = setup()
    const t = store.createTask({ text: 'Write report' })
    expect(store.setTaskEstimate(t.id, 45)?.estimatedMinutes).toBe(45)
    const { m, calls } = mirror()
    const local = await scheduleTask(store, m, t.id, cleanBlock({ start: 1_000_000, end: 4_600_000 })!)
    expect(local).toMatchObject({ google: 'skipped', task: { scheduledStart: 1_000_000, scheduledEnd: 4_600_000 } })
    expect(calls).toEqual([])
    const synced = await scheduleTask(store, m, t.id, cleanBlock({ start: 2_000_000, end: 5_600_000, tz: 'Europe/Berlin', syncToGoogle: true })!)
    expect(synced).toMatchObject({ google: 'synced', task: { scheduledTz: 'Europe/Berlin', googleEventId: 'ev1', googleCalendarId: 'me@example.com' } })
    // left out: a task with a Google block keeps it in step
    expect((await scheduleTask(store, m, t.id, cleanBlock({ start: 3_000_000, end: 6_600_000 })!)).google).toBe('synced')
    expect(calls).toHaveLength(2)
  })

  it('says why Google was not written, and keeps the local plan', async () => {
    const { store } = setup()
    const t = store.createTask({ text: 'A' })
    const block = cleanBlock({ start: 1_000_000, end: 2_000_000, syncToGoogle: true })!
    expect((await scheduleTask(store, undefined, t.id, block)).google).toBe('not-connected')
    expect((await scheduleTask(store, mirror({ write: false }).m, t.id, block)).google).toBe('read-only')
    const failed = await scheduleTask(store, mirror({ fail: true }).m, t.id, block)
    expect(failed).toMatchObject({ google: 'failed', error: 'quota', task: { scheduledStart: 1_000_000 } })
  })

  it('unschedules, unlinking its Google block and deleting it there when asked', async () => {
    const { store } = setup()
    const t = store.createTask({ text: 'B' })
    const { m, calls } = mirror()
    await scheduleTask(store, m, t.id, cleanBlock({ start: 1_000_000, end: 2_000_000, syncToGoogle: true })!)
    const r = await unscheduleTask(store, m, t.id, { removeFromGoogle: true })
    expect(r.google).toBe('removed')
    expect(calls.at(-1)).toBe('remove me@example.com ev1')
    expect(r.task).not.toHaveProperty('scheduledStart')
    expect(r.task).not.toHaveProperty('googleEventId')
    expect((await unscheduleTask(store, m, 'missing')).task).toBeNull()
  })
})
