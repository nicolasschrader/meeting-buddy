import { execFile } from 'node:child_process'
import type { EmailDraft, MeetingTask, ReminderResult, TaskKind, TaskScheduleResult, TimelineKind, TodayBrief, WebhookDelivery } from '../shared/types'
import { eventIds } from '../shared/calendarIdentity'
import { eventMeta, type CalEvent } from './calendar'
import type { Meeting, Person, Store } from './store'
import { splitAnchor, stripAnchors } from '../shared/markdown'
import { plainMentions } from '../shared/links'
import { dateParsers } from '../shared/searchQuery'
import { isTaskUrgency, type TaskUrgency } from '../shared/structuredTask'

/**
 * Tasks and the timeline, read out of a summary's Markdown, and what can be done with a task: an Apple Reminder,
 * a follow-up email draft, a dispatch to an agent's webhook, and the Today brief. No Electron here, so tests run it all.
 */

/** checkbox: it came from a "- [ ]" line, whose box is the truth about done (ticked or unticked in the editor) */
export type ExtractedTask = { text: string; owner: string | null; email: string | null; dueDate: string | null; kind: TaskKind; done: boolean; checkbox?: true
  /** the line's hidden id (shared/markdown.ts), and its index in the Markdown */
  anchor?: string; line?: number
  /** a Next steps bullet's own sub-bullets: its steps */
  subtasks?: string[]
  /** [quote: "…"]: the transcript's words it came from; [speaker: …] who said them, when the summary says */
  sourceQuote?: string; sourceSpeaker?: string
  /** [urgency: do_first|schedule|delegate|backlog] and [why: …] */
  urgency?: TaskUrgency; urgencyReason?: string }
export type ExtractedTimeline = { label: string; detail: string | null; kind: TimelineKind; atText: string | null }

/** "Next steps" in the languages summaries are written in, and the usual other names for it */
const NEXT_STEPS = /^(next steps|action items|actions|to-?dos?|tasks|follow[- ]?ups?|nächste schritte|aufgaben|maßnahmen|prochaines étapes|actions à mener|próximos pasos|próximos passos|prossimi passi|volgende stappen|następne kroki|nästa steg|næste skridt)$/i
const TIMELINE = /^(timeline|milestones|zeitplan|zeitleiste|meilensteine|chronologie|calendrier|cronología|cronologia|cronograma|tijdlijn|tidslinje|harmonogram|oś czasu)$/i
const HEADING = /^\s*#{1,6}\s+(.*)$/
const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/
const CHECKBOX = /^\\?\[([ xX])\\?\]\s+/

/** Markdown inline marks, <mine> tags and escapes out: the words as read */
export function plainInline(s: string): string {
  return s.replace(/<\/?mine>/g, '').replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1').replace(/\*\*|__|~~|`/g, '')
    .replace(/(^|\s)[*_](\S)/g, '$1$2').replace(/(\S)[*_](?=\s|$|[.,;:!?])/g, '$1').replace(/\\(.)/g, '$1').replace(/\s+/g, ' ').trim()
}

const taskKind = (text: string): TaskKind =>
  /^(decided|beschlossen|entschieden|décidé|decidido)\b/i.test(text) ? 'decision'
    : /\b(e-?mail|mail|send|follow[- ]?up|reach out|nachfassen|schicken|senden|melden)\b/i.test(text) ? 'follow-up' : 'action'

const timelineKind = (text: string): TimelineKind =>
  /\b(decid|decision|beschlo|entschied|agreed|vereinbart)/i.test(text) ? 'decision'
    : /\b(follow[- ]?up|check[- ]?in|nachfass|wiedervorlage)/i.test(text) ? 'follow-up'
      : /\b(launch|release|ship|deadline|milestone|go[- ]live|due|meilenstein|start)/i.test(text) ? 'milestone' : 'event'

const EMAIL = /[^\s@[\]<>()]+@[^\s@[\]<>()]+\.[^\s@[\]<>()]+/

/** One task line: "**Name:** what, by when [owner: X] [email: x@y.z]" */
export function parseTask(raw: string, done = false): ExtractedTask | undefined {
  let body = plainMentions(stripAnchors(raw.replace(/<\/?mine>/g, '').trim()))
  let owner: string | null = null, email: string | null = null, dueDate: string | null = null
  const bold = /^\*\*([^*\n]{1,60}?)(?::\*\*|\*\*:)\s*/.exec(body)
  if (bold) { owner = plainInline(bold[1]); body = body.slice(bold[0].length) }
  // the editor escapes what it saves ("\[owner: Leo\]", "maya\_x@…"): escaped characters are part of the value
  body = body.replace(/\s*\\?\[(owner|@|email|e-mail)\s*:?\s*((?:\\[^\]]|[^\]\\])+)\\?\]/gi, (_m, key: string, value: string) => {
    const v = plainInline(value)
    if (/mail/i.test(key)) { if (EMAIL.test(v)) email = EMAIL.exec(v)![0] } else if (v) owner = v
    return ''
  })
  body = body.replace(/\s*\\?\[([^\]\\\s]+@[^\]\\\s]+)\\?\]/g, (_m, v: string) => { email = v; return '' })
  // structured tasks: provenance and urgency, out before the due date (it is read from the end of the line)
  const meta: Pick<ExtractedTask, 'sourceQuote' | 'sourceSpeaker' | 'urgency' | 'urgencyReason'> = {}
  body = body.replace(TASK_TAG, (_m, key: string, value: string) => {
    const v = plainInline(value)
    const k = key.toLowerCase()
    if (k === 'quote' || k === 'source') { const q = unquote(v).slice(0, 1000); if (q) meta.sourceQuote = q }
    else if (k === 'speaker' || k === 'said by') { if (v) meta.sourceSpeaker = v.slice(0, 200) }
    else if (k === 'urgency') { const u = v.toLowerCase().replace(/[\s-]+/g, '_'); if (isTaskUrgency(u)) meta.urgency = u }
    else if (v) meta.urgencyReason = v.slice(0, 300)
    return ''
  })
  let text = plainInline(body)
  const due = /,?\s+\b(?:by|until|before|due|bis(?: zum| spätestens)?|avant|antes de|entro)\s+([^,;]{2,40}?)\.?$/i.exec(text)
  if (due) { dueDate = due[1].trim(); text = text.slice(0, due.index).trim() }
  text = text.replace(/[.;]\s*$/, '').trim()
  if (!text) return undefined
  return { text, owner, email, dueDate, kind: taskKind(text), done, ...meta }
}

/** a structured task's tags ([quote: …], [urgency: …], [why: …] and their other names), escaped by the editor or not */
const TASK_TAG = /\s*\\?\[(quote|source|speaker|said by|urgency|why|reason)\s*:\s*((?:\\[^\]]|[^\]\\])+)\\?\]/gi

/**
 * The summary as it is saved and shown: Next steps bullets without the structured tags, once read into their tasks
 * (store.ts setNotes). Lines stay where they were, so task anchors still find theirs.
 */
export function withoutTaskTags(md: string): string {
  let tasks = false
  return md.split('\n').map((line) => {
    const h = HEADING.exec(line)
    if (h) { tasks = NEXT_STEPS.test(plainInline(h[1]).replace(/[:：]\s*$/, '').trim()); return line }
    return tasks && ITEM.exec(line) ? line.replace(TASK_TAG, '') : line
  }).join('\n')
}

/** a quote without the quote marks the model put around it */
const unquote = (s: string) => s.trim().replace(/^["'“”‘’«»„]+|["'“”‘’«»„]+$/g, '').trim()

/** one transcript line, as quotes are looked for in it: who said it (as the summary's transcript named them) and when */
export type QuoteLine = { who: string; text: string; startMs: number }
const quoteWords = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean)

/**
 * Where in the transcript a task's quote was said: where its words run in order (across lines too; the line it starts
 * in), else the line holding most of them (at least 60%, of three words or more). Worked out here, never by the model:
 * the transcript it reads has no times. undefined: not found.
 */
export function locateQuote(quote: string, lines: QuoteLine[]): { speaker: string; startMs: number } | undefined {
  const want = quoteWords(quote)
  if (!want.length || !lines.length) return undefined
  const words = lines.map((l) => quoteWords(l.text))
  // every word of the transcript with the line it is in: the quote, word for word, may run across lines
  const flat = words.flatMap((ws, i) => ws.map((w) => ({ w, i })))
  for (let k = 0; k + want.length <= flat.length; k++) {
    if (want.every((w, j) => flat[k + j].w === w)) return { speaker: lines[flat[k].i].who, startMs: lines[flat[k].i].startMs }
  }
  // else the one line holding most of its words (a quote copied not quite word for word)
  let best: { score: number; line: QuoteLine } | undefined
  words.forEach((have, i) => {
    const bag = new Map<string, number>()
    for (const w of have) bag.set(w, (bag.get(w) ?? 0) + 1)
    let hit = 0
    for (const w of want) { const n = bag.get(w) ?? 0; if (n) { hit++; bag.set(w, n - 1) } }
    const score = hit / want.length
    if (!best || score > best.score) best = { score, line: lines[i] }
  })
  return best && best.score >= 0.6 && want.length >= 3 ? { speaker: best.line.who, startMs: best.line.startMs } : undefined
}

const DATEISH = /\d|\b(today|tomorrow|yesterday|week|month|quarter|q[1-4]|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|heute|morgen|woche|monat|ende|end|eod|eow|next|nächste)/i

export function parseTimeline(raw: string): ExtractedTimeline | undefined {
  let body = raw.replace(/<\/?mine>/g, '').trim(), atText: string | null = null
  const bold = /^\*\*([^*\n]{1,60}?)(?::\*\*|\*\*:?)\s*/.exec(body)
  if (bold) { atText = plainInline(bold[1]); body = body.slice(bold[0].length) }
  let text = plainInline(body)
  if (!atText) {
    const lead = /^([^:—–]{1,40}?)\s*(?::|—|–| - )\s+(.+)$/.exec(text)
    if (lead && DATEISH.test(lead[1])) { atText = lead[1].trim(); text = lead[2].trim() }
  }
  if (!text) return undefined
  const split = /\s+(?:—|–|-)\s+/.exec(text)
  const label = (split ? text.slice(0, split.index) : text).replace(/[.;]\s*$/, '').trim()
  const detail = split ? text.slice(split.index + split[0].length).trim() || null : null
  return label ? { label, detail, kind: timelineKind(text), atText } : undefined
}

/**
 * The tasks ("## Next steps" bullets, and "- [ ]" lines anywhere) and timeline ("## Timeline" bullets) of a summary.
 * Only top-level bullets: their sub-bullets are detail. Headings in other languages are matched by name too.
 */
export function extractSummaryItems(md: string, o: { /** each task's line index too */ lines?: boolean } = {}): { tasks: ExtractedTask[]; timeline: ExtractedTimeline[] } {
  const tasks: ExtractedTask[] = [], timeline: ExtractedTimeline[] = []
  let section: 'tasks' | 'timeline' | null = null
  /** the Next steps task the sub-bullets below belong to */
  let parent: ExtractedTask | undefined
  for (const [index, line] of (md ?? '').replace(/\r\n?/g, '\n').split('\n').entries()) {
    const h = HEADING.exec(line)
    if (h) {
      const name = plainInline(h[1]).replace(/[:：]\s*$/, '').trim()
      section = NEXT_STEPS.test(name) ? 'tasks' : TIMELINE.test(name) ? 'timeline' : null
      parent = undefined
      continue
    }
    const item = ITEM.exec(line)
    if (!item) { if (line.trim()) parent = undefined; continue }
    if (item[1].replace(/\t/g, '  ').length > 1) {
      // a Next steps bullet's sub-bullets are its steps ("- [ ] step" or "- step")
      if (parent) {
        const step = plainInline(stripAnchors(splitAnchor(item[2]).text).replace(CHECKBOX, ''))
        if (step) (parent.subtasks ??= []).push(step.slice(0, 500))
      }
      continue
    }
    parent = undefined
    const { text: body, anchor } = splitAnchor(item[2])
    const where = { ...(o.lines ? { line: index } : {}), ...(anchor ? { anchor } : {}) }
    const box = CHECKBOX.exec(body)
    if (box) {
      const t = parseTask(body.slice(box[0].length), box[1] !== ' ')
      if (t) { const task: ExtractedTask = { ...t, checkbox: true, ...where }; tasks.push(task); if (section === 'tasks') parent = task }
      continue
    }
    if (section === 'tasks') { const t = parseTask(body); if (t) { parent = { ...t, ...where }; tasks.push(parent) } }
    else if (section === 'timeline') { const e = parseTimeline(item[2]); if (e) timeline.push(e) }
  }
  return { tasks, timeline }
}

/** The "- [ ]" lines someone typed (My notes, a note, a day), at any depth: each a task of its own (source 'note') */
export function extractNoteTasks(md: string): ExtractedTask[] {
  const tasks: ExtractedTask[] = []
  // a fence's lines are code, never a task (and never get an anchor written in)
  let fence: string | null = null
  for (const [index, line] of (md ?? '').replace(/\r\n?/g, '\n').split('\n').entries()) {
    const f = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null; continue }
    if (f) { fence = f[1]; continue }
    const item = /^\s*[-*+]\s+(.*)$/.exec(line)
    if (!item) continue
    const { text: body, anchor } = splitAnchor(item[1])
    const box = CHECKBOX.exec(body + ' ')
    const t = box && parseTask(body.slice(Math.min(box[0].length, body.length)), box[1] !== ' ')
    if (t) tasks.push({ ...t, checkbox: true, line: index, ...(anchor ? { anchor } : {}) })
  }
  return tasks
}

/** what makes two tasks the same across summary rewrites */
export const taskKey = (t: { text: string; owner: string | null }) => `${(t.owner ?? '').toLowerCase().trim()}|${t.text.toLowerCase().replace(/\s+/g, ' ').trim()}`

/** lower case, letters and digits only (any script), single spaces */
const words = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** taskKey that also ignores punctuation */
export const looseTaskKey = (t: { text: string; owner: string | null }) => `${words(t.owner ?? '')}|${words(t.text)}`
/** characters to turn a into b (Levenshtein) */
function charEdits(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = row
  }
  return prev[b.length]
}
/**
 * the same word, misspelt or half-typed: "secuirty" for "security", "ca" while "call" is typed (autosave lands mid-word);
 * not "quote" for "contract", and never another number or short word ("Q3"/"Q4", "10"/"15", "Tim"/"Tom")
 */
export function typo(a: string, b: string): boolean {
  if (a.startsWith(b) || b.startsWith(a)) return true
  if (/\p{N}/u.test(a + b) || Math.min(a.length, b.length) < 4) return false
  return charEdits(a, b) <= Math.floor(Math.max(a.length, b.length) / 4)
}
/** how far apart two task lines are, word by word: a typo costs 0.5, a word added or dropped 1, another word in its place 2 */
export function taskDistance(a: string, b: string): number {
  const x = words(a).split(' ').filter(Boolean), y = words(b).split(' ').filter(Boolean)
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j)
  for (let i = 1; i <= x.length; i++) {
    const row = [i]
    for (let j = 1; j <= y.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : typo(x[i - 1], y[j - 1]) ? 0.5 : 2))
    prev = row
  }
  return prev[y.length]
}
/** the same task reworded: one small edit, or one per five words in longer lines; swapping in another word (2) only passes in lines of 10+ words */
export const sameTask = (a: string, b: string) => {
  const d = taskDistance(a, b)
  return d <= Math.max(1, Math.floor(0.2 * Math.max(words(a).split(' ').length, words(b).split(' ').length)))
}

// ---------- dates ----------

/** a local day as its key, "2026-12-13" */
export const dayKeyOf = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
/** noon of a local day, where a task due that day sits (noon: never the day before or after across a clock change) */
export function noonOf(dayKey: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey)
  if (!m) return undefined
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)
  return d.getMonth() === Number(m[2]) - 1 ? d.getTime() : undefined
}
/** A free-text due date ("Friday", "Dec 18", "morgen") as a time, read from when it was said; a day alone is its noon */
export function dueAtOf(text: string, said: number): { at: number; hasTime: boolean } | undefined {
  for (const lang of ['en', 'de', 'fr', 'es', 'pt', 'it', 'nl']) {
    const r = dateParsers[lang].parse(text, new Date(said), { forwardDate: true })[0]
    if (!r) continue
    const d = r.start.date(), hasTime = r.start.isCertain('hour')
    return { at: hasTime ? d.getTime() : new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime(), hasTime }
  }
  return undefined
}

// ---------- Apple Reminders ----------

/** Runs osascript with these arguments and extra environment; resolves its stdout. */
export type ScriptRunner = (args: string[], env: Record<string, string>) => Promise<string>

/**
 * The script never contains the task's words: they arrive as environment variables, read by a constant shell
 * command, so nothing a summary says can become AppleScript or shell code. printf keeps UTF-8 intact.
 */
export const REMINDER_SCRIPT = [
  'on readEnv(k)',
  '  return do shell script "printf %s \\"$" & k & "\\"" without altering line endings',
  'end readEnv',
  'set theTitle to my readEnv("MB_TITLE")',
  'set theBody to my readEnv("MB_BODY")',
  'set theList to my readEnv("MB_LIST")',
  'tell application "Reminders"',
  '  if not (exists list theList) then make new list with properties {name:theList}',
  '  set r to make new reminder at end of list theList with properties {name:theTitle, body:theBody}',
  '  return id of r',
  'end tell',
]

export const osascript: ScriptRunner = (args, env) => new Promise((resolve, reject) => {
  // maxBuffer: a whole address book or Reminders list comes back as one JSON answer
  execFile('/usr/bin/osascript', args, { env: { ...process.env, ...env }, timeout: 30_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
    if (err) reject(new Error((stderr || err.message).trim())); else resolve(stdout.trim())
  })
})

const day = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

export async function createReminder(task: MeetingTask, meeting: Pick<Meeting, 'title' | 'startedAt'> | undefined,
  o: { platform?: string; run?: ScriptRunner; listName?: string } = {}): Promise<ReminderResult> {
  const listName = o.listName ?? 'Meeting Buddy'
  if ((o.platform ?? process.platform) !== 'darwin') return { ok: false, listName, error: 'Apple Reminders needs macOS.' }
  const title = (task.owner && !/^(you|du|me|ich)$/i.test(task.owner) ? `${task.owner}: ` : '') + task.text
  const body = [meeting ? `From "${meeting.title}" (${day(meeting.startedAt)})` : '', task.dueDate ? `Due: ${task.dueDate}` : ''].filter(Boolean).join('\n')
  try {
    const reminderId = await (o.run ?? osascript)(REMINDER_SCRIPT.flatMap((l) => ['-e', l]), { MB_TITLE: title.slice(0, 500), MB_BODY: body.slice(0, 4000), MB_LIST: listName })
    return reminderId ? { ok: true, reminderId, listName } : { ok: false, listName, error: 'Reminders gave no id.' }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return { ok: false, listName, error: /not allowed|-1743|not authorized/i.test(msg) ? 'Meeting Buddy is not allowed to control Reminders. Allow it in System Settings → Privacy & Security → Automation.' : msg.slice(0, 300) }
  }
}

// ---------- follow-up email ----------

const firstName = (s: string) => s.trim().split(/\s+/)[0] ?? ''

/** the next steps of a summary as plain lines */
const nextStepsOf = (summary: string | null) => summary ? extractSummaryItems(summary).tasks.map((t) => `- ${t.owner ? `${t.owner}: ` : ''}${t.text}${t.dueDate ? ` (by ${t.dueDate})` : ''}`) : []

export function draftEmail(task: MeetingTask, meeting: Pick<Meeting, 'title' | 'startedAt' | 'attendees'> | undefined, summary: string | null): EmailDraft {
  const owner = task.owner && !/^(you|du|me|ich)$/i.test(task.owner) ? task.owner : null
  const match = owner ? meeting?.attendees.find((a) => a.email && (a.name.toLowerCase() === owner.toLowerCase() || firstName(a.name).toLowerCase() === firstName(owner).toLowerCase())) : undefined
  const to = task.email ?? match?.email ?? null
  const subject = `Follow-up: ${meeting?.title ?? task.text}`.slice(0, 200)
  const others = nextStepsOf(summary).filter((l) => !l.toLowerCase().includes(task.text.toLowerCase()))
  const body = [
    `Hi ${owner ? firstName(owner) : 'there'},`,
    '',
    meeting ? `Following up on "${meeting.title}" (${day(meeting.startedAt)}):` : 'A quick follow-up:',
    '',
    `- ${task.text}${task.dueDate ? ` (by ${task.dueDate})` : ''}`,
    ...(others.length ? ['', 'Other next steps from the meeting:', ...others.slice(0, 8)] : []),
    '',
    'Thanks,',
  ].join('\n')
  const mailtoUrl = `mailto:${to ? encodeURIComponent(to) : ''}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  return { to, subject, body, mailtoUrl }
}

// ---------- dispatch to an agent ----------

export type Dispatch = (url: string, event: string, payload: Record<string, unknown>) => Promise<WebhookDelivery>

export function taskDispatchPayload(task: MeetingTask, meeting: Meeting | undefined, summary: string | null, workspaceAgentMd: string | null) {
  return {
    task,
    meeting: meeting ? { id: meeting.id, title: meeting.title, startedAt: new Date(meeting.startedAt).toISOString(), attendees: meeting.attendees, summary } : null,
    workspaceAgentMd,
  }
}

// ---------- Today ----------

export type BriefStore = {
  meetingsBetween(from: number, to: number): Meeting[]
  tasks(filter: { done?: boolean }): MeetingTask[]
  dueTasks(from: number, to: number): MeetingTask[]
  meetingsWithPeople(people: Person[], before: number, limit: number): Array<{ meeting: Meeting; sharedWith: string[] }>
  preview(meetingId: string): string
  meetingForEvent(eventId: string): Meeting | undefined
}

/** the local day around a time */
export function dayBounds(at: number): { start: number; end: number } {
  const d = new Date(at)
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return { start, end: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() }
}

/**
 * My open tasks due in the 14 days before the local day of now, by their day, oldest first: what is left over from earlier
 * days. Mine: a day note's own lines, no owner, "you"/"me", or my name (me: the person's name). Only asked for today
 */
export function overdueByDay(store: Pick<BriefStore, 'dueTasks'>, at: number, now = Date.now(), me = ''): TodayBrief['overdueByDay'] {
  const today = dayBounds(now).start
  if (dayBounds(at).start !== today) return []
  const days = new Map<string, MeetingTask[]>()
  const d = new Date(today)
  for (const task of store.dueTasks(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 14).getTime(), today)) {
    if (!mine(task, me)) continue
    const day = dayKeyOf(task.dueAt!)
    days.set(day, [...days.get(day) ?? [], task])
  }
  return [...days].map(([day, tasks]) => ({ day, tasks }))
}

const mine = (task: MeetingTask, me: string) => {
  if (task.source === 'note' && task.meetingKind === 'day' || !task.owner || /^(you|du|me|ich)$/i.test(task.owner)) return true
  const owner = task.owner.trim().toLowerCase(), name = me.trim().toLowerCase()
  return !!name && (owner === name || owner === name.split(/\s+/)[0])
}

export function todayBrief(store: BriefStore, events: CalEvent[], at: number, ownEmails: string[] = [], me = ''): TodayBrief {
  const { start, end } = dayBounds(at)
  const own = new Set(ownEmails.map((e) => e.toLowerCase()))
  const dayEvents = events.filter((e) => e.end > start && e.start < end && !e.declined).sort((a, b) => a.start - b.start)
  const pastByAttendee: TodayBrief['pastByAttendee'] = {}
  for (const e of dayEvents) {
    const people = e.attendees.filter((p) => !(p.email && own.has(p.email.toLowerCase())) && !(e.ownEmail && p.email?.toLowerCase() === e.ownEmail.toLowerCase()))
    if (!people.length) continue
    const past = store.meetingsWithPeople(people, e.start, 3)
    if (past.length) pastByAttendee[e.id] = past.map(({ meeting, sharedWith }) => ({ meetingId: meeting.id, title: meeting.title, startedAt: meeting.startedAt, preview: store.preview(meeting.id), sharedWith }))
  }
  return {
    date: new Date(start).toISOString(),
    events: dayEvents.map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end, url: e.url, ...eventMeta(e), noteId: eventIds(e).map((id) => store.meetingForEvent(id)).find(Boolean)?.id ?? null })),
    meetings: store.meetingsBetween(start, end).map((m) => ({ id: m.id, title: m.title, startedAt: m.startedAt, endedAt: m.endedAt, state: m.state, attendees: m.attendees })),
    openTasks: store.tasks({ done: false }),
    dueTasks: store.dueTasks(start, end),
    overdueByDay: overdueByDay(store, at, Date.now(), me),
    pastByAttendee,
  }
}

/** a block a task may be planned in: whole minutes in UTC ms, end after start, at most a day; tz an IANA zone */
export function cleanBlock(raw: unknown): { start: number; end: number; tz: string | null; syncToGoogle?: boolean; calendarId?: string } | undefined {
  const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : undefined
  if (!o || typeof o.start !== 'number' || typeof o.end !== 'number' || !Number.isSafeInteger(o.start) || !Number.isSafeInteger(o.end)) return undefined
  if (o.end <= o.start || o.end - o.start > 86_400_000 || o.start < 0) return undefined
  let tz: string | null = null
  if (o.tz !== undefined) {
    if (typeof o.tz !== 'string' || o.tz.length > 64) return undefined
    try { tz = new Intl.DateTimeFormat('en-US', { timeZone: o.tz }).resolvedOptions().timeZone } catch { return undefined }
  }
  if (o.syncToGoogle !== undefined && typeof o.syncToGoogle !== 'boolean') return undefined
  if (o.calendarId !== undefined && (typeof o.calendarId !== 'string' || !o.calendarId || o.calendarId.length > 1024)) return undefined
  return { start: o.start, end: o.end, tz, ...(o.syncToGoogle === undefined ? {} : { syncToGoogle: o.syncToGoogle }), ...(o.calendarId === undefined ? {} : { calendarId: o.calendarId as string }) }
}

/**
 * Open tasks rolled over to today: one with a time of day keeps it on today's date, one with only a day (or none) is
 * due today alone (its noon, as noonOf keeps a day). Done, binned or unknown ones are left; the number moved.
 */
export function moveTasksToToday(store: Pick<Store, 'task' | 'updateTask'>, ids: string[], now = Date.now()): number {
  const d = new Date(now)
  let moved = 0
  for (const id of new Set(ids)) {
    const task = store.task(id)
    if (!task || task.done) continue
    const time = task.hasDueTime && task.dueAt != null ? new Date(task.dueAt) : undefined
    const dueAt = time ? new Date(d.getFullYear(), d.getMonth(), d.getDate(), time.getHours(), time.getMinutes(), time.getSeconds()).getTime()
      : new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime()
    if (task.dueAt === dueAt && !!task.hasDueTime === !!time) continue
    store.updateTask(id, { dueAt, hasDueTime: !!time })
    moved++
  }
  return moved
}

/** what scheduling needs of Google Calendar (googleCalendar/index.ts) */
export type BlockMirror = { status(): { connected: boolean }; canWrite(): boolean
  pushBlock(task: MeetingTask, calendarId?: string): Promise<{ eventId: string; calendarId: string }>; removeBlock(calendarId: string, eventId: string): Promise<void> }
type ScheduleStore = Pick<Store, 'task' | 'setTaskSchedule' | 'setTaskGoogleEvent'>
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300)

/**
 * Plans a task in a block, saved here first. The block goes to Google Calendar when syncToGoogle says so, and when
 * it is left out and the task already has a Google block (that block moves with it). syncToGoogle false on a task with
 * a block there unlinks it: the Google event stays as it is and no longer moves the task.
 */
export async function scheduleTask(store: ScheduleStore, google: BlockMirror | undefined, id: string, block: NonNullable<ReturnType<typeof cleanBlock>>): Promise<TaskScheduleResult> {
  const before = store.task(id)
  if (!before) return { task: null, google: 'skipped' }
  store.setTaskSchedule(id, { start: block.start, end: block.end, tz: block.tz })
  const toGoogle = block.syncToGoogle ?? !!before.googleEventId
  if (!toGoogle) {
    if (before.googleEventId) store.setTaskGoogleEvent(id, null)
    return { task: store.task(id) ?? null, google: 'skipped' }
  }
  if (!google?.status().connected) return { task: store.task(id) ?? null, google: 'not-connected' }
  if (!google.canWrite()) return { task: store.task(id) ?? null, google: 'read-only' }
  try {
    store.setTaskGoogleEvent(id, await google.pushBlock(store.task(id)!, block.calendarId))
    return { task: store.task(id) ?? null, google: 'synced' }
  } catch (e) {
    return { task: store.task(id) ?? null, google: 'failed', error: reason(e) }
  }
}

/**
 * Takes a task out of its block. Its Google event is always unlinked (it never moves the task again), and deleted
 * there with removeFromGoogle.
 */
export async function unscheduleTask(store: ScheduleStore, google: BlockMirror | undefined, id: string, o: { removeFromGoogle?: boolean } = {}): Promise<TaskScheduleResult> {
  const before = store.task(id)
  if (!before) return { task: null, google: 'skipped' }
  store.setTaskSchedule(id, null)
  const link = before.googleEventId && before.googleCalendarId ? { eventId: before.googleEventId, calendarId: before.googleCalendarId } : null
  if (link) store.setTaskGoogleEvent(id, null)
  const task = store.task(id) ?? null
  if (!link || !o.removeFromGoogle) return { task, google: 'skipped' }
  if (!google?.status().connected) return { task, google: 'not-connected' }
  if (!google.canWrite()) return { task, google: 'read-only' }
  try {
    await google.removeBlock(link.calendarId, link.eventId)
    return { task, google: 'removed' }
  } catch (e) {
    return { task, google: 'failed', error: reason(e) }
  }
}
