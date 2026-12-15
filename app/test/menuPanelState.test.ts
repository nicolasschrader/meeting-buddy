import { describe, expect, it } from 'vitest'
import { groupTasks, isPanelTab, matches, openingTab, PANEL_TABS, progressOf, tabRoute, taskRoute } from '../src/renderer/src/windows/menuPanelState'
import { isAppRoute } from '../src/shared/routes'
import type { MeetingTask } from '../src/shared/types'

const at = (d: number, h = 12) => new Date(2026, 11, d, h).getTime()
const task = (id: string, dueAt?: number, done = false): MeetingTask => ({ id, meetingId: null, text: id, owner: null, email: null, dueDate: null, kind: 'action', done, reminderId: null,
  source: 'manual', createdAt: 0, updatedAt: 0, completedAt: null, ...(dueAt === undefined ? {} : { dueAt }) })

describe('menu bar panel state', () => {
  it('has five tabs and no agent tab', () => {
    expect(PANEL_TABS).toEqual(['now', 'today', 'calendar', 'tasks', 'notes'])
    expect(isPanelTab('agents')).toBe(false)
  })
  it('opens on Now while recording, Today otherwise, or on the tab asked for', () => {
    expect(openingTab(true)).toBe('now')
    expect(openingTab(false)).toBe('today')
    expect(openingTab(false, 'notes')).toBe('notes')
    expect(openingTab(true, 'bogus')).toBe('now')
  })
  it('sends ↗ only to pages the main window may open', () => {
    for (const tab of PANEL_TABS) expect(isAppRoute(tabRoute(tab, { id: 'm1' }))).toBe(true)
    expect(tabRoute('now', { id: 'm1' })).toBe('/note/m1')
    expect(tabRoute('tasks')).toBe('/timeline')
    expect(taskRoute({ meetingId: 'm1', meetingKind: 'meeting' })).toBe('/note/m1')
    expect(taskRoute({ meetingId: 'd1', meetingKind: 'day' })).toBe('/today')
    expect(taskRoute({ meetingId: null })).toBe('/timeline')
  })
  it('searches by every word, ignoring case and accents', () => {
    expect(matches('Café mit Jürgen', 'jurgen cafe')).toBe(true)
    expect(matches('Café mit Jürgen', 'jurgen tea')).toBe(false)
    expect(matches('anything', '  ')).toBe(true)
  })
  it('measures the recording against its event, and has no bar without one', () => {
    expect(progressOf({ eventStart: 0, eventEnd: 60 * 60_000 }, 15 * 60_000)).toEqual({ fraction: 0.25, leftMs: 45 * 60_000 })
    expect(progressOf({ eventStart: 0, eventEnd: 60_000 }, 120_000)).toEqual({ fraction: 1, leftMs: 0 })
    expect(progressOf({ eventStart: null, eventEnd: null }, 0)).toBeNull()
  })
  it('groups open tasks: overdue, today, upcoming, then no date; done ones left out', () => {
    const groups = groupTasks([task('later', at(20)), task('none'), task('today', at(15, 9)), task('old', at(10)), task('done', at(15), true), task('older', at(9))], at(15))
    expect(groups.map((g) => [g.key, g.tasks.map((x) => x.id)])).toEqual([['overdue', ['older', 'old']], ['today', ['today']], ['upcoming', ['later']], ['someday', ['none']]])
  })
})
