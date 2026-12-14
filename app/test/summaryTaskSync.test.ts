import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appEvents } from '../src/main/events'
import { openStore, type Store } from '../src/main/store'
import { sameTask, typo } from '../src/main/tasks'

const cleanup: Array<() => unknown> = []
afterEach(() => { for (const f of cleanup.splice(0).reverse()) f() })
function newStore(): Store {
  const dir = mkdtempSync(join(tmpdir(), 'mb-sync-'))
  const store = openStore(join(dir, 'yogurt.db'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close())
  return store
}
const base = { endedAt: null, eventId: null, app: 'Zoom', attendees: [], state: 'done' as const }
const SUMMARY = ['## Notes', '- Budget stays', '## Next steps', '- **Maya:** Send the revised quote to Acme', '- **You:** Book the security review'].join('\n')
function announced() {
  const seen: string[] = []
  cleanup.push(appEvents.subscribe(e => { if (e.type === 'task.created') seen.push(String((e.data.task as { text: string }).text)) }))
  return seen
}

describe('summary tasks across edits and rewrites', () => {
  it('a deleted summary task stays deleted when the summary is edited or written again', () => {
    const store = newStore()
    const seen = announced()
    const m = store.createMeeting({ ...base, title: 'Acme', startedAt: Date.now() })
    store.setNotes(m.id, { enhanced: SUMMARY })
    store.announceTasks(m.id)
    const quote = store.tasks({ meetingId: m.id })[0]
    expect(store.deleteTask(quote.id)).toBe(true)
    expect(store.deleteTask(quote.id)).toBe(false)
    store.setNotes(m.id, { enhanced: SUMMARY.replace('Budget stays', 'Budget stays as planned') })
    // regenerated: same task, other punctuation and case
    store.setNotes(m.id, { enhanced: SUMMARY.replace('Send the revised quote to Acme', 'send the revised quote to Acme!') })
    expect(store.tasks({ meetingId: m.id }).map(t => t.text)).toEqual(['Book the security review'])
    expect(store.task(quote.id)).toBeUndefined()
    store.announceTasks(m.id)
    expect(seen).toEqual(['Send the revised quote to Acme', 'Book the security review'])
  })

  it('a reworded or regenerated line keeps done, reminder and announced, and is not announced again', () => {
    const store = newStore()
    const seen = announced()
    const m = store.createMeeting({ ...base, title: 'Acme', startedAt: Date.now() })
    store.setNotes(m.id, { enhanced: SUMMARY })
    store.announceTasks(m.id)
    const review = store.tasks({ meetingId: m.id })[1]
    store.setTaskDone(review.id, true)
    store.setTaskReminder(review.id, 'x-apple-reminder://9')
    store.setNotes(m.id, { enhanced: SUMMARY.replace('Book the security review', 'Book the security review call') })
    expect(store.task(review.id)).toMatchObject({ text: 'Book the security review call', done: true, reminderId: 'x-apple-reminder://9' })
    store.setNotes(m.id, { enhanced: SUMMARY.replace('**You:** Book the security review', '**you:** BOOK the security-review.') })
    expect(store.task(review.id)).toMatchObject({ done: true, reminderId: 'x-apple-reminder://9' })
    store.announceTasks(m.id)
    expect(seen).toEqual(['Send the revised quote to Acme', 'Book the security review'])
    expect(store.tasks({ meetingId: m.id })).toHaveLength(2)
  })

  it('a different task of the same owner, or the same words of another owner, is a new task', () => {
    expect(sameTask('Send the quote to Acme', 'Send the contract to Acme')).toBe(false)
    expect(sameTask('Send the Q3 pricing quote over to Acme', 'Send the Q3 pricing contract over to Acme')).toBe(false)
    expect(sameTask('Book the secuirty review', 'Book the security review')).toBe(true)
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Acme', startedAt: Date.now() })
    store.setNotes(m.id, { enhanced: '## Next steps\n- **Maya:** Send the quote to Acme' })
    const quote = store.tasks({ meetingId: m.id })[0]
    store.setTaskDone(quote.id, true)
    store.setNotes(m.id, { enhanced: '## Next steps\n- **Maya:** Send the contract to Acme' })
    expect(store.tasks({ meetingId: m.id })).toMatchObject([{ text: 'Send the contract to Acme', done: false }])
    expect(store.task(quote.id)).toBeUndefined()
    const contract = store.tasks({ meetingId: m.id })[0]
    store.setNotes(m.id, { enhanced: '## Next steps\n- **Leo:** Send the contract to Acme' })
    expect(store.tasks({ meetingId: m.id })[0].id).not.toBe(contract.id)
  })

  it('a "- [ ]" line ticked in the app stays done through an unrelated edit; the box changed in the editor still wins', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Room', startedAt: Date.now() })
    store.setNotes(m.id, { enhanced: '## Notes\n- a\n- [ ] Book the room' })
    const box = store.tasks({ meetingId: m.id })[0]
    store.setTaskDone(box.id, true)
    store.setNotes(m.id, { enhanced: '## Notes\n- a, edited\n- [ ] Book the room' })
    expect(store.task(box.id)?.done).toBe(true)
    store.setNotes(m.id, { enhanced: '## Notes\n- a, edited\n- [x] Book the room' })
    expect(store.task(box.id)?.done).toBe(true)
    store.setNotes(m.id, { enhanced: '## Notes\n- a, edited\n- [ ] Book the room' })
    expect(store.task(box.id)?.done).toBe(false)
  })

  it('a typo fixed in a short line keeps the task; a deleted one stays deleted only for its own words', () => {
    const store = newStore()
    const seen = announced()
    const m = store.createMeeting({ ...base, title: 'Acme', startedAt: Date.now() })
    const md = (a: string, b: string) => `## Next steps\n- **You:** ${a}\n- **Maya:** ${b}`
    store.setNotes(m.id, { enhanced: md('Book the secuirty review', 'Call the venue') })
    store.announceTasks(m.id)
    const [review, venue] = store.tasks({ meetingId: m.id })
    store.setTaskDone(review.id, true)
    store.setTaskReminder(review.id, 'x-apple-reminder://1')
    store.setNotes(m.id, { enhanced: md('Book the security review', 'Call the venue') })
    expect(store.task(review.id)).toMatchObject({ text: 'Book the security review', done: true, reminderId: 'x-apple-reminder://1' })
    // a deleted task does not swallow a new, similar line
    store.deleteTask(venue.id)
    store.setNotes(m.id, { enhanced: md('Book the security review', 'Call the venues') })
    expect(store.tasks({ meetingId: m.id }).map(t => t.text)).toEqual(['Book the security review', 'Call the venues'])
    store.announceTasks(m.id)
    expect(seen).toEqual(['Book the secuirty review', 'Call the venue', 'Call the venues'])
  })

  it('the closest line gets the task, whatever the order of the lines', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Acme', startedAt: Date.now() })
    store.setNotes(m.id, { enhanced: '## Next steps\n- **Maya:** Send the signed pricing sheet over to Acme today' })
    const acme = store.tasks({ meetingId: m.id })[0]
    store.setTaskDone(acme.id, true)
    store.setNotes(m.id, { enhanced: '## Next steps\n- **Maya:** Send the signed pricing sheet over to Globex today\n- **Maya:** Send the signed pricing sheet to Acme today' })
    // both lines are near enough (10 words allow 2); dropping "over" (1) is nearer than Globex for Acme (2)
    expect(store.tasks({ meetingId: m.id })).toMatchObject([{ text: 'Send the signed pricing sheet over to Globex today', done: false }, { id: acme.id, text: 'Send the signed pricing sheet to Acme today', done: true }])
  })

  it('remembers when a task was ticked, not when it was last edited, and forgets it when unticked', () => {
    const store = newStore()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    try {
      const m = store.createMeeting({ ...base, title: 'Acme', startedAt: 1_000 })
      store.setNotes(m.id, { enhanced: SUMMARY })
      store.syncSummaryItems(m.id, SUMMARY)
      const [quote] = store.tasks({ meetingId: m.id })
      expect(quote.completedAt).toBeNull()
      clock.mockReturnValue(2_000)
      expect(store.setTaskDone(quote.id, true)?.completedAt).toBe(2_000)
      // moved and edited on a later day: updated_at moves, completed_at stays
      clock.mockReturnValue(9_000)
      const moved = SUMMARY.replace('- **Maya:** Send the revised quote to Acme\n- **You:** Book the security review', '- **You:** Book the security review\n- **Maya:** Send the revised quote to Acme')
      store.syncSummaryItems(m.id, moved)
      store.setTaskDone(quote.id, true)
      expect(store.task(quote.id)).toMatchObject({ done: true, updatedAt: 9_000, completedAt: 2_000 })
      expect(store.setTaskDone(quote.id, false)?.completedAt).toBeNull()
      // a box ticked in the summary counts from when it was read ticked
      clock.mockReturnValue(10_000)
      store.syncSummaryItems(m.id, '## Next steps\n- [x] **Maya:** Send the revised quote to Acme')
      expect(store.task(quote.id)).toMatchObject({ done: true, completedAt: 10_000 })
    } finally { clock.mockRestore() }
  })

  it('gives tasks done before completed_at existed their last edit as the time they were ticked', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mb-sync-'))
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'yogurt.db')
    openStore(file).close()
    const db = new DatabaseSync(file)
    db.exec(`ALTER TABLE meeting_tasks DROP COLUMN completed_at;
      INSERT INTO meeting_tasks (id, text, done, created_at, updated_at) VALUES ('a', 'Done', 1, 1, 500), ('b', 'Open', 0, 1, 600)`)
    db.close()
    const store = openStore(file)
    cleanup.push(() => store.close())
    expect(store.task('a')?.completedAt).toBe(500)
    expect(store.task('b')?.completedAt).toBeNull()
  })

  it('autosave mid-word and a fixed owner keep the task: three saves while typing "call", then "May" -> "Maya"', () => {
    const store = newStore()
    const seen = announced()
    const m = store.createMeeting({ ...base, title: 'Acme', startedAt: Date.now() })
    const md = (owner: string, text: string) => `## Next steps\n- **${owner}:** ${text}`
    store.setNotes(m.id, { enhanced: md('May', 'Book the security review') })
    store.announceTasks(m.id)
    const review = store.tasks({ meetingId: m.id })[0]
    store.setTaskDone(review.id, true)
    store.setTaskReminder(review.id, 'x-apple-reminder://2')
    for (const text of ['Book the security review c', 'Book the security review ca', 'Book the security review call', 'Book the security review cal'])
      store.setNotes(m.id, { enhanced: md('May', text) })
    store.setNotes(m.id, { enhanced: md('Maya', 'Book the security review call') })
    expect(store.tasks({ meetingId: m.id })).toMatchObject([{ id: review.id, owner: 'Maya', text: 'Book the security review call', done: true, reminderId: 'x-apple-reminder://2' }])
    store.announceTasks(m.id)
    expect(seen).toEqual(['Book the security review'])
  })

  it('another number or short word is not a typo', () => {
    expect(typo('secuirty', 'security')).toBe(true)
    expect(typo('ca', 'call')).toBe(true)
    for (const [a, b] of [['q3', 'q4'], ['10', '15'], ['tim', 'tom'], ['quote', 'contract']]) expect(typo(a, b)).toBe(false)
    expect(sameTask('Send the Q3 numbers to Tim', 'Send the Q4 numbers to Tim')).toBe(false)
    expect(sameTask('Call Tim about the budget', 'Call Tom about the budget')).toBe(false)
    expect(sameTask('Raise the price by 10%', 'Raise the price by 15%')).toBe(false)
  })
})

