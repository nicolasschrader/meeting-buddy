import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { localApiServer, newLocalApiToken } from '../src/main/api/server'
import { readAttachment, textAttachment } from '../src/main/attachments'
import { contextTail } from '../src/main/chat'
import { createEventBus } from '../src/main/events'
import { enhance, enhancePrompt, transcriptHead } from '../src/main/notes/enhance'
import { mailtoOf, otterStatus } from '../src/main/otterConnector'
import { openStore, type Store } from '../src/main/store'
import { createReminder, draftEmail, extractSummaryItems, REMINDER_SCRIPT, todayBrief } from '../src/main/tasks'
import { createWebhooks, dispatchWebhook } from '../src/main/webhooks'
import { docToMd, mdToDoc } from '../src/shared/markdown'
import { isAppRoute } from '../src/shared/routes'
import { COMMUNICATION_FRAMEWORKS, SUMMARY_TEMPLATES, cleanTemplate, findTemplate, templateInstructions } from '../src/shared/templates'

const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'mb-v2-'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function newStore(): Store {
  const store = openStore(join(tempDir(), 'yogurt.db'))
  cleanup.push(() => store.close())
  return store
}
const base = { endedAt: null, eventId: null, app: 'Zoom', attendees: [], state: 'done' as const }

const SUMMARY = [
  '## Pricing for Acme renewal',
  '- Acme wants **20%** off for a 2-year term',
  '## Timeline',
  '- **Friday:** Send revised quote — after legal review',
  '- **Q3:** Launch the self-serve plan',
  '- Next week: decided to pause paid ads',
  '## Next steps',
  '- **Maya:** Send the revised quote to Acme, by Friday [email: maya@acme.com]',
  '- **You:** <mine>Book the security review</mine>',
  '- Update the pricing page [owner: Leo]',
].join('\n')

describe('summary templates and frameworks', () => {
  it('ships the built-in templates and frameworks', () => {
    expect(SUMMARY_TEMPLATES.map(t => t.id)).toEqual(['standard', 'one-on-one', 'sales', 'product-tech', 'user-interview', 'executive'])
    expect(COMMUNICATION_FRAMEWORKS.map(f => f.id)).toEqual(['one-on-one', 'sales-discovery', 'product-alignment', 'user-interview', 'executive-brief'])
    for (const f of COMMUNICATION_FRAMEWORKS) expect(f.sections.map(s => s.title)).toEqual(['Agenda', 'Problem', 'Solution approaches', 'What we need from attendees'])
  })
  it('cleans custom templates and never lets one replace a built-in', () => {
    expect(cleanTemplate({ id: 'sales', name: 'Mine' })).toBeUndefined()
    expect(cleanTemplate({ id: 'bad id!', name: 'x' })).toBeUndefined()
    const t = cleanTemplate({ id: 'board', name: ' Board update ', sections: ['KPIs', '', 3], guidance: ['Numbers first'] })
    expect(t).toEqual({ id: 'board', name: 'Board update', description: '', sections: ['KPIs'], guidance: ['Numbers first'] })
    expect(findTemplate('board', [t!])?.name).toBe('Board update')
    expect(templateInstructions(findTemplate('standard'))).toEqual([])
    expect(templateInstructions(findTemplate('sales')).join('\n')).toContain('"Critical event"')
  })
  it('puts template, workspace instructions and attachments after the transcript, and asks for Timeline and Next steps', () => {
    const prompt = enhancePrompt({ title: 'Acme', attendees: [], mine: '', transcript: 'You: hello', language: 'German',
      structured: true, template: findTemplate('executive'), agentMd: 'Always list risks.', attachments: '<attachment name="brief.md">\nBudget 40k\n</attachment>' })
    expect(prompt.startsWith(transcriptHead + 'You: hello')).toBe(true)
    const after = prompt.slice(prompt.indexOf('</transcript>'))
    for (const s of ['Budget 40k', 'Always list risks.', '"TL;DR"', '"## Timeline" (this exact heading, in English', '"## Next steps" (this exact English heading']) expect(after).toContain(s)
    // without the context nothing changes
    const plain = enhancePrompt({ title: 'Acme', attendees: [], mine: '', transcript: 'You: hello', language: 'German' })
    expect(plain).not.toContain('Timeline')
    expect(plain).not.toContain('<attachments>')
  })
})

describe('structured summaries still get their Next steps', () => {
  it('asks for Next steps when only Timeline bullets look like owners, and keeps the answer', async () => {
    const prompts: string[] = []
    const answers = ['## Pricing\n- Acme wants a discount\n## Timeline\n- **Friday:** Revised quote due', '## Next steps\n- **Maya:** Send the quote, by Friday']
    const llm = { contextSize: 100_000, count: async (t: string[]) => t.map(x => Math.ceil(x.length / 4)), chat: async (prompt: string) => { prompts.push(prompt); return answers[prompts.length - 1] ?? '' } }
    const md = await enhance({ meeting: { title: 'Acme', attendees: [] }, mine: '', language: 'en', context: { structured: true },
      segments: [{ id: 1, meetingId: 'm', track: 'them', startMs: 0, endMs: 1000, text: 'Maya will send the quote by Friday.', speaker: 'Maya' }] }, llm, () => {})
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('"## Next steps" section (this exact English heading')
    expect(md).toContain('## Next steps\n- **Maya:** Send the quote, by Friday')
  })
})

describe('Smart Workspaces: calendar meetings land in their folder', () => {
  it('assigns a recording or a linked meeting from a listed calendar, never a prepared note or with auto-assign off', () => {
    const store = newStore()
    const work = store.createFolder('Work'), side = store.createFolder('Side')
    expect(store.setWorkspace(work.id, { calendarIds: ['cal-work'], autoAssign: true, defaultTemplateId: 'sales', agentMd: 'Be brief.' })).toBe(true)
    expect(store.setWorkspace(side.id, { calendarIds: ['cal-work'], autoAssign: false })).toBe(true)
    expect(store.setWorkspace('missing', { calendarIds: [], autoAssign: true })).toBe(false)
    expect(store.folder(work.id)?.workspace).toEqual({ calendarIds: ['cal-work'], autoAssign: true, defaultTemplateId: 'sales', agentMd: 'Be brief.' })
    expect(store.folder(store.createFolder('Plain').id)?.workspace).toBeUndefined()

    const recorded = store.createMeeting({ ...base, state: 'recording', title: 'Standup', startedAt: Date.now(), eventId: 'ev1', eventCalendarId: 'cal-work' })
    expect(store.foldersOf(recorded.id).map(f => f.id)).toEqual([work.id])
    expect(store.workspacesOf(recorded.id).map(w => w.folderId)).toEqual([work.id])

    const prepared = store.createMeeting({ ...base, state: 'prepared', title: 'Later', startedAt: Date.now(), eventId: 'ev2', eventCalendarId: 'cal-work' })
    expect(store.foldersOf(prepared.id)).toEqual([])
    // it starts recording: now it belongs
    store.updateMeeting(prepared.id, { state: 'recording' })
    expect(store.foldersOf(prepared.id).map(f => f.id)).toEqual([work.id])

    const other = store.createMeeting({ ...base, title: 'Dentist', startedAt: Date.now(), eventId: 'ev3', eventCalendarId: 'cal-home' })
    expect(store.foldersOf(other.id)).toEqual([])
    const linked = store.createMeeting({ ...base, title: 'Ad hoc', startedAt: Date.now() })
    store.updateMeeting(linked.id, { eventId: 'ev4', eventCalendarId: 'cal-work' })
    expect(store.foldersOf(linked.id).map(f => f.id)).toEqual([work.id])
    expect(store.meeting(linked.id)?.eventCalendarId).toBe('cal-work')
  })
})

describe('tasks and timeline from summaries', () => {
  it('reads Next steps, checkboxes and the Timeline, in other languages too', () => {
    const { tasks, timeline } = extractSummaryItems(SUMMARY)
    expect(tasks).toEqual([
      { text: 'Send the revised quote to Acme', owner: 'Maya', email: 'maya@acme.com', dueDate: 'Friday', kind: 'follow-up', done: false },
      { text: 'Book the security review', owner: 'You', email: null, dueDate: null, kind: 'action', done: false },
      { text: 'Update the pricing page', owner: 'Leo', email: null, dueDate: null, kind: 'action', done: false },
    ])
    expect(timeline).toEqual([
      { label: 'Send revised quote', detail: 'after legal review', kind: 'event', atText: 'Friday' },
      { label: 'Launch the self-serve plan', detail: null, kind: 'milestone', atText: 'Q3' },
      { label: 'decided to pause paid ads', detail: null, kind: 'decision', atText: 'Next week' },
    ])
    const de = extractSummaryItems('## Nächste Schritte\n- **Jonas:** Angebot schicken\n## Notizen\n- [x] Raum gebucht\n- kein Task')
    expect(de.tasks.map(t => [t.owner, t.text, t.done])).toEqual([['Jonas', 'Angebot schicken', false], [null, 'Raum gebucht', true]])
    // after the editor saved it: escaped hints still read
    expect(extractSummaryItems('## Next steps\n- Ship \\[owner: Leo\\] \\[email: leo\\_x@acme.com\\]').tasks[0]).toMatchObject({ text: 'Ship', owner: 'Leo', email: 'leo_x@acme.com' })
  })

  it('keeps tasks in step with the summary: done and reminders survive a rewrite, manual tasks stay', () => {
    const store = newStore()
    const bus: string[] = []
    const m = store.createMeeting({ ...base, title: 'Acme renewal', startedAt: Date.parse('2026-12-01T10:00:00Z') })
    store.setNotes(m.id, { enhanced: SUMMARY })
    const tasks = store.tasks({ meetingId: m.id })
    expect(tasks.map(t => t.text)).toEqual(['Send the revised quote to Acme', 'Book the security review', 'Update the pricing page'])
    expect(tasks[0]).toMatchObject({ meetingTitle: 'Acme renewal', source: 'summary', done: false })
    expect(store.timeline(10).map(e => e.label)).toEqual(['Send revised quote', 'Launch the self-serve plan', 'decided to pause paid ads'])

    const quote = tasks[0]
    store.setTaskDone(quote.id, true)
    store.setTaskReminder(quote.id, 'x-apple-reminder://1')
    const manual = store.createTask({ meetingId: m.id, text: 'Call legal' })
    void bus
    // the summary is edited: the pricing page line goes, a new one comes
    store.setNotes(m.id, { enhanced: SUMMARY.replace('- Update the pricing page [owner: Leo]', '- **Leo:** Draft the FAQ') })
    const after = store.tasks({ meetingId: m.id })
    expect(after.find(t => t.id === quote.id)).toMatchObject({ done: true, reminderId: 'x-apple-reminder://1' })
    expect(after.map(t => t.text)).toContain('Draft the FAQ')
    expect(after.map(t => t.text)).not.toContain('Update the pricing page')
    expect(after.find(t => t.id === manual.id)?.source).toBe('manual')
    expect(store.tasks({ done: true }).map(t => t.id)).toEqual([quote.id])
    expect(store.deleteTask(manual.id)).toBe(true)
    // a checklist box in the summary is the truth: unticked in the editor, undone here
    store.setNotes(m.id, { enhanced: '- [x] Book the room' })
    const box = store.tasks({ meetingId: m.id })[0]
    expect(box).toMatchObject({ text: 'Book the room', done: true })
    store.setNotes(m.id, { enhanced: '- [ ] Book the room' })
    expect(store.task(box.id)?.done).toBe(false)
    // the Trash hides its tasks and timeline
    store.trashMeeting(m.id)
    expect(store.tasks({})).toEqual([])
    expect(store.timeline(10)).toEqual([])
  })

  it('announces new tasks on the event bus once each, only when asked (a finished summary), and hand-made ones at once', async () => {
    const { appEvents } = await import('../src/main/events')
    const seen: string[] = []
    const off = appEvents.subscribe(e => { if (e.type === 'task.created') seen.push(String((e.data.task as { text: string }).text)) })
    cleanup.push(off)
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'x', startedAt: Date.now() })
    store.setNotes(m.id, { enhanced: '## Next steps\n- **Ann:** Ship it' })
    expect(seen).toEqual([])
    expect(store.announceTasks(m.id).map(t => t.text)).toEqual(['Ship it'])
    store.setNotes(m.id, { enhanced: '## Next steps\n- **Ann:** Ship it\n- **Bo:** Test it' })
    store.announceTasks(m.id)
    store.announceTasks(m.id)
    store.createTask({ meetingId: m.id, text: 'By hand' })
    expect(seen).toEqual(['Ship it', 'Test it', 'By hand'])
  })
})

describe('meetingsSince catches late changes (updated_at)', () => {
  it('a late summary or an old import is seen by since-polling, and paging follows the change', () => {
    const store = newStore()
    const old = store.createMeeting({ ...base, title: 'Old', startedAt: Date.parse('2026-01-01T10:00:00Z'), endedAt: Date.parse('2026-01-01T11:00:00Z') })
    const since = Date.parse('2026-12-01T00:00:00Z')
    expect(store.meetingsSince({ since, limit: 10 })).toEqual([])
    store.touchMeeting(old.id, Date.parse('2026-12-05T00:00:00Z'))
    expect(store.meetingsSince({ since, limit: 10 }).map(m => [m.id, m.updatedAt])).toEqual([[old.id, Date.parse('2026-12-05T00:00:00Z')]])
    // imports are stamped on arrival though dated long ago
    const imported = store.createMeeting({ ...base, title: 'Imported', source: 'import', startedAt: Date.parse('2025-05-01T10:00:00Z') })
    expect(store.meetingsSince({ since: Date.now() - 60_000, limit: 10 }).map(m => m.id)).toEqual([imported.id])
  })
})

// ---------- Local API ----------
const TOKEN = newLocalApiToken()
async function api(o: { heartbeatMs?: number } = {}) {
  const store = newStore()
  const events = createEventBus(() => Date.parse('2026-12-12T09:00:00Z'))
  const server = localApiServer({ store, version: '2.0.0', token: () => TOKEN, allowWrites: () => false, me: () => 'Sam', events, heartbeatMs: o.heartbeatMs,
    setSummary: () => 'saved', setMyNotes: () => 'saved', now: () => Date.parse('2026-12-12T09:00:00Z') })
  await server.apply({ enabled: true, port: 0 })
  cleanup.push(() => server.close())
  const port = server.state().port!
  const call = async (path: string, token: string | null = TOKEN) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
    return { status: res.status, body: await res.json() as any }
  }
  /** opens the event stream; chunks arrive in `text` */
  const stream = (token = TOKEN) => new Promise<{ res: IncomingMessage; text: () => string; until: (s: string) => Promise<void>; close: () => void }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/api/v1/events', headers: { Authorization: `Bearer ${token}` } }, (res) => {
      let text = ''
      const waiters: Array<[string, () => void]> = []
      res.setEncoding('utf8')
      res.on('data', (c: string) => { text += c; for (const [s, r] of waiters.splice(0)) if (text.includes(s)) r(); else waiters.push([s, r]) })
      res.on('error', () => {})
      resolve({ res, text: () => text, until: (s) => new Promise(r => { if (text.includes(s)) r(); else waiters.push([s, r]) }), close: () => req.destroy() })
    })
    req.on('error', reject)
    req.end()
  })
  return { store, events, call, stream, port }
}

describe('Local API v2', () => {
  it('streams live events over SSE to an authorized client, with heartbeats', async () => {
    const { events, stream, port } = await api({ heartbeatMs: 30 })
    const s = await stream()
    cleanup.push(s.close)
    expect(s.res.statusCode).toBe(200)
    expect(s.res.headers['content-type']).toContain('text/event-stream')
    await s.until(': connected')
    events.emit('summary.ready', { meetingId: 'm1' })
    events.emit('task.created', { task: { id: 't1' } })
    await s.until('event: task.created')
    expect(s.text()).toContain('event: summary.ready\ndata: {"type":"summary.ready","at":"2026-12-12T09:00:00.000Z","meetingId":"m1"}')
    await s.until(': heartbeat')
    const denied = await new Promise<number>((resolve) => request({ host: '127.0.0.1', port, path: '/api/v1/events' }, (res) => { res.resume(); resolve(res.statusCode!) }).end())
    expect(denied).toBe(401)
  })

  it('lists tasks and the timeline', async () => {
    const { store, call } = await api()
    const m = store.createMeeting({ ...base, title: 'Acme', startedAt: Date.parse('2026-12-01T10:00:00Z') })
    store.setNotes(m.id, { enhanced: SUMMARY })
    const tasks = await call('/api/v1/tasks')
    expect(tasks.status).toBe(200)
    expect(tasks.body.tasks.map((t: { text: string }) => t.text)).toEqual(['Send the revised quote to Acme', 'Book the security review', 'Update the pricing page'])
    store.setTaskDone(tasks.body.tasks[0].id, true)
    expect((await call('/api/v1/tasks?done=false')).body.tasks).toHaveLength(2)
    expect((await call(`/api/v1/tasks?meeting=${m.id}&done=true`)).body.tasks).toHaveLength(1)
    expect((await call('/api/v1/tasks?done=maybe')).status).toBe(400)
    expect((await call('/api/v1/tasks?meeting=missing')).status).toBe(404)
    const timeline = await call('/api/v1/timeline?limit=2')
    expect(timeline.body.timeline).toEqual([
      expect.objectContaining({ label: 'Send revised quote', atText: 'Friday', meetingTitle: 'Acme', meetingStartedAt: '2026-12-01T10:00:00.000Z' }),
      expect.objectContaining({ label: 'Launch the self-serve plan', kind: 'milestone' }),
    ])
    expect((await call('/api/v1/tasks', null)).status).toBe(401)
  })

  it('filters tasks by due date, priority, folder and person, in the store and the API', async () => {
    const { store, call } = await api()
    const m = store.createMeeting({ ...base, title: 'Acme', startedAt: Date.parse('2026-12-01T10:00:00Z') })
    const other = store.createMeeting({ ...base, title: 'Other', startedAt: Date.parse('2026-12-02T10:00:00Z') })
    store.setNotes(m.id, { enhanced: SUMMARY })
    const loose = store.createTask({ meetingId: other.id, text: 'Elsewhere' })
    const [quote, review] = store.tasks({ meetingId: m.id })
    store.updateTask(quote.id, { dueAt: Date.parse('2026-12-05T12:00:00Z'), priority: 1 })
    store.updateTask(review.id, { dueAt: Date.parse('2026-12-09T12:00:00Z') })
    const folder = store.createFolder('Clients')
    store.addToFolder(folder.id, m.id)
    const texts = (list: Array<{ text: string }>) => list.map(t => t.text).sort()
    expect(texts(store.tasks({ from: Date.parse('2026-12-04T00:00:00Z'), to: Date.parse('2026-12-06T00:00:00Z') }))).toEqual(['Send the revised quote to Acme'])
    expect(texts(store.tasks({ priority: 1 }))).toEqual(['Send the revised quote to Acme'])
    expect(store.tasks({ priority: 0 })).toHaveLength(3)
    expect(texts(store.tasks({ folderId: folder.id }))).not.toContain(loose.text)
    expect(store.tasks({ folderId: folder.id })).toHaveLength(3)
    expect(texts(store.tasks({ person: 'MAYA@acme.com' }))).toEqual(['Send the revised quote to Acme'])
    expect(texts(store.tasks({ person: 'leo' }))).toEqual(['Update the pricing page'])
    expect(texts((await call('/api/v1/tasks?from=2026-12-04&to=2026-12-10')).body.tasks)).toEqual(['Book the security review', 'Send the revised quote to Acme'])
    expect(texts((await call('/api/v1/tasks?priority=1')).body.tasks)).toEqual(['Send the revised quote to Acme'])
    expect((await call('/api/v1/tasks?folder=clients')).body.tasks).toHaveLength(3)
    expect(texts((await call('/api/v1/tasks?person=Leo')).body.tasks)).toEqual(['Update the pricing page'])
    expect((await call('/api/v1/tasks?priority=4')).status).toBe(400)
    expect((await call('/api/v1/tasks?from=soon')).status).toBe(400)
    expect((await call('/api/v1/tasks?folder=nowhere')).status).toBe(404)
    expect((await call('/api/v1/tasks?folder=%20')).status).toBe(400)
    // a date alone is a local day: due 00:30 on the 9th here is in from=2026-12-09
    store.updateTask(review.id, { dueAt: new Date(2026, 11, 9, 0, 30).getTime(), hasDueTime: true })
    expect(texts((await call('/api/v1/tasks?from=2026-12-09&to=2026-12-10')).body.tasks)).toEqual(['Book the security review'])
    expect(texts((await call('/api/v1/tasks?from=2026-12-08&to=2026-12-09')).body.tasks)).toEqual([])
    // names and addresses beyond ASCII match in any case
    const ozge = store.createTask({ meetingId: other.id, text: 'Ask Özge', owner: 'Özge', email: 'ÉMILE@x.fr' })
    expect(store.tasks({ person: 'özge' }).map(t => t.id)).toEqual([ozge.id])
    expect(store.tasks({ person: 'émile@X.FR' }).map(t => t.id)).toEqual([ozge.id])
  })

  it('marks a task as waiting, keeping when it started', () => {
    const store = newStore()
    const t = store.createTask({ text: 'Hear back from Ann' })
    expect(t.waitingSince).toBeUndefined()
    const since = store.updateTask(t.id, { waiting: true })!.waitingSince!
    expect(since).toBeGreaterThan(0)
    expect(store.updateTask(t.id, { waiting: true })!.waitingSince).toBe(since)
    expect(store.updateTask(t.id, { waiting: false })!.waitingSince).toBeUndefined()
    // done ends the wait: reopened, it isn't waiting again
    store.updateTask(t.id, { waiting: true })
    store.setTaskDone(t.id, true)
    expect(store.task(t.id)!.waitingSince).toBeUndefined()
    expect(store.setTaskDone(t.id, false)!.waitingSince).toBeUndefined()
  })

  it('since-polling returns a late summary and points nextSince at that change', async () => {
    const { store, call } = await api()
    const old = store.createMeeting({ ...base, title: 'Old', startedAt: Date.parse('2026-01-01T10:00:00Z'), endedAt: Date.parse('2026-01-01T11:00:00Z') })
    store.touchMeeting(old.id, Date.parse('2026-12-10T08:00:00Z'))
    const r = await call('/api/v1/meetings?since=2026-12-01T00:00:00Z&limit=1')
    expect(r.body.meetings.map((m: { id: string }) => m.id)).toEqual([old.id])
    expect(r.body.nextSince).toBe('2026-12-10T08:00:00.000Z')
  })
})

// ---------- webhooks ----------
async function receiver(o: { status?: number; delayMs?: number } = {}) {
  const got: Array<{ headers: IncomingMessage['headers']; body: string }> = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => { got.push({ headers: req.headers, body }); setTimeout(() => { res.writeHead(o.status ?? 200); res.end('ok') }, o.delayMs ?? 0) })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  cleanup.push(() => new Promise<void>(r => { server.closeAllConnections(); server.close(() => r()) }))
  const a = server.address()
  return { url: `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/hook`, got }
}

describe('webhooks', () => {
  it('POSTs JSON with an HMAC-SHA256 signature over the exact body', async () => {
    const { url, got } = await receiver()
    const r = await dispatchWebhook(url, 'summary.ready', { meeting: { id: 'm1' }, agentMd: 'x' }, { secret: 's3cret', now: () => 0 })
    expect(r).toMatchObject({ ok: true, status: 200, event: 'summary.ready' })
    const body = got[0].body
    expect(JSON.parse(body)).toEqual({ event: 'summary.ready', sentAt: '1970-01-01T00:00:00.000Z', meeting: { id: 'm1' }, agentMd: 'x' })
    expect(got[0].headers['x-meeting-buddy-signature']).toBe('sha256=' + createHmac('sha256', 's3cret').update(body).digest('hex'))
    expect(got[0].headers['content-type']).toBe('application/json')
  })
  it('reports failures, bad URLs and timeouts without throwing', async () => {
    const failing = await receiver({ status: 500 })
    expect(await dispatchWebhook(failing.url, 'x', {})).toMatchObject({ ok: false, status: 500, error: 'HTTP 500' })
    expect(await dispatchWebhook('file:///etc/passwd', 'x', {})).toMatchObject({ ok: false })
    const slow = await receiver({ delayMs: 500 })
    expect(await dispatchWebhook(slow.url, 'x', {}, { timeoutMs: 50 })).toMatchObject({ ok: false, error: 'Timed out after 5 s' })
  })
  it('keeps the global URL and sealed secret in settings, dispatches to it and a workspace URL once each', async () => {
    const file = join(tempDir(), 'settings.json')
    const a = await receiver(), b = await receiver()
    const hooks = createWebhooks({ file, seal: (p) => 'sealed:' + p, open: (s) => s.replace(/^sealed:/, '') })
    expect(hooks.set({ url: 'ftp://nope' })).toBeNull()
    expect(hooks.set({ url: a.url, secret: 'k' })).toEqual({ url: a.url, hasSecret: true, lastDelivery: null })
    const results = await hooks.dispatch('summary.ready', { meeting: null }, [b.url, a.url, undefined])
    expect(results.map(r => r.ok)).toEqual([true, true])
    expect(a.got).toHaveLength(1)
    expect(b.got).toHaveLength(1)
    expect(a.got[0].headers['x-meeting-buddy-signature']).toMatch(/^sha256=[0-9a-f]{64}$/)
    expect((await hooks.test()).ok).toBe(true)
    expect(hooks.settings().lastDelivery).toMatchObject({ ok: true, event: 'webhook.test' })
  })
})

// ---------- attachments ----------
describe('attachments', () => {
  it('reads text files, refuses other kinds, and keeps PDFs without text', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'brief.md'), '# Brief\r\nBudget is 40k\n')
    writeFileSync(join(dir, 'data.json'), '{"a":1}')
    writeFileSync(join(dir, 'deck.pdf'), '%PDF-1.4')
    writeFileSync(join(dir, 'run.sh'), 'echo hi')
    expect(await readAttachment(join(dir, 'brief.md'))).toEqual({ name: 'brief.md', kind: 'md', textExcerpt: '# Brief\nBudget is 40k' })
    expect((await readAttachment(join(dir, 'data.json'))).textExcerpt).toBe('{\n  "a": 1\n}')
    expect(await readAttachment(join(dir, 'deck.pdf'))).toEqual({ name: 'deck.pdf', kind: 'pdf', textExcerpt: '' })
    await expect(readAttachment(join(dir, 'run.sh'))).rejects.toThrow(/can be attached/)
    expect(textAttachment('  ', '  ')).toBeUndefined()
  })
  it('adds, lists and removes; the text goes to Ask and summaries', () => {
    const store = newStore()
    const m = store.createMeeting({ ...base, title: 'Acme', startedAt: Date.now() })
    const a = store.addAttachment({ meetingId: m.id, path: '/tmp/brief.md', name: 'brief.md', kind: 'md', textExcerpt: 'Budget is 40k' })
    store.addAttachment({ meetingId: m.id, ...textAttachment('Agenda', 'Pricing\nTimeline')! })
    expect(store.attachments(m.id).map(x => x.name)).toEqual(['brief.md', 'Agenda'])
    const text = store.attachmentsText(m.id)
    expect(text).toBe('<attachment name="brief.md">\nBudget is 40k\n</attachment>\n<attachment name="Agenda">\nPricing\nTimeline\n</attachment>')
    expect(store.attachmentsText(m.id, 5)).toBe('<attachment name="brief.md">\nBudge\n…\n</attachment>')
    expect(contextTail({ title: 'Acme', attendees: [] }, { mine: '', enhanced: null, edited: false }, '', text)).toContain('Files attached to this meeting:\n<attachments>\n<attachment name="brief.md">')
    expect(store.removeAttachment(a.id)).toBe(true)
    expect(store.attachments(m.id).map(x => x.name)).toEqual(['Agenda'])
    store.deleteMeeting(m.id)
    expect(store.attachments(m.id)).toEqual([])
  })
})

// ---------- task actions ----------
describe('task actions', () => {
  const task = { id: 't1', meetingId: 'm1', text: 'Send the revised quote', owner: 'Maya Chen', email: null, dueDate: 'Friday', kind: 'follow-up' as const, done: false, reminderId: null, source: 'summary' as const, createdAt: 0, updatedAt: 0, completedAt: null }
  const meeting = { title: 'Acme "renewal"', startedAt: Date.parse('2026-12-01T10:00:00Z'), attendees: [{ name: 'Maya Chen', email: 'maya@acme.com' }] }

  it('creates an Apple Reminder with the words passed only as environment variables', async () => {
    const calls: Array<{ args: string[]; env: Record<string, string> }> = []
    const r = await createReminder({ ...task, text: 'Quote "x" & do shell script "rm -rf ~"' }, meeting, { platform: 'darwin', run: async (args, env) => { calls.push({ args, env }); return 'x-apple-reminder://ABC' } })
    expect(r).toEqual({ ok: true, reminderId: 'x-apple-reminder://ABC', listName: 'Meeting Buddy' })
    expect(calls[0].args).toEqual(REMINDER_SCRIPT.flatMap(l => ['-e', l]))
    expect(calls[0].args.join('\n')).not.toContain('rm -rf')
    expect(calls[0].env).toEqual({ MB_TITLE: 'Maya Chen: Quote "x" & do shell script "rm -rf ~"', MB_BODY: 'From "Acme "renewal"" (Dec 1, 2026)\nDue: Friday', MB_LIST: 'Meeting Buddy' })
    expect(await createReminder(task, meeting, { platform: 'linux' })).toMatchObject({ ok: false })
    expect(await createReminder(task, meeting, { platform: 'darwin', run: async () => { throw new Error('execution error: not allowed (-1743)') } })).toMatchObject({ ok: false, error: expect.stringContaining('Automation') })
  })

  it('drafts a follow-up email addressed to the owner', () => {
    const d = draftEmail(task, meeting, '## Next steps\n- **Leo:** Draft the FAQ')
    expect(d.to).toBe('maya@acme.com')
    expect(d.subject).toBe('Follow-up: Acme "renewal"')
    expect(d.body).toContain('Hi Maya,')
    expect(d.body).toContain('- Send the revised quote (by Friday)')
    expect(d.body).toContain('- Leo: Draft the FAQ')
    expect(d.mailtoUrl).toBe(mailtoOf({ to: 'maya@acme.com', subject: d.subject, body: d.body }))
    expect(d.mailtoUrl.startsWith('mailto:maya%40acme.com?subject=Follow-up%3A%20Acme%20%22renewal%22&body=')).toBe(true)
  })

  it('builds the Today brief: the day’s events, meetings, open tasks and earlier meetings with the same people', () => {
    const store = newStore()
    const at = new Date(2026, 11, 12, 9, 0).getTime()
    const earlier = store.createMeeting({ ...base, title: 'Intro with Maya', startedAt: new Date(2026, 10, 3, 10).getTime(), attendees: [{ name: 'Maya Chen', email: 'Maya@acme.com' }, { name: 'Sam', email: 'sam@me.com' }] })
    store.setNotes(earlier.id, { enhanced: '## Pricing\n- Wants a discount\n## Next steps\n- **Maya:** Send numbers' })
    const today = store.createMeeting({ ...base, title: 'Standup', startedAt: new Date(2026, 11, 12, 8).getTime() })
    store.rememberOwnEmail('sam@me.com')
    const events = [
      { id: 'e1', title: 'Acme follow-up', start: new Date(2026, 11, 12, 15).getTime(), end: new Date(2026, 11, 12, 16).getTime(), url: null, attendees: [{ name: 'Maya', email: 'maya@acme.com' }, { name: 'Sam', email: 'sam@me.com' }] },
      { id: 'e2', title: 'Tomorrow', start: new Date(2026, 11, 13, 9).getTime(), end: new Date(2026, 11, 13, 10).getTime(), url: null, attendees: [] },
    ]
    const brief = todayBrief(store, events, at, store.ownEmails())
    expect(brief.events.map(e => e.id)).toEqual(['e1'])
    expect(brief.meetings.map(m => m.id)).toEqual([today.id])
    expect(brief.openTasks.map(t => t.text)).toEqual(['Send numbers'])
    expect(brief.pastByAttendee.e1).toEqual([{ meetingId: earlier.id, title: 'Intro with Maya', startedAt: earlier.startedAt, preview: 'Wants a discount Maya: Send numbers', sharedWith: ['Maya'] }])
  })

  it('finds Otter where it is installed', () => {
    expect(otterStatus({ home: '/Users/x', exists: p => p === '/Users/x/Applications/Otter.app' })).toEqual({ installed: true, appPath: '/Users/x/Applications/Otter.app', devRepo: null })
    expect(otterStatus({ home: '/Users/x', exists: p => p === '/Users/x/Projects/otter' })).toEqual({ installed: false, appPath: null, devRepo: '/Users/x/Projects/otter' })
  })
})

describe('rich notes Markdown', () => {
  it('round-trips checklists, strikethrough, code, quotes and rules in the editor', () => {
    const md = ['## Plan', '- [ ] Book the room', '- [x] Send the agenda', '  - [ ] Nested', '~~old idea~~ and `npm run build`', '> Ship it', '> Twice', '---', '```ts', 'const x = 1', '```', '- plain bullet'].join('\n')
    const doc = mdToDoc(md, { rich: true })
    expect(doc.content!.map(n => n.type)).toEqual(['heading', 'taskList', 'paragraph', 'blockquote', 'horizontalRule', 'codeBlock', 'bulletList'])
    expect(doc.content![1].content![1]).toMatchObject({ type: 'taskItem', attrs: { checked: true } })
    expect(doc.content![5]).toEqual({ type: 'codeBlock', attrs: { language: 'ts' }, content: [{ type: 'text', text: 'const x = 1' }] })
    expect(docToMd(doc)).toBe(md)
    // typed text that only looks like Markdown stays text
    const literal = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '> not a quote ~~nor strike~~' }] }] }
    expect(mdToDoc(docToMd(literal), { rich: true })).toEqual(literal)
    // without rich nothing changes for older readers
    expect(mdToDoc('- [ ] x').content![0].type).toBe('bulletList')
  })
})

it('routes Today and Timeline', () => {
  expect(isAppRoute('/today')).toBe(true)
  expect(isAppRoute('/timeline')).toBe(true)
})
