import { describe, expect, it } from 'vitest'
import { dateBucket, dropPatch, groupTasks, isDropTarget, savedViewOf, shows, sortTasks, stillMoved, taskViewOf, undoPatch, withWaiting, DEFAULT_VIEW } from '../src/shared/taskViews'
import type { MeetingTask } from '../src/shared/types'

const now = new Date(2026, 11, 14, 15, 0).getTime()
const at = (days: number, h = 12, m = 0) => new Date(2026, 11, 14 + days, h, m).getTime()
let n = 0
const task = (o: Partial<MeetingTask> = {}): MeetingTask => ({ id: `t${++n}`, meetingId: null, text: `Task ${n}`, owner: null, email: null, dueDate: null, kind: 'action',
  done: false, reminderId: null, source: 'manual', createdAt: n, updatedAt: n, completedAt: null, ...o })

describe('date buckets', () => {
  it('puts a task by its local day: overdue, today, the next days, later, none', () => {
    expect(dateBucket(task(), now)).toBe('none')
    expect(dateBucket(task({ dueAt: at(-1) }), now)).toBe('overdue')
    expect(dateBucket(task({ dueAt: at(-1), done: true }), now)).toBe('earlier')
    expect(dateBucket(task({ dueAt: at(0, 0, 0) }), now)).toBe('day:0')
    expect(dateBucket(task({ dueAt: at(0, 23, 59) }), now)).toBe('day:0')
    expect(dateBucket(task({ dueAt: at(1, 0, 0) }), now)).toBe('day:1')
    expect(dateBucket(task({ dueAt: at(6) }), now)).toBe('day:6')
    expect(dateBucket(task({ dueAt: at(7) }), now)).toBe('later')
  })
  it('groups every bucket of a view in order, sorted inside, empty ones kept', () => {
    const a = task({ dueAt: at(0), priority: 3 }), b = task({ dueAt: at(0, 9), priority: 1 }), c = task({ dueAt: at(-2) }), d = task()
    const groups = groupTasks([a, b, c, d], { groupBy: 'date', sortBy: 'due' }, now)
    expect(groups.map(g => g.key)).toEqual(['overdue', 'day:0', 'day:1', 'day:2', 'day:3', 'day:4', 'day:5', 'day:6', 'later', 'none', 'earlier'])
    expect(groups.find(g => g.key === 'day:0')!.tasks.map(x => x.id)).toEqual([b.id, a.id])
    expect(groups.find(g => g.key === 'overdue')!.tasks).toEqual([c])
    expect(groups.find(g => g.key === 'none')!.tasks).toEqual([d])
    const byPriority = groupTasks([a, b, c, d], { groupBy: 'priority', sortBy: 'due' }, now)
    expect(byPriority.map(g => [g.key, g.tasks.length])).toEqual([['p:1', 1], ['p:2', 0], ['p:3', 1], ['p:0', 2]])
  })
})

describe('sorting', () => {
  const x = task({ text: 'banana', dueAt: at(2), priority: 2, createdAt: 10 }), y = task({ text: 'Apple', priority: 1, createdAt: 30 }),
    z = task({ text: 'cherry', dueAt: at(1), createdAt: 20 }), done = task({ text: 'aaa', dueAt: at(0), done: true, createdAt: 40 })
  it('by due date: soonest first, no date last, done after open', () => {
    expect(sortTasks([x, y, z, done], 'due').map(t => t.text)).toEqual(['cherry', 'banana', 'Apple', 'aaa'])
  })
  it('by priority: high first, none last', () => expect(sortTasks([x, y, z], 'priority').map(t => t.text)).toEqual(['Apple', 'banana', 'cherry']))
  it('by title, ignoring case; descending reverses it', () => {
    expect(sortTasks([x, y, z], 'title').map(t => t.text)).toEqual(['Apple', 'banana', 'cherry'])
    expect(sortTasks([x, y, z], 'title', true).map(t => t.text)).toEqual(['cherry', 'banana', 'Apple'])
  })
  it('by created: newest first', () => expect(sortTasks([x, y, z], 'created').map(t => t.text)).toEqual(['Apple', 'cherry', 'banana']))
})

describe('dropping on the board', () => {
  it('moves a dateless task to the noon of the column’s day', () => {
    expect(dropPatch(task(), 'day:1', now)).toEqual({ dueAt: at(1), hasDueTime: false })
    expect(dropPatch(task({ dueAt: at(-3) }), 'day:0', now)).toEqual({ dueAt: at(0), hasDueTime: false })
    expect(dropPatch(task({ dueAt: at(0) }), 'later', now)).toEqual({ dueAt: at(7), hasDueTime: false })
  })
  it('keeps a task’s time of day on its new day', () => {
    expect(dropPatch(task({ dueAt: at(0, 9, 30), hasDueTime: true }), 'day:3', now)).toEqual({ dueAt: at(3, 9, 30), hasDueTime: true })
  })
  it('clears the date on No date, and does nothing within the same column or onto overdue', () => {
    expect(dropPatch(task({ dueAt: at(2) }), 'none', now)).toEqual({ dueAt: null })
    expect(dropPatch(task({ dueAt: at(2) }), 'day:2', now)).toBeNull()
    expect(dropPatch(task(), 'none', now)).toBeNull()
    expect(dropPatch(task(), 'overdue', now)).toBeNull()
    expect(isDropTarget('overdue')).toBe(false)
    expect(isDropTarget('day:0')).toBe(true)
  })
  it('changes the priority on a priority board', () => {
    expect(dropPatch(task({ priority: 2 }), 'p:1', now)).toEqual({ priority: 1 })
    expect(dropPatch(task(), 'p:0', now)).toBeNull()
  })
  it('undo puts back the date, its time flag, or the priority', () => {
    const timed = task({ dueAt: at(0, 9, 30), hasDueTime: true })
    expect(undoPatch(timed, dropPatch(timed, 'day:3', now)!)).toEqual({ dueAt: at(0, 9, 30), hasDueTime: true })
    const plain = task()
    expect(undoPatch(plain, dropPatch(plain, 'day:1', now)!)).toEqual({ dueAt: null, hasDueTime: false })
    expect(undoPatch(task({ priority: 3 }), { priority: 1 })).toEqual({ priority: 3 })
    expect(undoPatch(task(), { priority: 1 })).toEqual({ priority: 0 })
  })
  it('undo only while nothing changed the card since the drop', () => {
    const moved = task({ dueAt: at(1, 12), priority: 2 })
    expect(stillMoved(moved, { ...moved }, { dueAt: moved.dueAt })).toBe(true)
    expect(stillMoved(moved, { ...moved, dueAt: at(2, 12) }, { dueAt: moved.dueAt })).toBe(false)
    expect(stillMoved(moved, { ...moved, hasDueTime: true }, { dueAt: moved.dueAt })).toBe(false)
    expect(stillMoved(moved, { ...moved, dueAt: at(2, 12) }, { priority: 2 })).toBe(true)
    expect(stillMoved(moved, { ...moved, priority: 3 }, { priority: 2 })).toBe(false)
    expect(stillMoved(moved, undefined, { priority: 2 })).toBe(false)
  })
})

describe('waiting', () => {
  it('the list puts open tasks waiting on someone in a group of their own, first', () => {
    const waits = task({ id: 'w', waitingSince: 1 }), doneWaiting = task({ id: 'd', waitingSince: 1, done: true }), plain = task({ id: 'p' })
    expect(withWaiting([{ key: 'none', tasks: [waits, doneWaiting, plain] }]).map(g => [g.key, g.tasks.map(x => x.id)]))
      .toEqual([['waiting', ['w']], ['none', ['d', 'p']]])
  })
})

describe('views', () => {
  it('reads a stored view, falling back field by field', () => {
    expect(taskViewOf(undefined)).toEqual(DEFAULT_VIEW)
    expect(taskViewOf({ layout: 'board', groupBy: 'nope', sortBy: 'title', show: 'all' })).toEqual({ layout: 'board', groupBy: 'date', sortBy: 'title', show: 'all' })
  })
  it('keeps a saved view only with an id and a name', () => {
    expect(savedViewOf({ id: 'v1', name: '  Board by priority ', layout: 'board', groupBy: 'priority' })).toEqual({ id: 'v1', name: 'Board by priority', layout: 'board', groupBy: 'priority', sortBy: 'due', show: 'open' })
    expect(savedViewOf({ id: 'v 1', name: 'x' })).toBeNull()
    expect(savedViewOf({ id: 'v1', name: '   ' })).toBeNull()
  })
  it('shows what each filter promises', () => {
    const open = task(), done = task({ done: true }), mail = task({ kind: 'follow-up' }), reminded = task({ reminderId: 'r' })
    expect([open, done, mail, reminded].filter(t => shows(t, 'open'))).toEqual([open, mail, reminded])
    expect([open, done].filter(t => shows(t, 'done'))).toEqual([done])
    expect([open, mail].filter(t => shows(t, 'email'))).toEqual([mail])
    expect([open, reminded].filter(t => shows(t, 'reminder'))).toEqual([reminded])
    expect([open, done].filter(t => shows(t, 'all'))).toEqual([open, done])
  })
})
