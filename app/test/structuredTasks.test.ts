import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { extractSummaryItems, locateQuote, parseTask } from '../src/main/tasks'
import { STRUCTURED_TASK_RULES, enhancePrompt } from '../src/main/notes/enhance'
import { cleanSubtasks } from '../src/shared/structuredTask'

const cleanup: Array<() => unknown> = []
afterEach(() => { for (const f of cleanup.splice(0).reverse()) f() })
function newStore(): Store {
  const dir = mkdtempSync(join(tmpdir(), 'mb-structured-'))
  const store = openStore(join(dir, 'yogurt.db'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close())
  return store
}
const base = { endedAt: null, eventId: null, app: 'Zoom', attendees: [], state: 'done' as const }

const SUMMARY = [
  '## Pricing',
  '- Acme wants a discount',
  '## Next steps',
  '- **Maya:** Send the revised quote to Acme, by Friday [urgency: do_first] [why: renewal closes Friday] [quote: "Maya, can you get Acme the new quote before Friday?"]',
  '  - Update the price sheet',
  '  - Email the quote to Dana',
  '- **You:** Book the security review [urgency: schedule] [why: needed before launch]',
].join('\n')

describe('reading structured tasks out of a summary', () => {
  it('a task line gives its urgency, reason and quote, and keeps its words and due date clean', () => {
    expect(parseTask('**Maya:** Send the quote, by Friday [urgency: do first] [why: closes Friday] [quote: "get Acme the quote"]')).toEqual({
      text: 'Send the quote', owner: 'Maya', email: null, dueDate: 'Friday', kind: 'follow-up', done: false,
      urgency: 'do_first', urgencyReason: 'closes Friday', sourceQuote: 'get Acme the quote' })
    // the editor escapes brackets; an unknown urgency is no urgency
    expect(parseTask('Book it \\[urgency: whenever\\] \\[quote: “Book it”\\]')).toMatchObject({ text: 'Book it', sourceQuote: 'Book it' })
    expect(parseTask('Book it [urgency: whenever]')?.urgency).toBeUndefined()
  })

  it('a Next steps bullet\'s sub-bullets are its steps; elsewhere sub-bullets stay detail', () => {
    const { tasks } = extractSummaryItems(SUMMARY)
    expect(tasks.map((t) => [t.text, t.subtasks])).toEqual([
      ['Send the revised quote to Acme', ['Update the price sheet', 'Email the quote to Dana']],
      ['Book the security review', undefined],
    ])
    expect(extractSummaryItems('## Pricing\n- Point\n  - detail').tasks).toEqual([])
  })

  it('finds where a quote was said, by words, never by what the model says of time', () => {
    const lines = [
      { who: 'You', text: 'Okay so pricing.', startMs: 0 },
      { who: 'Dana', text: 'Maya, can you get Acme', startMs: 61_000 },
      { who: 'Dana', text: 'the new quote before Friday?', startMs: 63_500 },
      { who: 'Maya', text: 'Sure, I will do that.', startMs: 70_000 },
    ]
    expect(locateQuote('Maya, can you get Acme the new quote before Friday?', lines)).toEqual({ speaker: 'Dana', startMs: 61_000 })
    expect(locateQuote('Sure I will do that', lines)).toEqual({ speaker: 'Maya', startMs: 70_000 })
    // most words of one line (a model that paraphrased a little), but not a word or two
    expect(locateQuote('sure I will do this', lines)).toEqual({ speaker: 'Maya', startMs: 70_000 })
    expect(locateQuote('pricing', lines)).toEqual({ speaker: 'You', startMs: 0 })
    expect(locateQuote('something nobody said at all', lines)).toBeUndefined()
  })

  it('the structured summary prompt asks for verb-first tasks, steps, urgency and quotes', () => {
    const p = enhancePrompt({ title: 'Acme', attendees: [], mine: '', transcript: 'You: hi', language: 'English', structured: true })
    for (const rule of STRUCTURED_TASK_RULES) expect(p).toContain(rule)
    expect(enhancePrompt({ title: 'Acme', attendees: [], mine: '', transcript: 'You: hi', language: 'English' })).not.toContain('[urgency:')
  })
})

describe('structured tasks in the store', () => {
  it('a summary saves steps, provenance from the transcript, and urgency; edits and rewrites keep ticks, ids and choices', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Acme', startedAt: Date.now() })
    store.addSegments([
      { meetingId: m.id, track: 'them', startMs: 61_000, endMs: 64_000, text: 'Maya, can you get Acme the new quote before Friday?', speaker: 'Dana' },
      { meetingId: m.id, track: 'me', startMs: 70_000, endMs: 72_000, text: 'And I will book the security review.', speaker: null },
    ])
    store.setNotes(m.id, { enhanced: SUMMARY })
    const [quote, review] = store.tasks({ meetingId: m.id })
    expect(quote).toMatchObject({ text: 'Send the revised quote to Acme', urgency: 'do_first', urgencyReason: 'renewal closes Friday',
      sourceQuote: 'Maya, can you get Acme the new quote before Friday?', sourceSpeaker: 'Dana', sourceTsMs: 61_000 })
    expect(quote.subtasks?.map((s) => [s.text, s.done])).toEqual([['Update the price sheet', false], ['Email the quote to Dana', false]])
    expect(review).toMatchObject({ urgency: 'schedule' })
    expect(review.subtasks).toBeUndefined()
    expect(review.sourceQuote).toBeUndefined()

    // the tags were read into the tasks and are not in the summary as saved
    expect(store.notes(m.id).enhanced).not.toMatch(/\[(urgency|why|quote):/)
    expect(store.notes(m.id).enhanced).toContain('- **Maya:** Send the revised quote to Acme, by Friday')

    const [first, second] = quote.subtasks!
    expect(store.toggleSubtask(quote.id, first.id, true)?.subtasks?.[0]).toEqual({ ...first, done: true })
    expect(store.toggleSubtask(quote.id, 'nope', true)).toBeUndefined()
    store.setTaskSubtasks(quote.id, [{ ...first, done: true }])
    store.setTaskUrgency(quote.id, 'delegate', 'Dana can do it')
    // the editor saves the summary again (no tags now), then it is written again with reworded steps and other tags
    store.setNotes(m.id, { enhanced: store.notes(m.id).enhanced + '\n' })
    store.setNotes(m.id, { enhanced: SUMMARY.replace('[urgency: do_first]', '[urgency: backlog]').replace('Update the price sheet', 'Refresh pricing sheet')
      .replace('Maya, can you get Acme the new quote before Friday?', 'Maya will send something') })
    const again = store.task(quote.id)!
    expect(again).toMatchObject({ urgency: 'delegate', urgencyReason: 'Dana can do it', sourceQuote: 'Maya, can you get Acme the new quote before Friday?', sourceSpeaker: 'Dana', sourceTsMs: 61_000 })
    // steps are the person's once there: the one removed by hand stays gone, rewording adds none
    expect(again.subtasks).toEqual([{ ...first, done: true }])
    expect(second.text).toBe('Email the quote to Dana')
  })

  it('a quote that is not in the transcript is never kept (it would be shown as said)', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Acme', startedAt: Date.now() })
    store.setNotes(m.id, { enhanced: '## Next steps\n- **You:** Call Acme [quote: "I will call Acme tomorrow morning"]' })
    const [task] = store.tasks({ meetingId: m.id })
    expect(task.text).toBe('Call Acme')
    expect(task.sourceQuote).toBeUndefined()
    expect(task.sourceTsMs).toBeUndefined()
  })

  it('steps and urgency set by hand, cleaned; null clears an urgency and its reason', () => {
    const store = newStore()
    const t = store.createTask({ text: 'Plan the offsite' })
    const steps = cleanSubtasks([{ text: '  Pick   a date ' }, { id: 'keep-me', text: 'Book', done: true }, { text: '' }, 7], () => 'new')!
    expect(steps).toEqual([{ id: 'new', text: 'Pick a date', done: false }, { id: 'keep-me', text: 'Book', done: true }])
    expect(store.setTaskSubtasks(t.id, steps)?.subtasks).toEqual(steps)
    expect(store.setTaskUrgency(t.id, 'schedule', '  next   quarter ')).toMatchObject({ urgency: 'schedule', urgencyReason: 'next quarter' })
    const cleared = store.setTaskUrgency(t.id, null, 'ignored')!
    expect(cleared.urgency).toBeUndefined()
    expect(cleared.urgencyReason).toBeUndefined()
    expect(store.setTaskSubtasks(t.id, [])?.subtasks).toBeUndefined()
    expect(store.setTaskUrgency('missing', 'backlog')).toBeUndefined()
  })

  it('the new columns are added once, to an existing database too', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mb-structured-'))
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
    openStore(join(dir, 'yogurt.db')).close()
    const store = openStore(join(dir, 'yogurt.db'))
    cleanup.push(() => store.close())
    const cols = (t: string) => (store.db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string; dflt_value: unknown }>)
    expect(cols('meeting_tasks').map((c) => c.name)).toEqual(expect.arrayContaining(['subtasks_json', 'source_quote', 'source_speaker', 'source_ts_ms', 'urgency', 'urgency_reason']))
    expect(cols('meetings').find((c) => c.name === 'note_kind')?.dflt_value).toBe("'meeting'")
    expect(cols('meetings').map((c) => c.name)).toContain('ideation_framework')
  })
})
