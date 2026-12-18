import { segmentSpeaker, speakerName } from './speakerName'
import type { CallSample } from './callNames/attribute'
import type { TranscriptionState } from '../shared/transcription'
import { eventIds, type CalEvent } from './calendar'
import { matchSearchPeople, uniqueSearchPeople } from '../shared/searchPeople'
import { oneEdit, parseSearchQuery, searchWords, type SearchOptions } from '../shared/searchQuery'
import { echoConfidence } from './asr/echo'
import { backfillPeople, contactSource, rememberPeople, resolvePeople, searchPeopleIndex, upsertContacts, type ContactRecord, type SyncedSource } from './people'
import { attendeeMembership, companyDomain, isRoom, matchingOwnEmail, normalizedEmail, personEmail, sameAttendeeMembership } from '../shared/people'
import type { MeetingSearch, SearchResult } from '../shared/types'
import type { FolderSuggestionRecord } from '../shared/folderSuggestion'
import { unusedPreparedNote } from '../shared/agendaNote'
import { speakerOrder } from '../shared/speakerColors'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { sourceOf, type TitleSource } from './titles'
import { libraryTables } from './library/store'
import { googleCalendarTables } from './googleCalendar/sync'
import { teamSyncTables } from './teamSync/schema'
import { DEFAULT_FOLDER_APPEARANCE, isFolderIcon, isFolderColor, type FolderAppearance } from '../shared/folderAppearance'
import { mdToDoc, newAnchor, notesWithoutAnchors, setBoxByAnchor, setLineByAnchor, splitAnchor, stripAnchors, taskLineBody, type PMNode } from '../shared/markdown'
import type { Backlink, Favorite, FavoriteKind, LinkSuggestion, MeetingAttachment, MeetingTask, NoteSide, PersonCard, PersonPatch, PersonView, TaskFilter, TaskKind, TaskPatch, TaskPriority, TimelineEntry, TimelineKind, WorkspaceConfig } from '../shared/types'
import { dueAtOf, extractNoteTasks, extractSummaryItems, locateQuote, withoutTaskTags, looseTaskKey, noonOf, taskDistance, taskKey, sameTask, typo, type ExtractedTask, type QuoteLine } from './tasks'
import { appEvents } from './events'
import { linksIn, plainMentions } from '../shared/links'
import { DEFAULT_IDEATION_FRAMEWORK, isIdeationFramework, type IdeationFramework, type NoteKind } from '../shared/ideation'
import { isTaskUrgency, readSubtasks, type Subtask, type TaskUrgency } from '../shared/structuredTask'

type Row = Record<string, unknown>

export type Person = { name: string; email: string | null }
export type Meeting = {
  id: string; title: string; startedAt: number; endedAt: number | null; eventId: string | null
  /** Calendar lookup date can differ from the recording date after manual linking. */
  eventStartedAt?: number | null
  /** Last successfully read calendar details remain available without calendar access. */
  eventEndedAt?: number | null
  eventTitle?: string | null
  eventCalendarName?: string | null
  eventCalendarSource?: string | null
  /** The calendar's own id, so a Smart Workspace can claim its meetings */
  eventCalendarId?: string | null
  /** Set by touchMeeting when something changed late (a summary, an import): the Local API's since-polling sees it */
  updatedAt?: number
  /** The summary template chosen for this meeting (templates:setForMeeting); its workspace's or the default otherwise */
  templateId?: string
  /** The event address, or a known own address matching an attendee on an unlinked note. */
  ownEmail?: string | null
  source?: string
  sourceId?: string
  app: string | null; attendees: Person[]; state: 'prepared' | 'recording' | 'stopped' | 'done'
  /** the language most of it was said in (whisper's name, e.g. "spanish"), once its transcript is done */
  language: string | null
  /** where the title came from: only a generic or auto one is replaced by a title from the notes */
  titleSource: TitleSource
  /** Preserve the saved list on calendar links after a manual edit or an import without edit history. */
  keepAttendees?: boolean
  /** Recorded duration when pauses or resumed sessions make wall duration inaccurate. */
  durationMs?: number
  /** Some recorded audio still needs a saved transcript, including earlier sessions. */
  transcriptionPending?: boolean
  /** This recording is transcribed from its saved audio rather than live. */
  transcriptionDeferred?: boolean
  summaryManual?: boolean
  transcriptionState?: TranscriptionState | null
  transcriptionAgain?: boolean
  /** when it was moved to the Trash; there it is out of every list, search and chat until restored */
  trashedAt?: number
  /** when it was starred: on the Favorites page */
  favoritedAt?: number
  /** 'note': a note of its own, out of the meeting lists until it records; a meeting otherwise */
  kind?: MeetingKind
  /** shared with the connected team (teamSync); a meeting is private, on this Mac only, unless set */
  visibility?: 'shared'
  /** 'ideation': a voice ideation note, summarised with ideationFramework (notes/ideation.ts); a meeting's notes when left out */
  noteKind?: NoteKind
  ideationFramework?: IdeationFramework | null
}
export type MeetingKind = 'meeting' | 'note' | 'day'
/** speaker: 'me' on the mic; on the other side the name the call app showed talking (callNames), null for Them */
export type Segment = { id: number; meetingId: string; track: 'me' | 'them'; startMs: number; endMs: number; text: string; speaker: string | null
  /** an echo of the other side found on the mic: kept, but out of the transcript, notes, search and export until shown again */
  hidden?: boolean
  /** High-confidence echo: retained for recovery, omitted from inline disclosures. */
  echoConfident?: boolean
  /** Shared display-only palette index, supplied by the transcript bridge. */
  speakerColor?: number }
export type Notes = { mine: string; enhanced: string | null; edited: boolean }

const toMeeting = (r: Row): Meeting => ({
  ...(r.summary_manual ? { summaryManual: true } : {}),
  ...(r.transcription_state ? { transcriptionState: r.transcription_state as TranscriptionState } : {}),
  ...(r.transcription_again ? { transcriptionAgain: true } : {}),
  ...(r.transcription_deferred ? { transcriptionDeferred: true } : {}),
  ...(r.transcription_pending ? { transcriptionPending: true } : {}),
  id: String(r.id), title: String(r.title), startedAt: Number(r.started_at), endedAt: r.ended_at == null ? null : Number(r.ended_at),
  eventId: r.event_id == null ? null : String(r.event_id), app: r.app == null ? null : String(r.app),
  attendees: JSON.parse(String(r.attendees)), state: r.state as Meeting['state'], language: r.language == null ? null : String(r.language),
  ...(r.keep_attendees ? { keepAttendees: true } : {}),
  titleSource: (r.title_source ?? 'user') as TitleSource,
  ...(r.source == null ? {} : { source: String(r.source) }),
  ...(r.source_id == null ? {} : { sourceId: String(r.source_id) }),
  ...(r.own_email == null ? {} : { ownEmail: String(r.own_email) }),
  ...(r.event_started_at == null ? {} : { eventStartedAt: Number(r.event_started_at) }),
  ...(r.event_ended_at == null ? {} : { eventEndedAt: Number(r.event_ended_at) }),
  ...(r.event_title == null ? {} : { eventTitle: String(r.event_title) }),
  ...(r.event_calendar_name == null ? {} : { eventCalendarName: String(r.event_calendar_name) }),
  ...(r.event_calendar_source == null ? {} : { eventCalendarSource: String(r.event_calendar_source) }),
  ...(r.visibility === 'shared' ? { visibility: 'shared' as const } : {}),
  ...(r.event_calendar_id == null ? {} : { eventCalendarId: String(r.event_calendar_id) }),
  ...(r.updated_at == null ? {} : { updatedAt: Number(r.updated_at) }),
  ...(r.template_id == null ? {} : { templateId: String(r.template_id) }),
  ...(r.duration_ms == null ? {} : { durationMs: Number(r.duration_ms) }),
  ...(r.trashed_at == null ? {} : { trashedAt: Number(r.trashed_at) }),
  ...(r.favorited_at == null ? {} : { favoritedAt: Number(r.favorited_at) }),
  ...(r.kind === 'note' || r.kind === 'day' ? { kind: r.kind } : {}),
  ...(r.note_kind === 'ideation' ? { noteKind: 'ideation' as const, ideationFramework: isIdeationFramework(r.ideation_framework) ? r.ideation_framework : null } : {}),
})
const draftLine = (s: Omit<Segment, 'id'>) => ({ ...s, speaker: segmentSpeaker(s.speaker) })
export const readDraftLines = (payload: unknown): Omit<Segment, 'id'>[] => JSON.parse(String(payload)).map(draftLine)

const toSegment = (r: Row): Segment => ({
  id: Number(r.id), meetingId: String(r.meeting_id), track: r.track as Segment['track'], startMs: Number(r.start_ms), endMs: Number(r.end_ms),
  text: String(r.text), speaker: segmentSpeaker(r.speaker), hidden: Number(r.hidden ?? 0) === 1,
  ...(Number(r.echo_confident ?? 0) === 1 ? { echoConfident: true } : {}),
})

/** Chinese, Japanese and Korean letters: searched by pairs of characters (they have NOFOLDERS_P between words) */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const CJK_RUNS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu

/** A named group of meetings; a meeting can be in several. count: how many meetings are in it */
export type Folder = FolderAppearance & { id: string; name: string; createdAt: number; count: number; /** its newest meeting's start; none when empty */ latestAt?: number
  /** Smart Workspace settings, when the folder has any */
  workspace?: WorkspaceConfig
  /** a team folder (teamSync), and whether its meetings' recordings go to the team server's storage */
  isShared?: true; audioSyncEnabled?: true }
const toFolder = (r: Row): Folder => ({ id: String(r.id), name: String(r.name), createdAt: Number(r.created_at), count: Number(r.count ?? 0), ...folderAppearance(r.icon, r.color),
  ...(r.latest_at == null ? {} : { latestAt: Number(r.latest_at) }), ...(r.workspace == null ? {} : { workspace: readWorkspace(r.workspace) }),
  ...(Number(r.is_shared ?? 0) === 1 ? { isShared: true as const } : {}), ...(Number(r.audio_sync_enabled ?? 0) === 1 ? { audioSyncEnabled: true as const } : {}) })
/** A workspace config from the window or the database, cleaned; undefined when it isn't one */
export function cleanWorkspace(v: unknown): WorkspaceConfig | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const str = (x: unknown, max: number) => typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : undefined
  if (o.calendarIds !== undefined && !Array.isArray(o.calendarIds)) return undefined
  const calendarIds = [...new Set(((o.calendarIds as unknown[] | undefined) ?? []).flatMap((x) => str(x, 500) ?? []))].slice(0, 50)
  const webhookUrl = str(o.webhookUrl, 2000)
  if (webhookUrl && !/^https?:\/\//i.test(webhookUrl)) return undefined
  const defaultTemplateId = str(o.defaultTemplateId, 64), agentMd = str(o.agentMd, 20_000)
  return { calendarIds, autoAssign: o.autoAssign !== false, ...(defaultTemplateId ? { defaultTemplateId } : {}), ...(agentMd ? { agentMd } : {}), ...(webhookUrl ? { webhookUrl } : {}) }
}
const readWorkspace = (raw: unknown): WorkspaceConfig => { try { return cleanWorkspace(JSON.parse(String(raw))) ?? { calendarIds: [], autoAssign: true } } catch { return { calendarIds: [], autoAssign: true } } }
const toTask = (r: Row): MeetingTask => ({ id: String(r.id), meetingId: r.meeting_id == null ? null : String(r.meeting_id), text: String(r.text), owner: r.owner == null ? null : String(r.owner),
  email: r.email == null ? null : String(r.email), dueDate: r.due_date == null ? null : String(r.due_date), kind: String(r.kind) as TaskKind, done: Number(r.done) === 1,
  reminderId: r.reminder_id == null ? null : String(r.reminder_id), source: r.source === 'manual' || r.source === 'note' ? r.source : 'summary', createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
  completedAt: r.completed_at == null ? null : Number(r.completed_at),
  ...(r.m_title == null ? {} : { meetingTitle: String(r.m_title), meetingStartedAt: Number(r.m_started_at) }),
  ...(r.m_kind === 'meeting' || r.m_kind === 'note' || r.m_kind === 'day' ? { meetingKind: r.m_kind } : {}),
  ...(r.anchor == null ? {} : { anchor: String(r.anchor) }), ...(r.side === 'mine' || r.side === 'enhanced' ? { side: r.side } : {}),
  ...(r.due_at == null ? {} : { dueAt: Number(r.due_at) }), ...(Number(r.has_due_time ?? 0) === 1 ? { hasDueTime: true as const } : {}),
  ...([1, 2, 3].includes(Number(r.priority)) ? { priority: Number(r.priority) as 1 | 2 | 3 } : {}), ...(r.body == null ? {} : { body: String(r.body) }),
  ...(r.waiting_since == null ? {} : { waitingSince: Number(r.waiting_since) }),
  ...(r.favorited_at == null ? {} : { favoritedAt: Number(r.favorited_at) }), ...(r.binned_at == null ? {} : { trashedAt: Number(r.binned_at) }),
  ...(r.estimated_minutes == null ? {} : { estimatedMinutes: Number(r.estimated_minutes) }),
  ...(r.scheduled_start == null || r.scheduled_end == null ? {} : { scheduledStart: Number(r.scheduled_start), scheduledEnd: Number(r.scheduled_end), ...(r.scheduled_tz == null ? {} : { scheduledTz: String(r.scheduled_tz) }) }),
  ...(r.google_event_id == null ? {} : { googleEventId: String(r.google_event_id), ...(r.google_calendar_id == null ? {} : { googleCalendarId: String(r.google_calendar_id) }) }),
  ...(r.assignment_status === 'proposed' || r.assignment_status === 'accepted' || r.assignment_status === 'declined'
    ? { assignmentStatus: r.assignment_status, ...(r.assigned_by == null ? {} : { assignedBy: String(r.assigned_by) }) } : {}),
  ...(r.subtasks_json == null ? {} : { subtasks: readSubtasks(r.subtasks_json) }),
  ...(r.source_quote == null ? {} : { sourceQuote: String(r.source_quote) }), ...(r.source_speaker == null ? {} : { sourceSpeaker: String(r.source_speaker) }),
  ...(r.source_ts_ms == null ? {} : { sourceTsMs: Number(r.source_ts_ms) }),
  ...(isTaskUrgency(r.urgency) ? { urgency: r.urgency, ...(r.urgency_reason == null ? {} : { urgencyReason: String(r.urgency_reason) }) } : {}) })
/** what a task event says of a change: completed on an open→done flip; updated on another change a reader sees (never its place, box or side) */
const taskChange = (was: MeetingTask, now: MeetingTask): 'task.completed' | 'task.updated' | undefined =>
  !was.done && now.done ? 'task.completed'
    : (['text', 'owner', 'email', 'dueDate', 'dueAt', 'hasDueTime', 'priority', 'body', 'waitingSince', 'done'] as const).some((k) => was[k] !== now[k]) ? 'task.updated' : undefined
/** the task columns and its meeting's title, start and kind */
const TASK_COLS = 't.*, m.title AS m_title, m.started_at AS m_started_at, m.kind AS m_kind'
const toAttachment = (r: Row): MeetingAttachment => ({ id: String(r.id), meetingId: String(r.meeting_id), name: String(r.name), kind: String(r.kind) as MeetingAttachment['kind'],
  path: r.path == null ? null : String(r.path), textExcerpt: String(r.text_excerpt ?? ''), createdAt: Number(r.created_at) })
const folderAppearance = (icon: unknown, color: unknown): FolderAppearance => ({ icon: isFolderIcon(icon) ? icon : 'folder', color: isFolderColor(color) ? color : 'default' })
/** a meeting column's value is not a meeting in the Trash */
const notTrashed = (col: string) => ` AND ${col} NOT IN (SELECT id FROM meetings WHERE trashed_at IS NOT NULL)`
const FOLDER_COLS = `sp.*, (SELECT count(*) FROM folder_meetings x WHERE x.folder_id = sp.id${notTrashed('x.meeting_id')}) AS count,
  (SELECT max(m.started_at) FROM folder_meetings x JOIN meetings m ON m.id = x.meeting_id WHERE x.folder_id = sp.id AND m.trashed_at IS NULL) AS latest_at,
  (SELECT w.config FROM workspace_configs w WHERE w.folder_id = sp.id) AS workspace`
/** a folder name: one line, trimmed, at most 200 characters; blank is no name */
const folderName = (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, 200)

export type MeetingCard = Meeting & { /** the first words of the notes, plain text; empty with none yet */ preview: string; folders?: Array<Pick<Folder, 'id' | 'name' | 'icon' | 'color'>> }
export type SnippetPart = { text: string; hit: boolean }
export type SearchHit = { meetingId: string; snippet: string; parts: SnippetPart[]; confident?: boolean; snippetField?: SearchResult['snippetField'] }

// where a matched word starts and ends in a snippet: characters no note or transcript contains
const OPEN = '\u0002', CLOSE = '\u0003'

const nodeText = (node: PMNode): string => node.text ?? (node.content ?? []).map(nodeText).join('')
const entities = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', '\u00a0']])
/** Decode after Markdown so escaped markup stays literal; FTS can mark a word inside an entity. */
function decodeEntities(text: string): string {
  return text.replace(/&([#\w\x02\x03]+);/g, (entity, marked: string) => {
    const name = marked.replace(/[\x02\x03]/g, '')
    const point = /^#x[\da-f]+$/i.test(name) ? parseInt(name.slice(2), 16) : /^#\d+$/.test(name) ? Number(name.slice(1)) : undefined
    const decoded = entities.get(name)
      ?? (point === undefined ? undefined : point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : '\uFFFD')
    if (decoded === undefined) return entity
    const visible = decoded.replace(/[\x02\x03]/g, '')
    return marked.includes(OPEN) ? OPEN + visible + CLOSE : visible
  })
}
/** Use the editor's Markdown parser, then discard formatting and link destinations. */
function plainLine(line: string): string {
  const body = stripAnchors(line).replace(/^\s*#{1,6}\s+/, '').replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/^\[[ xX]\]\s+/, '')
  return decodeEntities(nodeText(mdToDoc(body, { inlineCode: true })))
}
const HEADING_LINE = /^\s*#{1,6}\s+/
/** a heading ends with a dot between it and what follows, so "Budget" and "The Q3 budget…" don't run together */
const plain = (md: string) => md.split('\n').map(l => {
  const text = plainLine(l)
  return text + (HEADING_LINE.test(l) && text.trim() ? ' ·' : '')
}).join(' ').replace(/\s+/g, ' ').replace(/\s*·\s*$/, '').trim()

/** the first lines of the notes, headings left out (they say little on their own) */
function previewOf(enhanced: string | null, mine: string): string {
  // a checklist line reads as its words: "- [ ] Book the venue" -> "Book the venue"
  // the notes come cut at 600 characters: an anchor cut there is stripped too
  const md = stripAnchors(enhanced?.trim() ? enhanced : mine).replace(/[ \t]\^(?:t[0-9a-z]{0,7})?$/, '').replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[[ xX]\]\s+/gm, '$1')
  const body = md.split('\n').filter((l) => !HEADING_LINE.test(l)).join('\n')
  const text = plain(body.trim() ? body : md)
  return text.length > 240 ? text.slice(0, 240).replace(/\s+\S*$/, '') + '…' : text
}

/** a line's anchor in FTS highlight output, a mark inside it (the words split at "^"), so stripAnchors misses it: the marks stay, empty */
const MARKED_ANCHOR = /[ \t]\^[\u0002\u0003]*t(?:[\u0002\u0003]*[0-9a-z]){8}[\u0002\u0003]*(?=[ \t]*$)/gm
const unmarkAnchors = (s: string) => s.replace(MARKED_ANCHOR, (a) => a.replace(/[^\u0002\u0003]/g, '')).replaceAll(OPEN + CLOSE, '')
/** an FTS snippet with OPEN/CLOSE marks → pieces of plain text */
function partsOf(snippet: string): SnippetPart[] {
  const parts: SnippetPart[] = []
  const text = plain(unmarkAnchors(snippet)), words = [...text.matchAll(/\S+/g)]
  const first = Math.max(0, words.findIndex(w => w[0].includes(OPEN)) - 6), last = Math.min(words.length, first + 24)
  // Crop after cleaning: a raw FTS snippet can cut off the start of bold text or a link.
  const excerpt = (first ? '…' : '') + text.slice(words[first]?.index ?? 0, last < words.length ? words[last].index : text.length).trimEnd() + (last < words.length ? '…' : '')
  excerpt.split(OPEN).forEach((chunk, i) => {
    const [a, b] = i === 0 ? ['', chunk] : chunk.split(CLOSE).length > 1 ? [chunk.split(CLOSE)[0], chunk.split(CLOSE).slice(1).join('')] : [chunk, '']
    if (a) parts.push({ text: a, hit: true })
    if (b) parts.push({ text: b, hit: false })
  })
  return parts
}
const hitOf = (meetingId: string, parts: SnippetPart[]): SearchHit => ({ meetingId, parts, snippet: parts.map((p) => p.text).join('') })

/** pairs of characters in each run (one character alone when that is all there is) */
const pairsOf = (runs: string[]) => [...new Set(runs.flatMap((r) => (r.length < 2 ? [r] : Array.from({ length: r.length - 1 }, (_, i) => r.slice(i, i + 2)))))]

/** a short piece of text around the first pair, every pair in it marked */
function around(raw: string, pairs: string[]): SnippetPart[] {
  const text = plain(raw)
  const first = Math.max(0, text.indexOf(pairs[0]))
  const from = Math.max(0, first - 24), to = Math.min(text.length, first + 48)
  const piece = text.slice(from, to)
  const marked = new Array<boolean>(piece.length).fill(false)
  for (const p of pairs) for (let i = piece.indexOf(p); i !== -1; i = piece.indexOf(p, i + 1)) marked.fill(true, i, i + p.length)
  const parts: SnippetPart[] = []
  if (from > 0) parts.push({ text: '…', hit: false })
  for (let i = 0; i < piece.length; i++) {
    const last = parts.at(-1)
    if (last && last.hit === marked[i]) last.text += piece[i]
    else parts.push({ text: piece[i], hit: marked[i] })
  }
  if (to < text.length) parts.push({ text: '…', hit: false })
  return parts
}

/**
 * What the iPhone has to fetch again, by trigger so every write path is seen (the app, backup import, the Trash).
 * One row per thing: a new change drops its older row, so the log never outgrows what it describes and a
 * phone behind by any amount gets each thing once. companion/records.ts reads it.
 */
const COMPANION_SOURCES: Array<{ table: string; entity: string; id: string; update: string; changed?: string }> = [
  // only what the phone shows: opening a note or a folder suggestion is no change to it
  { table: 'meetings', entity: 'meeting', id: 'id', update: 'title, started_at, ended_at, attendees, app, trashed_at, language' },
  { table: 'notes', entity: 'notes', id: 'meeting_id', update: 'mine, enhanced' },
  { table: 'segments', entity: 'segments', id: 'meeting_id', update: 'start_ms, end_ms, text, speaker, hidden' },
  { table: 'folders', entity: 'folder', id: 'id', update: 'name' },
  { table: 'folder_meetings', entity: 'folderMembers', id: 'folder_id', update: 'folder_id, meeting_id' },
  { table: 'people', entity: 'people', id: 'email', update: 'display_name' },
  // a task as the phone ticks it: hidden while typed (trashed_at) or binned reads as gone
  // only when one really changed (a summary's sync writes every task again on each save); binned_at moves with deleted
  { table: 'meeting_tasks', entity: 'task', id: 'id', update: 'meeting_id, text, owner, due_at, has_due_time, priority, done, deleted, trashed_at, binned_at',
    changed: 'meeting_id, text, owner, due_at, has_due_time, priority, done, deleted, trashed_at' },
]
/** Raise when the triggers change: a database with an older set gets them made again. */
const COMPANION_TRIGGERS = 3
function companionTables(db: DatabaseSync) {
  // one transaction: a crash between making the log and filling it would leave old history out for good
  db.exec('BEGIN')
  try {
    const fresh = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'companion_changes'").get()
    db.exec(`CREATE TABLE IF NOT EXISTS companion_changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT NOT NULL, entity_id TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS companion_changes_entity ON companion_changes(entity, entity_id);
      CREATE TABLE IF NOT EXISTS companion_devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, public_key TEXT NOT NULL, paired_at INTEGER NOT NULL, last_seen INTEGER);
      CREATE TABLE IF NOT EXISTS companion_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`)
    // the epoch names this log: a phone seeing a new one starts again from 0 (its seq numbers mean nothing here)
    db.prepare(`INSERT ${fresh ? 'OR REPLACE' : 'OR IGNORE'} INTO companion_meta (key, value) VALUES ('epoch', ?)`).run(randomUUID())
    const version = db.prepare("SELECT value FROM companion_meta WHERE key = 'triggers'").get()?.value
    if (fresh || Number(version) !== COMPANION_TRIGGERS) {
      for (const r of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'companion\\_%' ESCAPE '\\'").all()) db.exec(`DROP TRIGGER "${String(r.name)}"`)
      // delete then insert, not OR REPLACE: an upsert outside a trigger overrides its conflict policy
      const log = (entity: string, id: string) => `DELETE FROM companion_changes WHERE entity = '${entity}' AND entity_id = ${id};
        INSERT INTO companion_changes (entity, entity_id, at) VALUES ('${entity}', ${id}, CAST(unixepoch('subsec') * 1000 AS INTEGER));`
      for (const s of COMPANION_SOURCES) {
        const when = s.changed ? ` WHEN ${s.changed.split(', ').map((c) => `old.${c} IS NOT new.${c}`).join(' OR ')}` : ''
        db.exec(`CREATE TRIGGER companion_${s.table}_ai AFTER INSERT ON ${s.table} BEGIN ${log(s.entity, `new.${s.id}`)} END;
          CREATE TRIGGER companion_${s.table}_ad AFTER DELETE ON ${s.table} BEGIN ${log(s.entity, `old.${s.id}`)} END;
          CREATE TRIGGER companion_${s.table}_au AFTER UPDATE OF ${s.update} ON ${s.table}${when} BEGIN ${log(s.entity, `old.${s.id}`)} ${log(s.entity, `new.${s.id}`)} END;`)
      }
      // a meeting to the Trash and back takes its tasks off the phone and back
      db.exec(`CREATE TRIGGER companion_meetings_tasks AFTER UPDATE OF trashed_at ON meetings BEGIN
        DELETE FROM companion_changes WHERE entity = 'task' AND entity_id IN (SELECT id FROM meeting_tasks WHERE meeting_id = new.id);
        INSERT INTO companion_changes (entity, entity_id, at) SELECT 'task', id, CAST(unixepoch('subsec') * 1000 AS INTEGER) FROM meeting_tasks WHERE meeting_id = new.id; END;`)
      db.prepare("INSERT OR REPLACE INTO companion_meta (key, value) VALUES ('triggers', ?)").run(String(COMPANION_TRIGGERS))
      // tasks came to the phone with version 2: the ones there already are new to it
      if (!fresh && Number(version) < 2) db.exec("INSERT OR IGNORE INTO companion_changes (entity, entity_id, at) SELECT 'task', id, 0 FROM meeting_tasks WHERE deleted = 0 AND trashed_at IS NULL")
    }
    // a database from before the log: everything in it is new to a phone
    if (fresh) for (const s of COMPANION_SOURCES) db.exec(`INSERT OR IGNORE INTO companion_changes (entity, entity_id, at) SELECT DISTINCT '${s.entity}', ${s.id}, 0 FROM ${s.table}`)
    db.exec('COMMIT')
  } catch (e) { db.exec('ROLLBACK'); throw e }
}

/**
 * Notes are searched by their words: a mention reads as its title, never its meetingbuddy:// address. The index holds
 * its own text in plain SQL (every build shares one profile, an older one must still save): the triggers put in the
 * raw Markdown, indexNoteWords then swaps in the words after each write here.
 */
const NOTES_INDEX = `
      CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(mine, enhanced);
      CREATE TRIGGER IF NOT EXISTS notes_ai AFTER INSERT ON notes BEGIN
        INSERT INTO notes_fts(rowid, mine, enhanced) VALUES (new.id, new.mine, new.enhanced); END;
      CREATE TRIGGER IF NOT EXISTS notes_ad AFTER DELETE ON notes BEGIN
        DELETE FROM notes_fts WHERE rowid = old.id; END;
      CREATE TRIGGER IF NOT EXISTS notes_au AFTER UPDATE OF mine, enhanced ON notes BEGIN
        DELETE FROM notes_fts WHERE rowid = old.id;
        INSERT INTO notes_fts(rowid, mine, enhanced) VALUES (new.id, new.mine, new.enhanced); END;`

/** a meeting's notes in search by their words (after any write of notes.mine or notes.enhanced) */
export function indexNoteWords(db: DatabaseSync, meetingId: string) {
  const r = db.prepare('SELECT id, mine, enhanced FROM notes WHERE meeting_id = ?').get(meetingId) as Row | undefined
  if (!r) return
  const mine = r.mine == null ? null : plainMentions(String(r.mine)), enhanced = r.enhanced == null ? null : plainMentions(String(r.enhanced))
  if (mine === r.mine && enhanced === r.enhanced) return
  db.prepare('DELETE FROM notes_fts WHERE rowid = ?').run(Number(r.id))
  db.prepare('INSERT INTO notes_fts(rowid, mine, enhanced) VALUES (?, ?, ?)').run(Number(r.id), mine, enhanced)
}

/** Meetings, transcripts and notes in one SQLite file, with full-text search. */
export class Store {
  /** public only so tests can poke at tables */
  readonly db: DatabaseSync
  constructor(file: string, o: { readOnly?: boolean } = {}) {
    this.db = o.readOnly ? new DatabaseSync(file, { readOnly: true }) : new DatabaseSync(file)
    // a second connection that only reads (search's thread): the app's own connection set the tables up
    if (o.readOnly) return
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS own_emails (email TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS meetings (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER, event_id TEXT, app TEXT,
        attendees TEXT NOT NULL DEFAULT '[]', state TEXT NOT NULL, language TEXT);
      CREATE INDEX IF NOT EXISTS meetings_started ON meetings(started_at);
      CREATE INDEX IF NOT EXISTS meetings_event ON meetings(event_id);
      CREATE TABLE IF NOT EXISTS segments (
        id INTEGER PRIMARY KEY AUTOINCREMENT, meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        track TEXT NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, text TEXT NOT NULL, speaker TEXT);
      CREATE INDEX IF NOT EXISTS segments_meeting ON segments(meeting_id, start_ms);
      CREATE TABLE IF NOT EXISTS notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT, meeting_id TEXT NOT NULL UNIQUE REFERENCES meetings(id) ON DELETE CASCADE,
        mine TEXT NOT NULL DEFAULT '', enhanced TEXT, edited INTEGER NOT NULL DEFAULT 0);

      CREATE VIRTUAL TABLE IF NOT EXISTS segments_fts USING fts5(text, content='segments', content_rowid='id');
      CREATE TRIGGER IF NOT EXISTS segments_ai AFTER INSERT ON segments BEGIN
        INSERT INTO segments_fts(rowid, text) VALUES (new.id, new.text); END;


${NOTES_INDEX}

      CREATE TABLE IF NOT EXISTS chat_turns (
        id INTEGER PRIMARY KEY AUTOINCREMENT, meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        question TEXT NOT NULL, answer TEXT NOT NULL DEFAULT '', stopped INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS chat_turns_meeting ON chat_turns(meeting_id, id);

      CREATE TABLE IF NOT EXISTS folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
      -- which meetings are in which folder: deleting either side drops the link, never the other side
      CREATE TABLE IF NOT EXISTS folder_meetings (
        folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE, meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        added_at INTEGER NOT NULL, PRIMARY KEY (folder_id, meeting_id));
      CREATE INDEX IF NOT EXISTS folder_meetings_meeting ON folder_meetings(meeting_id);
    `)
    const folderCols = (this.db.prepare('PRAGMA table_info(folders)').all() as Row[]).map((r) => r.name)
    if (!folderCols.includes('icon')) this.db.exec("ALTER TABLE folders ADD COLUMN icon TEXT NOT NULL DEFAULT 'folder'")
    if (!folderCols.includes('color')) this.db.exec("ALTER TABLE folders ADD COLUMN color TEXT NOT NULL DEFAULT 'default'")
    if (!folderCols.includes('position')) this.db.exec('ALTER TABLE folders ADD COLUMN position INTEGER')
    // notes tables made before "edited" existed (the developers' own copies) get it added
    const cols = (this.db.prepare('PRAGMA table_info(notes)').all() as Row[]).map((r) => String(r.name))
    if (!cols.includes('edited')) this.db.exec('ALTER TABLE notes ADD COLUMN edited INTEGER NOT NULL DEFAULT 0')
    const meetingCols = (this.db.prepare('PRAGMA table_info(meetings)').all() as Row[]).map((r) => String(r.name))
    if (!meetingCols.includes('dismissed_attendees')) this.db.exec('ALTER TABLE meetings ADD COLUMN dismissed_attendees TEXT')
    for (const [name, type] of [['suggested_folder_id', 'TEXT'], ['suggestion_state', 'TEXT'], ['suggestion_confidence', 'REAL'], ['suggestion_attempt', 'TEXT']]) {
      if (!meetingCols.includes(name)) this.db.exec(`ALTER TABLE meetings ADD COLUMN ${name} ${type}`)
    }
    if (!meetingCols.includes('prepared_event_end')) this.db.exec('ALTER TABLE meetings ADD COLUMN prepared_event_end INTEGER')
    if (!meetingCols.includes('last_opened_at')) this.db.exec('ALTER TABLE meetings ADD COLUMN last_opened_at INTEGER')
    if (!meetingCols.includes('speaker_order')) this.db.exec("ALTER TABLE meetings ADD COLUMN speaker_order TEXT NOT NULL DEFAULT '[]'")
    for (const name of ['source', 'source_id']) if (!meetingCols.includes(name)) this.db.exec(`ALTER TABLE meetings ADD COLUMN ${name} TEXT`)
    for (const [name, type] of [['event_ended_at', 'INTEGER'], ['event_title', 'TEXT'], ['event_calendar_name', 'TEXT'], ['event_calendar_source', 'TEXT'], ['own_email', 'TEXT']]) {
      if (!meetingCols.includes(name)) this.db.exec(`ALTER TABLE meetings ADD COLUMN ${name} ${type}`)
    }
    if (!meetingCols.includes('event_started_at')) this.db.exec('ALTER TABLE meetings ADD COLUMN event_started_at INTEGER')
    if (!meetingCols.includes('transcription_state')) this.db.exec('ALTER TABLE meetings ADD COLUMN transcription_state TEXT')
    if (!meetingCols.includes('transcription_was_pending')) this.db.exec('ALTER TABLE meetings ADD COLUMN transcription_was_pending INTEGER NOT NULL DEFAULT 0')
    if (!meetingCols.includes('transcription_again')) this.db.exec('ALTER TABLE meetings ADD COLUMN transcription_again INTEGER NOT NULL DEFAULT 0')
    this.db.exec('CREATE TABLE IF NOT EXISTS recording_speakers (meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, samples TEXT NOT NULL)')
    this.db.exec('CREATE TABLE IF NOT EXISTS transcription_drafts (meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, payload TEXT NOT NULL)')
    if (!meetingCols.includes('summary_manual')) this.db.exec('ALTER TABLE meetings ADD COLUMN summary_manual INTEGER NOT NULL DEFAULT 0')
    if (!meetingCols.includes('transcription_deferred')) this.db.exec('ALTER TABLE meetings ADD COLUMN transcription_deferred INTEGER NOT NULL DEFAULT 0')
    if (!meetingCols.includes('transcription_pending')) this.db.exec('ALTER TABLE meetings ADD COLUMN transcription_pending INTEGER NOT NULL DEFAULT 0')
    if (!meetingCols.includes('duration_ms')) this.db.exec('ALTER TABLE meetings ADD COLUMN duration_ms INTEGER')
    if (!meetingCols.includes('language')) this.db.exec('ALTER TABLE meetings ADD COLUMN language TEXT')
    if (!meetingCols.includes('trashed_at')) this.db.exec('ALTER TABLE meetings ADD COLUMN trashed_at INTEGER')
    for (const [name, type] of [['event_calendar_id', 'TEXT'], ['updated_at', 'INTEGER'], ['template_id', 'TEXT']]) {
      if (!meetingCols.includes(name)) this.db.exec(`ALTER TABLE meetings ADD COLUMN ${name} ${type}`)
    }
    // Meeting Buddy v2: Smart Workspaces, tasks and timeline from summaries, files attached to a meeting
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_configs (folder_id TEXT PRIMARY KEY REFERENCES folders(id) ON DELETE CASCADE, config TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS meeting_tasks (
        id TEXT PRIMARY KEY, meeting_id TEXT REFERENCES meetings(id) ON DELETE CASCADE, text TEXT NOT NULL, owner TEXT, email TEXT, due_date TEXT,
        kind TEXT NOT NULL DEFAULT 'action', done INTEGER NOT NULL DEFAULT 0, reminder_id TEXT, source TEXT NOT NULL DEFAULT 'summary', position INTEGER NOT NULL DEFAULT 0,
        announced INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS meeting_tasks_meeting ON meeting_tasks(meeting_id, position);
      CREATE TABLE IF NOT EXISTS meeting_timeline (
        id TEXT PRIMARY KEY, meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, label TEXT NOT NULL, detail TEXT, kind TEXT NOT NULL DEFAULT 'event',
        at_text TEXT, position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS meeting_timeline_meeting ON meeting_timeline(meeting_id, position);
      CREATE TABLE IF NOT EXISTS meeting_attachments (
        id TEXT PRIMARY KEY, meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, name TEXT NOT NULL, kind TEXT NOT NULL, path TEXT,
        text_excerpt TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS meeting_attachments_meeting ON meeting_attachments(meeting_id, created_at);`)
    const taskCols = (this.db.prepare('PRAGMA table_info(meeting_tasks)').all() as Row[]).map((r) => String(r.name))
    if (!taskCols.includes('announced')) this.db.exec('ALTER TABLE meeting_tasks ADD COLUMN announced INTEGER NOT NULL DEFAULT 0')
    // deleted: a summary task removed by hand stays as a tombstone so a resync never brings it back. box_done: a "- [ ]" box as last read
    if (!taskCols.includes('deleted')) this.db.exec('ALTER TABLE meeting_tasks ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0')
    if (!taskCols.includes('box_done')) this.db.exec('ALTER TABLE meeting_tasks ADD COLUMN box_done INTEGER')
    // completed_at: when it was ticked, for Today's done count (updated_at moves on every edit). Tasks done before it existed: their last edit
    if (!taskCols.includes('completed_at')) this.db.exec('ALTER TABLE meeting_tasks ADD COLUMN completed_at INTEGER; UPDATE meeting_tasks SET completed_at = updated_at WHERE done = 1')
    // Existing notes and older backups have no attendee edit history, including lists cleared by hand.
    if (!meetingCols.includes('keep_attendees')) this.db.exec('ALTER TABLE meetings ADD COLUMN keep_attendees INTEGER NOT NULL DEFAULT 1')
    if (!meetingCols.includes('title_source')) {
      // meetings from before: worked out from the title and the event, as a new one would be
      this.db.exec("ALTER TABLE meetings ADD COLUMN title_source TEXT NOT NULL DEFAULT 'user'")
      const set = this.db.prepare('UPDATE meetings SET title_source = ? WHERE id = ?')
      for (const r of this.db.prepare('SELECT id, title, event_id FROM meetings').all() as Row[]) set.run(sourceOf(String(r.title), r.event_id == null ? null : String(r.event_id)), String(r.id))
    }
    // who was at the meeting when its notes were written (a "names" column from voice naming is left as it is, unread)
    if (!(this.db.prepare('PRAGMA table_info(notes)').all() as Row[]).some((r) => r.name === 'written_with')) this.db.exec('ALTER TABLE notes ADD COLUMN written_with TEXT')
    const segmentCols = (this.db.prepare('PRAGMA table_info(segments)').all() as Row[]).map((r) => String(r.name))
    if (!segmentCols.includes('hidden')) this.db.exec('ALTER TABLE segments ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0')
    if (!segmentCols.includes('echo_confident')) {
      this.db.exec('BEGIN')
      try {
        this.db.exec('ALTER TABLE segments ADD COLUMN echo_confident INTEGER NOT NULL DEFAULT 0')
        // Old hidden lines lack span audio: only their strong word matches can be upgraded.
        const meetings = this.db.prepare('SELECT DISTINCT meeting_id FROM segments WHERE hidden = 1').all() as Row[]
        const mark = this.db.prepare('UPDATE segments SET echo_confident = 1 WHERE id = ?')
        for (const meeting of meetings) {
          const lines = this.segments(String(meeting.meeting_id), { hidden: true }), them = lines.filter(line => line.track === 'them')
          for (const line of lines) if (line.hidden && line.track === 'me' && echoConfidence(line, them, { echo: true }) === 'high') mark.run(line.id)
        }
        this.db.exec('COMMIT')
      } catch (e) { this.db.exec('ROLLBACK'); throw e }
    }
    // hidden lines are never in the search index, so their deletes and updates must not touch it (an FTS 'delete' of a row
    // that was never indexed corrupts the index). Made fresh on every open: a database from before keeps its old triggers otherwise.
    this.db.exec(`DROP TRIGGER IF EXISTS segments_au; DROP TRIGGER IF EXISTS segments_ad;
      CREATE TRIGGER segments_ad AFTER DELETE ON segments WHEN old.hidden = 0 BEGIN INSERT INTO segments_fts(segments_fts, rowid, text) VALUES ('delete', old.id, old.text); END;
      CREATE TRIGGER segments_au AFTER UPDATE OF text, speaker ON segments WHEN new.hidden = 0 BEGIN INSERT INTO segments_fts(segments_fts, rowid, text) VALUES ('delete', old.id, old.text); INSERT INTO segments_fts(rowid, text) VALUES (new.id, new.text); END;`)
    if (!(this.db.prepare('PRAGMA table_info(chat_turns)').all() as Row[]).some((r) => r.name === 'stopped')) this.db.exec('ALTER TABLE chat_turns ADD COLUMN stopped INTEGER NOT NULL DEFAULT 0')
    const hadPeople = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'people'").get()
    this.db.exec('CREATE TABLE IF NOT EXISTS people (email TEXT PRIMARY KEY, display_name TEXT, seen_names TEXT NOT NULL DEFAULT "[]", first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL)')
    if (!hadPeople) backfillPeople(this.db)
    // chat across meetings: its chunks, vectors and saved conversations (library/store.ts)
    libraryTables(this.db)
    // voices told apart by letter (Speaker A, B) are gone: a database from then loses the letters, so those lines say Them
    if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'speakers'").get()) {
      this.db.exec("UPDATE segments SET speaker = NULL WHERE track = 'them'; DROP TABLE speakers")
    }
    // Meetings recorded before transcripts were tracked (0.3.15) were never marked as waiting: a finished one with not
    // one line is marked once, so a recording made before the speech model was in gets transcribed (#30). Once only: a
    // meeting that really had nothing to transcribe is not tried on every launch. Version 1 (0.3.31) marked stopped
    // meetings only; one whose empty notes were written is done, so version 2 marks those too.
    if (Number((this.db.prepare('PRAGMA user_version').get() as Row).user_version) < 2) {
      this.db.exec(`UPDATE meetings SET transcription_pending = 1 WHERE state IN ('stopped', 'done') AND trashed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM segments s WHERE s.meeting_id = meetings.id)`)
      this.db.exec('PRAGMA user_version = 2')
    }
    // Notes of their own (kind 'note') live in meetings too, so they keep search, folders, Trash, backup and the phone.
    if (!meetingCols.includes('kind')) this.db.exec("ALTER TABLE meetings ADD COLUMN kind TEXT NOT NULL DEFAULT 'meeting'")
    if (!meetingCols.includes('favorited_at')) this.db.exec('ALTER TABLE meetings ADD COLUMN favorited_at INTEGER')
    // voice ideation: what the note is for and which framework writes its summary
    if (!meetingCols.includes('note_kind')) this.db.exec("ALTER TABLE meetings ADD COLUMN note_kind TEXT NOT NULL DEFAULT 'meeting'")
    if (!meetingCols.includes('ideation_framework')) this.db.exec('ALTER TABLE meetings ADD COLUMN ideation_framework TEXT')
    // Once: hand-written notes from before (no event, never recorded) become notes.
    if (Number((this.db.prepare('PRAGMA user_version').get() as Row).user_version) < 3) {
      this.db.exec(`UPDATE meetings SET kind = 'note' WHERE state = 'prepared' AND event_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM segments s WHERE s.meeting_id = meetings.id)`)
      this.db.exec('PRAGMA user_version = 3')
    }
    // A day of its own as a note (kind 'day' with its day_key, one per local day), and tasks that are whole: the anchor of their line, a date, a priority
    if (!meetingCols.includes('day_key')) this.db.exec('ALTER TABLE meetings ADD COLUMN day_key TEXT')
    // one day note per day; the first version of the index held every day_key, so a day note that recorded kept its day
    const dayIndex = this.db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'meetings_day'").get() as Row | undefined
    if (dayIndex && !String(dayIndex.sql).includes("kind = 'day'")) this.db.exec("DROP INDEX meetings_day; UPDATE meetings SET day_key = NULL WHERE kind != 'day'")
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS meetings_day ON meetings(day_key) WHERE kind = 'day'")
    for (const [name, type] of [['anchor', 'TEXT'], ['side', 'TEXT'], ['due_at', 'INTEGER'], ['has_due_time', 'INTEGER NOT NULL DEFAULT 0'], ['priority', 'INTEGER NOT NULL DEFAULT 0'],
      ['body', 'TEXT'], ['waiting_since', 'INTEGER'], ['favorited_at', 'INTEGER'], ['trashed_at', 'INTEGER'], ['binned_at', 'INTEGER'],
      // timeblocking: an estimate, the block it is planned in (UTC ms, its IANA zone) and the Google Calendar event that mirrors it
      ['estimated_minutes', 'INTEGER'], ['scheduled_start', 'INTEGER'], ['scheduled_end', 'INTEGER'], ['scheduled_tz', 'TEXT'], ['google_event_id', 'TEXT'], ['google_calendar_id', 'TEXT'],
      // structured tasks: steps, where in the transcript it was said (verbatim, who, when) and its Eisenhower urgency
      ['subtasks_json', 'TEXT'], ['source_quote', 'TEXT'], ['source_speaker', 'TEXT'], ['source_ts_ms', 'INTEGER'], ['urgency', 'TEXT'], ['urgency_reason', 'TEXT']]) {
      if (!taskCols.includes(name)) this.db.exec(`ALTER TABLE meeting_tasks ADD COLUMN ${name} ${type}`)
    }
    // trashed_at marks a line taken out while typing (hidden, purged on settle); binned_at is the Trash: a tombstone
    // (deleted = 1) with the time it went there, so every build, older ones too, already leaves it out and never purges it
    this.db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS meeting_tasks_anchor ON meeting_tasks(meeting_id, anchor) WHERE anchor IS NOT NULL;
      CREATE INDEX IF NOT EXISTS meeting_tasks_due ON meeting_tasks(due_at) WHERE done = 0`)
    // Apple Reminders sync (reminders/sync.ts): which reminder is which task, and both as last synced. No foreign key and no
    // trigger: a task row deleted for good leaves its row here, so the sync removes its reminder instead of importing it
    this.db.exec(`CREATE TABLE IF NOT EXISTS reminder_links (task_id TEXT PRIMARY KEY, reminder_id TEXT NOT NULL UNIQUE, list TEXT NOT NULL,
      task_state TEXT NOT NULL, reminder_state TEXT NOT NULL, synced_at INTEGER NOT NULL)`)
    // time tracking (timeTracking.ts): append-only entries, at most one running timer, one entry per recorded meeting.
    // No foreign key to meetings: an entry outlives its meeting and is carried by backups on its own (backup.ts)
    this.db.exec(`CREATE TABLE IF NOT EXISTS time_entries (id TEXT PRIMARY KEY, task_id TEXT, meeting_id TEXT, workspace_id TEXT, label TEXT,
        started_at INTEGER NOT NULL, ended_at INTEGER, source TEXT NOT NULL CHECK(source IN ('timer','meeting')), note TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS time_entries_running ON time_entries(source) WHERE source = 'timer' AND ended_at IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS time_entries_meeting ON time_entries(meeting_id) WHERE source = 'meeting';
      CREATE INDEX IF NOT EXISTS time_entries_started ON time_entries(started_at);
      CREATE INDEX IF NOT EXISTS meeting_tasks_scheduled ON meeting_tasks(scheduled_start) WHERE scheduled_start IS NOT NULL;`)
    googleCalendarTables(this.db)
    // team sync (teamSync/schema.ts): its outbox, its state and the sync columns; after the task and folder columns, its triggers name them
    teamSyncTables(this.db)
    // after the task columns: its task triggers name them
    companionTables(this.db)
    // tasks hidden while typing that a quit never purged (a crash)
    this.purgeHiddenNoteTasks()
    // Once: a task's free-text due date ("Friday") read as a date, from when it was said; the text stays for what can't be read
    if (Number((this.db.prepare('PRAGMA user_version').get() as Row).user_version) < 4) {
      this.db.exec('BEGIN')
      try {
        const set = this.db.prepare('UPDATE meeting_tasks SET due_at = ?, has_due_time = ? WHERE id = ?')
        for (const r of this.db.prepare(`SELECT t.id, t.due_date, COALESCE(m.started_at, t.created_at) AS said FROM meeting_tasks t LEFT JOIN meetings m ON m.id = t.meeting_id
          WHERE t.due_date IS NOT NULL AND t.due_at IS NULL`).all() as Row[]) {
          const due = dueAtOf(String(r.due_date), Number(r.said))
          if (due) set.run(due.at, due.hasTime ? 1 : 0, String(r.id))
        }
        this.db.exec('PRAGMA user_version = 4; COMMIT')
      } catch (e) { this.db.exec('ROLLBACK'); throw e }
    }
    // Everything linkable: a person's own fields, and the links a note's mentions make (its backlinks are a lookup by target)
    const peopleCols = (this.db.prepare('PRAGMA table_info(people)').all() as Row[]).map((r) => String(r.name))
    // source, external_id, external_url: a contact synced from the Mac's Contacts or a CRM (contacts/), null for one only met
    for (const [name, type] of [['company', 'TEXT'], ['role', 'TEXT'], ['phone', 'TEXT'], ['notes_md', 'TEXT'], ['favorited_at', 'INTEGER'], ['source', 'TEXT'], ['external_id', 'TEXT'], ['external_url', 'TEXT']]) {
      if (!peopleCols.includes(name)) this.db.exec(`ALTER TABLE people ADD COLUMN ${name} ${type}`)
    }
    this.db.exec(`CREATE TABLE IF NOT EXISTS meeting_links (
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, to_kind TEXT NOT NULL, to_id TEXT NOT NULL,
        origin TEXT NOT NULL DEFAULT 'mention', created_at INTEGER NOT NULL, PRIMARY KEY (meeting_id, to_kind, to_id, origin));
      CREATE INDEX IF NOT EXISTS meeting_links_target ON meeting_links(to_kind, to_id);`)
    // Once: mentions written before the index existed (an import, a phone edit) are indexed
    if (Number((this.db.prepare('PRAGMA user_version').get() as Row).user_version) < 5) {
      this.db.exec('BEGIN')
      try {
        for (const r of this.db.prepare('SELECT meeting_id, mine, enhanced FROM notes').all() as Row[]) this.syncLinks(String(r.meeting_id), String(r.mine ?? ''), r.enhanced == null ? null : String(r.enhanced))
        this.db.exec('PRAGMA user_version = 5; COMMIT')
      } catch (e) { this.db.exec('ROLLBACK'); throw e }
    }
    // Once: notes indexed before by their raw Markdown (a mention's address matched) are indexed again by their words
    if (Number((this.db.prepare('PRAGMA user_version').get() as Row).user_version) < 6) {
      this.db.exec('BEGIN')
      try {
        this.db.exec(`DROP TRIGGER IF EXISTS notes_ai; DROP TRIGGER IF EXISTS notes_ad; DROP TRIGGER IF EXISTS notes_au; DROP TABLE IF EXISTS notes_fts;
          ${NOTES_INDEX}`)
        const add = this.db.prepare('INSERT INTO notes_fts(rowid, mine, enhanced) VALUES (?, ?, ?)')
        for (const r of this.db.prepare('SELECT id, mine, enhanced FROM notes').iterate() as Iterable<Row>) {
          add.run(Number(r.id), r.mine == null ? null : plainMentions(String(r.mine)), r.enhanced == null ? null : plainMentions(String(r.enhanced)))
        }
        this.db.exec('PRAGMA user_version = 6; COMMIT')
      } catch (e) { this.db.exec('ROLLBACK'); throw e }
    }
  }
  private readMeeting(r: Row): Meeting {
    const { ownEmail: savedOwnEmail, ...m } = toMeeting(r)
    const ownEmail = m.eventId ? normalizedEmail(savedOwnEmail) : matchingOwnEmail(m.attendees, this.ownEmails())
    return { ...m, ...(ownEmail ? { ownEmail } : {}), attendees: resolvePeople(this.db, m.attendees) }
  }
  renameAttendee(id: string, index: number, raw: string, address?: string | null): boolean {
    const name = raw.replace(/\s+/g, ' ').trim().slice(0, 200)
    const row = this.db.prepare('SELECT attendees FROM meetings WHERE id = ?').get(id)
    if (!row || !name || !Number.isInteger(index) || index < 0) return false
    const people = JSON.parse(String(row.attendees)) as Person[], person = people[index]
    if (!person) return false
    const previousEmail = person.email ? personEmail(person.email) : null
    const email = address === undefined ? previousEmail : normalizedEmail(address)
    if (address?.trim() && (!email || email.length > 200)) return false
    return this.writeAtomically(() => {
      const changedAddress = email !== previousEmail
      const known = changedAddress && email && this.db.prepare('SELECT 1 FROM people WHERE email = ?').get(email)
      if (email && !known) {
        rememberPeople(this.db, [changedAddress ? { name, email } : person])
        this.db.prepare('UPDATE people SET display_name = ? WHERE email = ?').run(name, email)
      }
      if (!email || changedAddress) {
        const previous = attendeeMembership(people)
        if (email && people.some((p, i) => i !== index && p.email && personEmail(p.email) === email)) people.splice(index, 1)
        else people[index] = known ? resolvePeople(this.db, [{ name: '', email }])[0] : { name, email }
        const renamed = attendeeMembership(people)
        this.db.prepare('UPDATE meetings SET attendees = ?, dismissed_attendees = CASE WHEN dismissed_attendees = ? THEN ? END WHERE id = ?')
          .run(JSON.stringify(people), previous, renamed, id)
        if (sameAttendeeMembership(this.writtenWith(id), previous)) this.setWrittenWith(id, renamed)
      }
      this.db.prepare('UPDATE meetings SET keep_attendees = 1 WHERE id = ?').run(id)
      return true
    })
  }
  hasPersonDisplayName(email: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM people WHERE email = ? AND display_name IS NOT NULL').get(personEmail(email))
  }
  ownEmails(): string[] {
    return this.db.prepare('SELECT email FROM own_emails ORDER BY email').all().map(r => String(r.email))
  }
  rememberOwnEmail(value: string | null | undefined) {
    const email = normalizedEmail(value)
    return !!email && this.db.prepare('INSERT OR IGNORE INTO own_emails (email) VALUES (?)').run(email).changes > 0
  }
  close() { this.db.close() }

  private writeAtomically<T>(write: () => T): T {
    this.db.exec('SAVEPOINT meeting_write')
    try {
      const result = write()
      this.db.exec('RELEASE meeting_write')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK TO meeting_write; RELEASE meeting_write')
      throw error
    }
  }

  createMeeting(m: Omit<Meeting, 'id' | 'language' | 'titleSource'> & { language?: string | null; titleSource?: TitleSource; folderId?: string }, id: string = randomUUID()): Meeting {
    // imports (another app, an uploaded file) can be dated long ago: stamped so since-polling still sees them arrive
    const updatedAt = m.updatedAt ?? (m.source != null ? Date.now() : null)
    return this.writeAtomically(() => {
      const language = m.language ?? null
      const ownEmail = m.eventId ? normalizedEmail(m.ownEmail) : null
      this.rememberOwnEmail(ownEmail)
      const titleSource = m.titleSource ?? sourceOf(m.title, m.eventId)
      this.db.prepare('INSERT INTO meetings (id, title, started_at, ended_at, event_id, app, attendees, state, language, title_source, duration_ms, event_started_at, event_ended_at, event_title, event_calendar_name, event_calendar_source, source, source_id, transcription_pending, transcription_deferred, own_email, keep_attendees, summary_manual, transcription_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, m.title, m.startedAt, m.endedAt, m.eventId, m.app, JSON.stringify(m.attendees), m.state, language, titleSource, m.durationMs ?? null, m.eventStartedAt ?? null, m.eventEndedAt ?? null, m.eventTitle ?? null, m.eventCalendarName ?? null, m.eventCalendarSource ?? null, m.source ?? null, m.sourceId ?? null, Number(!!m.transcriptionPending), Number(!!m.transcriptionDeferred), ownEmail, Number(!!m.keepAttendees), Number(!!m.summaryManual), m.transcriptionState ?? null)
      this.db.prepare('UPDATE meetings SET event_calendar_id = ?, updated_at = ?, template_id = ?, kind = ? WHERE id = ?').run(m.eventId ? m.eventCalendarId ?? null : null, updatedAt, m.templateId ?? null, m.kind ?? 'meeting', id)
      rememberPeople(this.db, m.attendees)
      if (m.trashedAt != null) this.trashMeeting(id, m.trashedAt)
      if (m.folderId !== undefined) this.addToFolder(m.folderId, id)
      // a prepared agenda note stays out of folders until it records: tidyPrepared only removes unused notes that are in none
      if (m.eventId && m.eventCalendarId && m.state !== 'prepared') this.autoAssignWorkspaces(id, m.eventCalendarId)
      return this.meeting(id)!
    })
  }
  updateMeeting(id: string, patch: Partial<Omit<Meeting, 'id'>>) {
    if (patch.ownEmail) this.rememberOwnEmail(patch.ownEmail)
    if (patch.attendees) rememberPeople(this.db, patch.attendees)
    const col: Record<string, string> = { title: 'title', startedAt: 'started_at', endedAt: 'ended_at', eventId: 'event_id', eventStartedAt: 'event_started_at', eventEndedAt: 'event_ended_at', eventTitle: 'event_title', eventCalendarName: 'event_calendar_name', eventCalendarSource: 'event_calendar_source', ownEmail: 'own_email', app: 'app', attendees: 'attendees', keepAttendees: 'keep_attendees', state: 'state', language: 'language', titleSource: 'title_source', durationMs: 'duration_ms', transcriptionPending: 'transcription_pending', transcriptionDeferred: 'transcription_deferred', summaryManual: 'summary_manual', transcriptionState: 'transcription_state', transcriptionAgain: 'transcription_again', sourceId: 'source_id', eventCalendarId: 'event_calendar_id', templateId: 'template_id', updatedAt: 'updated_at', kind: 'kind', noteKind: 'note_kind', ideationFramework: 'ideation_framework' }
    const keys = Object.keys(patch).filter((k) => k in col && (patch as Row)[k] !== undefined)
    if (!keys.length) return
    const vals = keys.map(k => {
      const value = (patch as Row)[k]
      if (k === 'attendees') return JSON.stringify(value)
      return typeof value === 'boolean' ? Number(value) : value as string | number | null
    })
    const assignments = keys.map(k => `${col[k]} = ?`)
    // a note that records, or is given audio to transcribe, is a meeting from then on
    const toMeeting = patch.kind === undefined && (patch.state && patch.state !== 'prepared' || patch.transcriptionPending)
    if (toMeeting) assignments.push("kind = 'meeting'")
    // a day note that becomes anything else leaves its day, so the day gets a note of its own again
    if (toMeeting || patch.kind !== undefined && patch.kind !== 'day') assignments.push('day_key = NULL')
    if (patch.attendees) {
      // Expire the dismissal on the first different set, even if the old set returns later.
      assignments.push('dismissed_attendees = CASE WHEN dismissed_attendees = ? THEN dismissed_attendees END')
      vals.push(attendeeMembership(patch.attendees))
    }
    const claim = patch.eventCalendarId || patch.state === 'recording'
    const before = claim ? this.db.prepare('SELECT state, event_calendar_id FROM meetings WHERE id = ?').get(id) as Row | undefined : undefined
    this.db.prepare(`UPDATE meetings SET ${assignments.join(', ')} WHERE id = ?`).run(...vals, id)
    // linked to another calendar, or a prepared note started recording: a Smart Workspace for that calendar claims it.
    // A resume is neither, so a meeting taken out of a workspace by hand stays out. Read raw: a prepared start must not
    // depend on reading the meeting back (meeting.test)
    if (claim) {
      const r = this.db.prepare('SELECT state, event_calendar_id FROM meetings WHERE id = ?').get(id) as Row | undefined
      const fresh = before?.state === 'prepared' || before?.event_calendar_id !== r?.event_calendar_id
      if (fresh && r?.event_calendar_id != null && r.state !== 'prepared') this.autoAssignWorkspaces(id, String(r.event_calendar_id))
    }
  }
  /** Something about the meeting changed after it was first listed (a summary, an import): since-polling sees it again */
  touchMeeting(id: string, at = Date.now()) { this.db.prepare('UPDATE meetings SET updated_at = ? WHERE id = ?').run(at, id) }
  /** Refresh every note still linked to this occurrence, including alternate calendar IDs. */
  rememberEvent(event: CalEvent): Meeting[] {
    this.rememberOwnEmail(event.ownEmail)
    const ids = eventIds(event)
    const values = [event.start, event.end, event.title, event.calendar?.name ?? null, event.calendar?.source ?? null, normalizedEmail(event.ownEmail), event.calendar?.id ?? null]
    const columns = ['event_started_at', 'event_ended_at', 'event_title', 'event_calendar_name', 'event_calendar_source', 'own_email', 'event_calendar_id']
    const rows = this.db.prepare(`UPDATE meetings SET ${columns.map(c => `${c} = ?`).join(', ')}
      WHERE event_id IN (${ids.map(() => '?').join(', ')}) AND (${columns.map(c => `${c} IS NOT ?`).join(' OR ')}) RETURNING *`)
      .all(...values, ...ids, ...values) as Row[]
    return rows.map(r => this.readMeeting(r))
  }
  /** Gone for good: its lines, notes and chat go with it (ON DELETE CASCADE; the search tables follow by trigger) */
  markPrepared(id: string, end: number) { this.db.prepare('UPDATE meetings SET prepared_event_end = ?, last_opened_at = ? WHERE id = ?').run(end, Date.now(), id) }
  noteOpened(id: string) { this.db.prepare('UPDATE meetings SET last_opened_at = ? WHERE id = ?').run(Date.now(), id) }
  tidyPrepared(now: number, keep: (id: string) => boolean): number {
    const rows = this.db.prepare(`SELECT m.*, n.mine, n.enhanced, n.edited,
      (SELECT count(*) FROM segments s WHERE s.meeting_id = m.id) AS segments,
      (SELECT count(*) FROM chat_turns c WHERE c.meeting_id = m.id) AS chats
      FROM meetings m LEFT JOIN notes n ON n.meeting_id = m.id WHERE m.state = 'prepared' AND m.prepared_event_end IS NOT NULL AND m.trashed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM folder_meetings fm WHERE fm.meeting_id = m.id)`).all() as Row[]
    let removed = 0
    for (const r of rows) {
      if (!unusedPreparedNote({ state: String(r.state), eventEnd: r.prepared_event_end == null ? null : Number(r.prepared_event_end),
        openedAt: r.last_opened_at == null ? null : Number(r.last_opened_at), mine: String(r.mine ?? ''), enhanced: r.enhanced == null ? null : String(r.enhanced),
        segments: Number(r.segments), userEdited: !!r.edited || r.title_source === 'user' || Number(r.chats) > 0 }, now) || keep(String(r.id))) continue
      this.deleteMeeting(String(r.id)); removed++
    }
    return removed
  }
  deleteMeeting(id: string) { this.db.prepare('DELETE FROM meetings WHERE id = ?').run(id) }
  /**
   * Moved to the Trash: everything of it stays (lines, notes, audio, its places in folders) so a restore puts it back
   * as it was, but every list, search and chat leaves it out. Never while it records. false: it wasn't moved.
   */
  trashMeeting(id: string, now = Date.now()): boolean {
    return Number(this.db.prepare("UPDATE meetings SET trashed_at = ? WHERE id = ? AND state != 'recording' AND trashed_at IS NULL").run(now, id).changes) > 0
  }
  restoreMeeting(id: string) { this.db.prepare('UPDATE meetings SET trashed_at = NULL WHERE id = ?').run(id) }
  /** what is in the Trash, the last moved there first */
  trashed(): MeetingCard[] {
    const rows = this.db.prepare(`SELECT m.*, substr(n.mine, 1, 600) AS n_mine, substr(n.enhanced, 1, 600) AS n_enhanced FROM meetings m LEFT JOIN notes n ON n.meeting_id = m.id
      WHERE m.trashed_at IS NOT NULL ORDER BY m.trashed_at DESC, m.id`).all() as Row[]
    return rows.map((r) => ({ ...this.readMeeting(r), preview: previewOf(r.n_enhanced == null ? null : String(r.n_enhanced), r.n_mine == null ? '' : String(r.n_mine)) }))
  }
  /** meetings moved to the Trash before this time (due to be deleted for good) */
  trashedBefore(at: number): string[] {
    return (this.db.prepare('SELECT id FROM meetings WHERE trashed_at IS NOT NULL AND trashed_at < ? ORDER BY trashed_at').all(at) as Row[]).map((r) => String(r.id))
  }
  meeting(id: string): Meeting | undefined {
    const r = this.db.prepare('SELECT * FROM meetings WHERE id = ?').get(id) as Row | undefined
    return r ? this.readMeeting(r) : undefined
  }
  /** a meeting brought in from another app, by that app's own id for it (backups and imports keep it) */
  meetingFromSource(source: string, sourceId: string): Meeting | undefined {
    const r = this.db.prepare('SELECT * FROM meetings WHERE source = ? AND source_id = ? LIMIT 1').get(source, sourceId) as Row | undefined
    return r ? this.readMeeting(r) : undefined
  }
  /** EventKit ids include the occurrence date, so recurring meetings keep separate notes. */
  meetingForEvent(eventId: string): Meeting | undefined {
    const r = this.db.prepare('SELECT * FROM meetings WHERE event_id = ? AND trashed_at IS NULL ORDER BY started_at DESC, rowid DESC LIMIT 1').get(eventId) as Row | undefined
    return r ? this.readMeeting(r) : undefined
  }
  meetings({ before, limit }: { before?: number; limit: number }): Meeting[] {
    const rows = before == null
      ? this.db.prepare("SELECT * FROM meetings WHERE trashed_at IS NULL AND kind = 'meeting' ORDER BY started_at DESC, rowid DESC LIMIT ?").all(limit)
      : this.db.prepare("SELECT * FROM meetings WHERE trashed_at IS NULL AND kind = 'meeting' AND started_at < ? ORDER BY started_at DESC, rowid DESC LIMIT ?").all(before, limit)
    return (rows as Row[]).map(r => this.readMeeting(r))
  }

  /**
   * The local API's polling (api/server.ts): meetings that started or ended at or after `since`, oldest change first so a
   * poller can page forward; optionally only one folder's. Never the Trash.
   */
  meetingsSince({ since, limit, folder }: { since: number; limit: number; folder?: string }): Meeting[] {
    // updated_at: a summary written late or an import dated long ago is a change too (changeOf in api/server.ts orders the same way)
    const rows = this.db.prepare(`SELECT * FROM meetings WHERE trashed_at IS NULL AND kind = 'meeting' AND (started_at >= ? OR ended_at >= ? OR updated_at >= ?)
      AND (? IS NULL OR id IN (SELECT meeting_id FROM folder_meetings WHERE folder_id = ?))
      ORDER BY MAX(started_at, COALESCE(ended_at, started_at), COALESCE(updated_at, 0)) ASC, rowid ASC LIMIT ?`).all(since, since, since, folder ?? null, folder ?? null, limit)
    return (rows as Row[]).map(r => this.readMeeting(r))
  }

  /** Waiting or queued labels on meetings with nothing left to transcribe (recordings, not uploads or replacements): cleared, their ids returned */
  clearFinishedTranscriptionStates(): string[] {
    return (this.db.prepare(`UPDATE meetings SET transcription_state=NULL WHERE transcription_pending=0 AND transcription_again=0 AND COALESCE(source,'')!='audio-file'
      AND transcription_state IN ('queued','transcribing','waiting-model','waiting-recording') RETURNING id`).all() as Array<{ id: string }>).map(r => r.id)
  }
  /** Clear obsolete work on recording start, preserving its manual transcription choice. */
  clearTranscriptionState(id:string) { this.db.prepare("UPDATE meetings SET transcription_state=CASE WHEN transcription_state='manual' THEN 'manual' END,transcription_again=0 WHERE id=?").run(id);this.clearTranscriptionDraft(id) }
  interruptAudioPreparations() {
    this.db.prepare("UPDATE meetings SET transcription_state='error',transcription_pending=0 WHERE source='audio-file' AND transcription_state='preparing'").run()
  }
  beginTranscriptionReplacement(id:string) {
    this.clearTranscriptionDraft(id)
    this.db.prepare('UPDATE meetings SET transcription_was_pending=CASE WHEN transcription_again=1 THEN transcription_was_pending ELSE transcription_pending END, transcription_again=1 WHERE id=?').run(id)
  }
  cancelTranscriptionReplacement(id:string) {
    this.db.exec('BEGIN')
    try {
      this.clearTranscriptionDraft(id)
      this.db.prepare("UPDATE meetings SET transcription_pending=transcription_was_pending,transcription_state=CASE WHEN transcription_was_pending=1 THEN 'stopped' ELSE 'done' END,transcription_again=0,transcription_was_pending=0 WHERE id=?").run(id)
      this.db.exec('COMMIT')
    } catch(error) {this.db.exec('ROLLBACK');throw error}
  }
  saveRecordingSpeakers(id: string, samples: CallSample[]) {
    if (samples.length) this.db.prepare('INSERT INTO recording_speakers (meeting_id,samples) VALUES (?,?)').run(id, JSON.stringify(samples))
  }
  recordingSpeakers(id: string): CallSample[] {
    const names = (value: unknown) => Array.isArray(value) && value.every(name => typeof name === 'string')
    return this.db.prepare('SELECT samples FROM recording_speakers WHERE meeting_id=? ORDER BY rowid').all(id).flatMap(row => {
      // A damaged speaker timeline in a backup must not prevent transcription of its audio.
      try {
        const samples = JSON.parse(String(row.samples))
        return Array.isArray(samples) ? samples.filter(s => s && Number.isFinite(s.ms) && names(s.speaking) && names(s.participants) && (s.me == null || typeof s.me === 'string')) : []
      } catch { return [] }
    })
  }
  clearRecordingSpeakers(id: string) { this.db.prepare('DELETE FROM recording_speakers WHERE meeting_id=?').run(id) }
  transcriptionDraft(id: string): Omit<Segment,'id'>[] {
    return this.db.prepare('SELECT payload FROM transcription_drafts WHERE meeting_id = ? ORDER BY rowid').all(id).flatMap(row => readDraftLines(row.payload))
  }
  addTranscriptionDraft(id: string, segments: Omit<Segment,'id'>[]) {
    this.db.prepare('INSERT INTO transcription_drafts (meeting_id,payload) VALUES (?,?)').run(id,JSON.stringify(segments.map(draftLine)))
  }
  clearTranscriptionDraft(id: string) { this.db.prepare('DELETE FROM transcription_drafts WHERE meeting_id = ?').run(id) }
  commitTranscriptionDraft(id: string) {
    const segments = this.transcriptionDraft(id)
    this.db.exec('BEGIN')
    try {
      this.db.prepare('DELETE FROM segments WHERE meeting_id = ?').run(id)
      const insert = this.db.prepare('INSERT INTO segments (meeting_id,track,start_ms,end_ms,text,speaker,hidden,echo_confident) VALUES (?,?,?,?,?,?,?,?)')
      for (const s of segments) {
        const result=insert.run(id,s.track,s.startMs,s.endMs,s.text,s.speaker,s.hidden?1:0,s.echoConfident?1:0)
        if(s.hidden)this.db.prepare("INSERT INTO segments_fts(segments_fts,rowid,text) VALUES ('delete',?,?)").run(result.lastInsertRowid,s.text)
      }
      this.clearTranscriptionDraft(id)
      // A replacement can keep the same line count, text length and timestamps.
      this.db.prepare("UPDATE library_sources SET signature='' WHERE meeting_id=?").run(id)
      this.updateMeeting(id,{transcriptionAgain:false,transcriptionPending:false,transcriptionDeferred:false,transcriptionState:'done'})
      this.db.exec('COMMIT')
    } catch(error) { this.db.exec('ROLLBACK'); throw error }
  }
  addSegments(segs: Omit<Segment, 'id'>[]) {
    const ins = this.db.prepare('INSERT INTO segments (meeting_id, track, start_ms, end_ms, text, speaker, hidden, echo_confident) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    this.db.exec('BEGIN')
    try {
      for (const s of segs) {
        const r = ins.run(s.meetingId, s.track, s.startMs, s.endMs, s.text, segmentSpeaker(s.speaker), s.hidden ? 1 : 0, s.hidden && s.echoConfident ? 1 : 0)
        // a hidden line is not for search
        if (s.hidden) this.db.prepare("INSERT INTO segments_fts(segments_fts, rowid, text) VALUES ('delete', ?, ?)").run(r.lastInsertRowid, s.text)
      }
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }
  /** the meeting's lines in order; hidden echo lines left out unless asked for */
  /** last: only the latest lines (the recorder's hover reads a recent tail, however long the meeting runs) */
  segments(meetingId: string, o: { hidden?: boolean; last?: number } = {}): Segment[] {
    const where = o.hidden ? 'meeting_id = ?' : 'meeting_id = ? AND hidden = 0'
    if (o.last) return (this.db.prepare(`SELECT * FROM (SELECT * FROM segments WHERE ${where} ORDER BY start_ms DESC, id DESC LIMIT ?) ORDER BY start_ms, id`).all(meetingId, o.last) as Row[]).map(toSegment)
    return (this.db.prepare(`SELECT * FROM segments WHERE ${where} ORDER BY start_ms, id`).all(meetingId) as Row[]).map(toSegment)
  }
  /** Full saved history establishes legacy colours; new names append even after late attribution. */
  speakerOrder(meetingId: string, arriving?: string | null): string[] {
    const row = this.db.prepare('SELECT speaker_order FROM meetings WHERE id = ?').get(meetingId) as Row | undefined
    if (!row) return []
    const previous = JSON.parse(String(row.speaker_order)) as string[]
    const names = arriving && previous.length ? [arriving] : (this.db.prepare(
      "SELECT speaker FROM segments WHERE meeting_id = ? AND track = 'them' AND speaker IS NOT NULL GROUP BY speaker ORDER BY MIN(start_ms), MIN(id)"
    ).all(meetingId) as Row[]).map(r => String(r.speaker))
    const next = speakerOrder(previous, [...names, arriving].map(speakerName))
    if (next.length !== previous.length) {
      try { this.db.prepare('UPDATE meetings SET speaker_order = ? WHERE id = ?').run(JSON.stringify(next), meetingId) }
      catch (e) { console.warn('Could not save speaker colour order', e); return previous }
    }
    return next
  }
  /** Echo lines found after the meeting: hidden (kept in the store, out of the transcript and search), never deleted */
  hideSegments(ids: number[], confident: number[] = []) {
    if (!ids.length) return
    const get = this.db.prepare('SELECT id, text, hidden FROM segments WHERE id = ?'), up = this.db.prepare('UPDATE segments SET hidden = 1, echo_confident = ? WHERE id = ?')
    this.db.exec('BEGIN')
    try {
      for (const id of ids) {
        const r = get.get(id) as Row | undefined
        if (!r || Number(r.hidden) === 1) continue
        up.run(confident.includes(id) ? 1 : 0, id)
        this.db.prepare("INSERT INTO segments_fts(segments_fts, rowid, text) VALUES ('delete', ?, ?)").run(id, String(r.text))
      }
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }
  /** The person wants the hidden lines back: all of a meeting's, or the ones given */
  showSegments(meetingId: string, ids?: number[]) {
    const rows = (this.db.prepare('SELECT id, text FROM segments WHERE meeting_id = ? AND hidden = 1').all(meetingId) as Row[]).filter((r) => !ids || ids.includes(Number(r.id)))
    if (!rows.length) return
    this.db.exec('BEGIN')
    try {
      for (const r of rows) {
        this.db.prepare('UPDATE segments SET hidden = 0, echo_confident = 0 WHERE id = ?').run(Number(r.id))
        this.db.prepare('INSERT INTO segments_fts(rowid, text) VALUES (?, ?)').run(Number(r.id), String(r.text))
      }
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }

  /** The language of the most recent meeting that has one (Apple's speech starts out listening in it) */
  lastLanguage(): string | null {
    const r = this.db.prepare('SELECT language FROM meetings WHERE language IS NOT NULL ORDER BY started_at DESC LIMIT 1').get() as Row | undefined
    return r?.language == null ? null : String(r.language)
  }

  /** Lines found to be echoes once the meeting is over (the mic's copy of the other side): gone, from search too (the fts trigger) */
  deleteSegments(ids: number[]) {
    if (!ids.length) return
    const del = this.db.prepare('DELETE FROM segments WHERE id = ?')
    this.db.exec('BEGIN')
    try {
      for (const id of ids) del.run(id)
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }

  /** Who said each line, for the lines given (names from the call, settled after the meeting). */
  setSegmentSpeakers(list: Array<{ id: number; speaker: string | null }>) {
    const up = this.db.prepare('UPDATE segments SET speaker = ? WHERE id = ?')
    this.db.exec('BEGIN')
    try {
      for (const s of list) up.run(segmentSpeaker(s.speaker), s.id)
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }

  /** edited: the person changed the enhanced notes since they were written */
  notes(meetingId: string): Notes {
    const r = this.db.prepare('SELECT mine, enhanced, edited FROM notes WHERE meeting_id = ?').get(meetingId) as Row | undefined
    return r ? { mine: String(r.mine), enhanced: r.enhanced == null ? null : String(r.enhanced), edited: Number(r.edited) === 1 } : { mine: '', enhanced: null, edited: false }
  }
  /** a note (not in the Trash) with this title and these notes, anchors aside: a file imported before */
  hasNote(title: string, mine: string): boolean {
    const want = stripAnchors(mine.replace(/\r\n?/g, '\n')).trim()
    return (this.db.prepare("SELECT n.mine FROM meetings m JOIN notes n ON n.meeting_id = m.id WHERE m.kind = 'note' AND m.trashed_at IS NULL AND m.title = ?").all(title) as Row[])
      .some((r) => stripAnchors(String(r.mine)).trim() === want)
  }
  /** typing: a save from the editor as someone types, so a "- [ ]" line becomes a task only once it holds still (syncNoteItems) */
  /** The notes as they leave the app (exports, share, prompts, AI apps, the API, the phone): without task anchors; mentions as words unless links (the phone) */
  notesOut(meetingId: string, o: { links?: boolean } = {}): Notes {
    return notesWithoutAnchors(this.notes(meetingId), o)
  }
  setNotes(meetingId: string, patch: Partial<Notes>, o: { typing?: boolean } = {}) {
    const cur = this.notes(meetingId)
    const mine = patch.mine ?? cur.mine
    const written = patch.enhanced === undefined ? cur.enhanced : patch.enhanced
    // a structured task's tags are read into it, then left out of the summary as saved and shown
    const enhanced = written == null ? written : withoutTaskTags(written)
    const edited = patch.edited ?? cur.edited
    this.db.prepare('INSERT INTO notes (meeting_id, mine, enhanced, edited) VALUES (?, ?, ?, ?) ON CONFLICT(meeting_id) DO UPDATE SET mine = excluded.mine, enhanced = excluded.enhanced, edited = excluded.edited')
      .run(meetingId, mine, enhanced, edited ? 1 : 0)
    indexNoteWords(this.db, meetingId)
    // every way a summary is saved (written, edited, an API or MCP write, an import) keeps its tasks and timeline in step
    if (written !== cur.enhanced) {
      try { this.syncSummaryItems(meetingId, written ?? '') } catch (e) { console.error('could not read tasks from the summary', meetingId, e) }
    }
    if (mine !== cur.mine) {
      try { this.syncNoteItems(meetingId, mine, { stable: !o.typing, rewrite: !o.typing }) } catch (e) { console.error('could not read tasks from the notes', meetingId, e) }
    }
    if (mine !== cur.mine || enhanced !== cur.enhanced) this.syncLinks(meetingId, mine, enhanced)
  }

  // ---------- links ----------
  /** The mentions in a note's two sides, as its link rows (a link to itself is no link) */
  syncLinks(meetingId: string, mine: string, enhanced: string | null) {
    const now = Date.now()
    this.db.prepare("DELETE FROM meeting_links WHERE meeting_id = ? AND origin = 'mention'").run(meetingId)
    const put = this.db.prepare("INSERT OR IGNORE INTO meeting_links (meeting_id, to_kind, to_id, origin, created_at) VALUES (?, ?, ?, 'mention', ?)")
    for (const l of linksIn(`${mine}\n${enhanced ?? ''}`)) if (!(l.toKind === 'meeting' && l.toId === meetingId)) put.run(meetingId, l.toKind, l.toId, now)
  }
  /** What links here: meetings, notes and days out of the Trash, newest first */
  backlinks(toKind: 'meeting' | 'person', toId: string): Backlink[] {
    const id = toKind === 'person' ? personEmail(toId) : toId
    return (this.db.prepare(`SELECT DISTINCT m.id, m.title, m.title_source, m.kind, m.started_at, m.day_key FROM meeting_links l JOIN meetings m ON m.id = l.meeting_id
      WHERE l.to_kind = ? AND l.to_id = ? AND m.trashed_at IS NULL ORDER BY m.started_at DESC LIMIT 200`).all(toKind, id) as Row[])
      .map((r) => ({ id: String(r.id), title: String(r.title), ...this.untitled(r), kind: String(r.kind) as Backlink['kind'], startedAt: Number(r.started_at), ...(r.day_key == null ? {} : { dayKey: String(r.day_key) }) }))
  }
  /** a title nobody gave: the first words stand in for it (Notes' cardTitle) */
  private untitled(r: Row): { titleSource?: 'generic'; preview?: string } {
    return r.title_source === 'generic' ? { titleSource: 'generic', preview: this.preview(String(r.id)) } : {}
  }
  /** What @ offers for the words typed after it: people with an address, meetings and notes by title */
  linkSuggestions(q: string, limit = 8): LinkSuggestion[] {
    const like = `%${q.trim().replace(/[\\%_]/g, (c) => '\\' + c)}%`
    const people: LinkSuggestion[] = this.peopleList().filter((p): p is PersonCard & { email: string } => !!p.email && (!q.trim() || `${p.name} ${p.email}`.toLowerCase().includes(q.trim().toLowerCase())))
      .slice(0, 4).map((p) => ({ kind: 'person', id: p.email, title: p.name || p.email, detail: p.email }))
    const docs: LinkSuggestion[] = (this.db.prepare(`SELECT id, title, title_source, kind, started_at FROM meetings WHERE trashed_at IS NULL AND kind IN ('meeting', 'note')
      AND title LIKE ? ESCAPE '\\' ORDER BY started_at DESC LIMIT ?`).all(like, limit) as Row[])
      .map((r) => ({ kind: String(r.kind) === 'note' ? 'note' : 'meeting', id: String(r.id), title: String(r.title), ...this.untitled(r), at: Number(r.started_at) }))
    return [...people, ...docs].slice(0, limit)
  }

  // ---------- people ----------
  /** Everyone met (attendees, by the search's identity) and every task owner with an address, most meetings first */
  peopleList(): PersonCard[] {
    const fields = new Map((this.db.prepare('SELECT email, company, role, source, external_url FROM people').all() as Row[]).map((r) => [String(r.email), r]))
    // open tasks with someone, as their page counts them: theirs by address, and those of the meetings they were at
    const open = this.tasks({ done: false }), together = new Map<string, Set<string>>()
    const add = (email: string, id: string) => { if (!together.has(email)) together.set(email, new Set()); together.get(email)!.add(id) }
    for (const t of open) if (t.email) add(personEmail(t.email), t.id)
    const byMeeting = new Map<string, MeetingTask[]>()
    for (const t of open) if (t.meetingId) byMeeting.set(t.meetingId, [...byMeeting.get(t.meetingId) ?? [], t])
    for (const r of this.db.prepare("SELECT id, attendees FROM meetings WHERE trashed_at IS NULL AND state != 'prepared'").all() as Row[]) {
      const tasks = byMeeting.get(String(r.id))
      if (tasks) for (const a of JSON.parse(String(r.attendees)) as Person[]) if (a.email?.trim()) for (const t of tasks) add(personEmail(a.email), t.id)
    }
    const card = (p: Person, meetings: number): PersonCard => {
      const email = p.email?.trim() ? personEmail(p.email) : null, f = email ? fields.get(email) : undefined
      return { email, name: p.name.trim() || email || '', company: f?.company == null ? null : String(f.company), role: f?.role == null ? null : String(f.role), domain: companyDomain(p) || null, meetings, openTasks: email ? together.get(email)?.size ?? 0 : 0,
        source: contactSource(f?.source), externalUrl: f?.external_url == null ? null : String(f.external_url) }
    }
    const out = Array.from(searchPeopleIndex(this.db).meetingCounts, ([p, n]) => card(p, n))
    const listed = new Set(out.map((p) => p.email).filter(Boolean))
    const owners = (this.db.prepare('SELECT DISTINCT lower(email) AS email, owner FROM meeting_tasks WHERE email IS NOT NULL AND deleted = 0 AND trashed_at IS NULL').all() as Row[])
    for (const r of owners) if (!listed.has(String(r.email))) { listed.add(String(r.email)); out.push(card(resolvePeople(this.db, [{ name: r.owner == null ? '' : String(r.owner), email: String(r.email) }])[0], 0)) }
    // contacts from the Mac or a CRM not met yet, by name (only synced ones: an attendee of a trashed meeting stays out)
    const contacts = (this.db.prepare('SELECT email FROM people WHERE source IS NOT NULL').all() as Row[]).filter((r) => !listed.has(String(r.email)))
      .map((r) => card(resolvePeople(this.db, [{ name: '', email: String(r.email) }])[0], 0)).sort((a, b) => a.name.localeCompare(b.name))
    out.push(...contacts)
    return out.filter((p) => !isRoom(p))
  }
  /** One person by address: their fields, their meetings and notes together, and the open tasks they own or that came from those meetings */
  person(email: string): PersonView | undefined {
    const key = personEmail(email)
    const row = this.db.prepare('SELECT * FROM people WHERE email = ?').get(key) as Row | undefined
    const met = this.meetingsWithPeople([{ name: '', email: key }], Number.MAX_SAFE_INTEGER, 200).map((x) => x.meeting)
    const owned = this.db.prepare('SELECT owner FROM meeting_tasks WHERE lower(email) = ? AND deleted = 0 ORDER BY owner IS NULL LIMIT 1').get(key) as Row | undefined
    if (!row && !met.length && !owned) return undefined
    const name = resolvePeople(this.db, [{ name: owned?.owner == null ? '' : String(owned.owner), email: key }])[0].name
    const together = new Set(met.map((m) => m.id))
    const tasks = this.tasks({ done: false }).filter((t) => (t.email && personEmail(t.email) === key) || (t.meetingId && together.has(t.meetingId)))
    const text = (v: unknown) => v == null ? null : String(v)
    return { email: key, name, company: text(row?.company), role: text(row?.role), phone: text(row?.phone), notes: text(row?.notes_md) ?? '', domain: companyDomain({ name, email: key }) || null,
      source: contactSource(row?.source), externalUrl: text(row?.external_url),
      ...(row?.favorited_at == null ? {} : { favoritedAt: Number(row.favorited_at) }),
      meetings: met.map((m) => ({ id: m.id, title: m.title, startedAt: m.startedAt, kind: m.kind ?? 'meeting' })), tasks }
  }
  /** A person's own fields; a person known only from a task gets their row */
  updatePerson(email: string, patch: PersonPatch): boolean {
    const key = personEmail(email)
    if (!this.person(key)) return false
    const now = Date.now()
    this.db.prepare("INSERT OR IGNORE INTO people (email, display_name, seen_names, first_seen, last_seen) VALUES (?, NULL, '[]', ?, ?)").run(key, now, now)
    for (const [field, col] of [['company', 'company'], ['role', 'role'], ['phone', 'phone'], ['notes', 'notes_md']] as const) {
      if (patch[field] === undefined) continue
      const v = patch[field]?.trim()
      this.db.prepare(`UPDATE people SET ${col} = ? WHERE email = ?`).run(v ? v : null, key)
    }
    return true
  }
  /** People from the Mac's Contacts or a CRM: new ones added, known ones filled in where empty (contacts/) */
  upsertContacts(records: ContactRecord[], source: SyncedSource) { return upsertContacts(this.db, records, source) }
  /** Told when typed task lines made, changed or removed tasks (index.ts tells the window) */
  onTasksChanged: () => void = () => {}

  /** Who was at the meeting when the enhanced notes were last written (null: not recorded) */
  writtenWith(meetingId: string): string | null {
    const r = this.db.prepare('SELECT written_with FROM notes WHERE meeting_id = ?').get(meetingId) as Row | undefined
    return r?.written_with == null ? null : String(r.written_with)
  }
  setWrittenWith(meetingId: string, people: string) {
    this.db.prepare('UPDATE notes SET written_with = ? WHERE meeting_id = ?').run(people, meetingId)
  }
  attendeeNoticeDismissed(meetingId: string, people: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM meetings WHERE id = ? AND dismissed_attendees = ?').get(meetingId, people)
  }
  setDismissedAttendees(meetingId: string, people: string) {
    this.db.prepare('UPDATE meetings SET dismissed_attendees = ? WHERE id = ?').run(people, meetingId)
  }

  /** Resume managed jobs; legacy partial recordings wait for an explicit Continue. */
  untranscribedMeetings(): Meeting[] {
    return (this.db.prepare(`SELECT * FROM meetings m WHERE state IN ('stopped', 'done') AND trashed_at IS NULL AND transcription_pending = 1
      AND (transcription_state IS NULL OR transcription_state NOT IN ('manual','stopped','error','preparing')) AND (transcription_state IS NOT NULL OR transcription_deferred=1 OR source='audio-file' OR NOT EXISTS (SELECT 1 FROM segments s WHERE s.meeting_id=m.id)) ORDER BY started_at`).all() as Row[]).map(r => this.readMeeting(r))
  }

  /** Stopped meetings with no enhanced notes: a quit or crash came before they were written */
  unenhancedMeetings(): Meeting[] {
    return (this.db.prepare(`SELECT * FROM meetings m WHERE state = 'stopped' AND trashed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.meeting_id = m.id AND n.enhanced IS NOT NULL) ORDER BY started_at`).all() as Row[]).map(r => this.readMeeting(r))
  }

  /** Past meetings for the home screen, newest first, a page at a time: before is the last card of the page before */
  meetingCards({ before, limit, folder, ids, kind }: { ids?: string[]; before?: { at: number; id: string }; limit: number; /** only the meetings in this folder */ folder?: string
    /** meetings unless asked; a folder's page and cards for search hits hold notes too */
    kind?: MeetingKind | 'all' }): MeetingCard[] {
    const only = kind ?? (folder != null || ids ? 'all' : 'meeting')
    const cols = `m.*, substr(n.mine, 1, 600) AS n_mine, substr(n.enhanced, 1, 600) AS n_enhanced,
      (SELECT json_group_array(json_object('id', id, 'name', name, 'icon', icon, 'color', color)) FROM
        (SELECT f.id, f.name, f.icon, f.color FROM folders f JOIN folder_meetings fm ON fm.folder_id = f.id
          WHERE fm.meeting_id = m.id ORDER BY f.name COLLATE NOCASE, f.created_at)) AS card_folders`
    const from = `FROM meetings m LEFT JOIN notes n ON n.meeting_id = m.id${folder == null ? '' : ' JOIN folder_meetings sm ON sm.meeting_id = m.id AND sm.folder_id = ?'} WHERE m.trashed_at IS NULL
      ${ids ? 'AND m.id IN (SELECT value FROM json_each(?))' : ''}${only === 'all' ? '' : ' AND m.kind = ?'}`
    const sp = [...(folder == null ? [] : [folder]), ...(ids ? [JSON.stringify(ids)] : []), ...(only === 'all' ? [] : [only])]
    const rows = before == null
      ? this.db.prepare(`SELECT ${cols} ${from} ORDER BY m.started_at DESC, m.id DESC LIMIT ?`).all(...sp, limit)
      : this.db.prepare(`SELECT ${cols} ${from} AND (m.started_at < ? OR (m.started_at = ? AND m.id < ?)) ORDER BY m.started_at DESC, m.id DESC LIMIT ?`)
        .all(...sp, before.at, before.at, before.id, limit)
    return (rows as Row[]).map((r) => ({
      ...this.readMeeting(r),
      folders: (JSON.parse(String(r.card_folders)) as Row[]).map(f => ({ id: String(f.id), name: String(f.name), ...folderAppearance(f.icon, f.color) })),
      preview: previewOf(r.n_enhanced == null ? null : String(r.n_enhanced), r.n_mine == null ? '' : String(r.n_mine)),
    }))
  }
  /** The first words of a meeting's notes as plain text (enhanced when written, else the person's own) */
  preview(meetingId: string): string {
    const n = this.notes(meetingId)
    return previewOf(n.enhanced, n.mine)
  }

  searchPeople(): Person[] {
    const rows = this.db.prepare('SELECT attendees FROM meetings WHERE trashed_at IS NULL ORDER BY started_at DESC, id DESC').all()
    const attendees = uniqueSearchPeople(rows.flatMap(r => JSON.parse(String(r.attendees)) as Person[]))
    return resolvePeople(this.db, attendees)
      .filter(p => p.name.trim() || p.email?.trim())
  }

  /** Each word can match a different field; dates and folder scope always filter the meeting itself. */
  search(q: string, limit: number, folder?: string, options: SearchOptions = {}): SearchHit[] {
    return this.searchPage(q, limit, folder, options).hits
  }

  searchPage(q: string, limit: number, folder?: string, options: SearchOptions & Omit<MeetingSearch, 'text'> = {}, browse = false) {
    const folders = options.folders?.length ? options.folders : folder ? [folder] : []
    if (browse && !q.trim() && !options.people?.length && !options.companies?.length) {
      const where = "FROM meetings WHERE trashed_at IS NULL AND kind != 'day'"
        + (folders.length ? ' AND id IN (SELECT meeting_id FROM folder_meetings WHERE folder_id IN (SELECT value FROM json_each(?)))' : '')
        + (options.date ? ' AND started_at >= ? AND started_at < ?' : '')
      const args = [...(folders.length ? [JSON.stringify(folders)] : []), ...(options.date ? [options.date.start, options.date.end] : [])]
      const total = Number(this.db.prepare('SELECT count(*) AS n ' + where).get(...args)!.n)
      const rows = this.db.prepare('SELECT id ' + where + ' ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?')
        .all(...args, limit, options.offset ?? 0)
      return { hits: rows.map(r => hitOf(String(r.id), [])), total }
    }
    const { meetingCounts, resolve } = searchPeopleIndex(this.db)
    const parsedPeople = options.field ? { text: q, matches: [] } : matchSearchPeople(q, [...meetingCounts.keys()], options.people, options)
    const people = [...(options.people ?? []), ...parsedPeople.matches.map(m => m.person)].map(resolve)
    const parsed = options.field ? { words: searchWords(q), date: undefined } : parseSearchQuery(parsedPeople.text, options)
    const { words } = parsed
    const date = options.date && parsed.date
      ? { start: Math.max(options.date.start, parsed.date.start), end: Math.min(options.date.end, parsed.date.end) }
      : options.date ?? parsed.date
    if (!words.length && !date && !people.length && !options.companies?.length) return { hits: [], total: 0 }
    const inScope = (col: string) => notTrashed(col)
      + (!folders.length ? '' : ` AND ${col} IN (SELECT meeting_id FROM folder_meetings WHERE folder_id IN (SELECT value FROM json_each(?)))`)
      + (date ? ` AND ${col} IN (SELECT id FROM meetings WHERE started_at >= ? AND started_at < ?)` : '')
    const args = [...(folders.length ? [JSON.stringify(folders)] : []), ...(date ? [date.start, date.end] : [])]
    const rows = this.db.prepare(`SELECT id, title, attendees,
      (SELECT group_concat(f.name, char(10)) FROM folders f JOIN folder_meetings fm ON fm.folder_id = f.id WHERE fm.meeting_id = meetings.id) AS folders
      FROM meetings WHERE 1${inScope('id')} ORDER BY started_at DESC, id DESC`).all(...args) as Row[]
    const tokens = (text: string) => text.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    const score = (tokens: string[], word: string, prefix: boolean, value: number, fuzzy = true) => {
      if (tokens.some(w => CJK.test(word) ? w.includes(word) : w === word || (prefix && w.startsWith(word)))) return value
      return fuzzy && tokens.some(w => oneEdit(word, w)) ? value - 1 : 0
    }
    const content = [
      { field: 'mine', table: 'notes', column: 'mine', index: 0 },
      { field: 'summary', table: 'notes', column: 'enhanced', index: 1 },
      { field: 'transcript', table: 'segments', column: 'text', index: 0 },
    ] as const
    type Source = typeof content[number]
    type Passage = { source: Source; term: string; pairs?: string[] }
    const found = new Map<string, { scores: number[]; tier: number; passage?: Passage }>()
    for (const row of rows) {
      const guests = (JSON.parse(String(row.attendees)) as Person[]).filter(p => !isRoom(p)).map(resolve)
      const withPeople = people.every(p => guests.includes(p))
      if (!withPeople || options.companies?.length && !guests.some(p => options.companies!.includes(companyDomain(p)))) continue
      const title = tokens(String(row.title))
      const attendees = tokens(guests.map(p => `${p.name} ${p.email ?? ''}`).join(' '))
      const folders = tokens(String(row.folders ?? ''))
      const scores = words.map((w, i) => {
        const prefix = i === words.length - 1
        const titleScore = score(title, w, prefix, 40)
        if (options.field) return options.field === 'title' ? titleScore : 0
        return Math.max(titleScore, score(attendees, w, prefix, 30), score(folders, w, prefix, 30, false))
      })
      const allIn = (field: string[]) => words.length && words.every((w, i) => score(field, w, i === words.length - 1, 1, false))
      const tier = !options.field || options.field === 'title' ? allIn(title) ? 0 : allIn(attendees) ? 1 : 2 : 2
      found.set(String(row.id), { scores, tier })
    }
    // Collect matching IDs first. Only the requested page needs snippet text or hydrated meeting cards.
    const sourceSql = (source: Source, pairs?: string[]) => {
      const { table, column } = source
      const fts = table + '_fts'
      const visible = table === 'segments' ? ' AND r.hidden = 0' : ''
      return pairs ? `FROM ${table} r WHERE ${pairs.map(() => `instr(r.${column}, ?) > 0`).join(' AND ')}${visible}`
        : `FROM ${fts} JOIN ${table} r ON r.id = ${fts}.rowid WHERE ${fts} MATCH ?${visible}`
    }
    words.forEach((word, i) => {
      for (const source of content) {
        if (options.field && options.field !== source.field) continue
        const term = `${source.column}: "${word}"${i === words.length - 1 ? '*' : ''}`
        const collect = (pairs?: string[]) => {
          // a word like "te" can match an anchor's letters ("^tea3k2m1q"): notes matched only there are no hit
          const check = !pairs && source.table === 'notes' && /^t[0-9a-z]{0,8}$/i.test(word)
          const ids = this.db.prepare(`SELECT ${check ? `r.meeting_id, highlight(notes_fts, ${source.index}, '${OPEN}', '${CLOSE}') AS h` : 'DISTINCT r.meeting_id'} ${sourceSql(source, pairs)}${inScope('r.meeting_id')}`)
          for (const r of ids.iterate(...(pairs ?? [term]), ...args)) {
            const hit = found.get(String(r.meeting_id))
            if (!hit || check && !unmarkAnchors(String(r.h)).includes(OPEN)) continue
            const value = source.field === 'transcript' ? 10 : 20
            hit.scores[i] = Math.max(hit.scores[i], value)
            if (!hit.passage || hit.passage.source.field === 'transcript' && value > 10) hit.passage = { source, term, pairs }
          }
        }
        collect()
        if (CJK.test(word)) collect(pairsOf([word]))
      }
    })
    const matches = [...found].filter(([, hit]) => hit.scores.every(s => s > 0))
    // The metadata scan supplies newest first (then ID) within each stable tier.
    if (!options.newest) matches.sort((a, b) => a[1].tier - b[1].tier)
    const start = options.offset ?? 0
    const hits = matches.slice(start, start + limit).map(([id, { scores, passage }]) => {
      let parts: SnippetPart[] = []
      if (passage) {
        const { source, term, pairs } = passage
        const snippet = pairs ? `r.${source.column}` : `highlight(${source.table}_fts, ${source.index}, '${OPEN}', '${CLOSE}')`
        const order = pairs ? 'r.id' : `${source.table}_fts.rank, r.id`
        const row = this.db.prepare(`SELECT ${snippet} AS snippet ${sourceSql(source, pairs)} AND r.meeting_id = ? ORDER BY ${order} LIMIT 1`)
          .get(...(pairs ?? [term]), id)
        if (row) parts = pairs ? around(String(row.snippet), pairs) : partsOf(String(row.snippet))
      }
      return { ...hitOf(id, parts), confident: scores.every(s => s >= 29), snippetField: passage?.source.field }
    })
    return { hits, total: matches.length }
  }

  /**
   * The meeting's lines with any of the question's words, best match first (chat: the turns that matter when the
   * whole transcript doesn't fit). Any word, not all: a question says much more than the line it is about.
   * Chinese and Japanese have NOFOLDERS_P, so the search can't see their words: lines sharing pairs of their
   * characters come after, most pairs first.
   */
  segmentHits(meetingId: string, question: string, limit = 200, speakers: string[] = []): number[] {
    const words = [...new Set(question.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 || CJK.test(w)))]
    const bySpeaker = speakers.length ? ` AND s.speaker IN (${speakers.map(() => '?').join(',')})` : ''
    if (!words.length) return speakers.length ? (this.db.prepare(`SELECT s.id FROM segments s WHERE s.meeting_id = ? AND s.hidden = 0${bySpeaker} ORDER BY s.start_ms, s.id LIMIT ?`).all(meetingId, ...speakers, limit) as Row[]).map(r => Number(r.id)) : []
    const found = (this.db.prepare(`SELECT s.id AS id FROM segments_fts JOIN segments s ON s.id = segments_fts.rowid
      WHERE segments_fts MATCH ? AND s.meeting_id = ? AND s.hidden = 0${bySpeaker} ORDER BY segments_fts.rank LIMIT ?`).all(words.map((w) => `"${w}"`).join(' OR '), meetingId, ...speakers, limit) as Row[])
      .map((r) => Number(r.id))
    const runs = question.match(CJK_RUNS) ?? []
    if (!runs.length) return found
    const pairs = pairsOf(runs)
    const seen = new Set(found)
    const scored = (this.db.prepare(`SELECT s.id, s.text FROM segments s WHERE s.meeting_id = ? AND s.hidden = 0${bySpeaker}`).all(meetingId, ...speakers) as Row[])
      .map((r) => ({ id: Number(r.id), n: pairs.filter((p) => String(r.text).includes(p)).length }))
      .filter((x) => x.n && !seen.has(x.id)).sort((a, b) => b.n - a.n)
    return [...found, ...scored.map((x) => x.id)].slice(0, limit)
  }

  /** A meeting's chat: each question and its answer, oldest first; stopped: the person stopped it partway */
  chatTurns(meetingId: string): Array<{ id: number; question: string; answer: string; stopped: boolean }> {
    return (this.db.prepare('SELECT id, question, answer, stopped FROM chat_turns WHERE meeting_id = ? ORDER BY id').all(meetingId) as Row[])
      .map((r) => ({ id: Number(r.id), question: String(r.question), answer: String(r.answer), stopped: Number(r.stopped) === 1 }))
  }
  addChatTurn(meetingId: string, question: string): number {
    return Number(this.db.prepare('INSERT INTO chat_turns (meeting_id, question) VALUES (?, ?)').run(meetingId, question).lastInsertRowid)
  }
  setChatAnswer(id: number, answer: string, stopped = false) { this.db.prepare('UPDATE chat_turns SET answer = ?, stopped = ? WHERE id = ?').run(answer, stopped ? 1 : 0, id) }
  deleteChatTurn(id: number) { this.db.prepare('DELETE FROM chat_turns WHERE id = ?').run(id) }
  clearChat(meetingId: string) { this.db.prepare('DELETE FROM chat_turns WHERE meeting_id = ?').run(meetingId) }

  /** The chosen order, or alphabetical until the first reorder. */
  folders(): Folder[] {
    return (this.db.prepare(`SELECT ${FOLDER_COLS} FROM folders sp ORDER BY sp.position IS NULL, sp.position, sp.name COLLATE NOCASE, sp.created_at`).all() as Row[]).map(toFolder)
  }
  reorderFolders(ids: string[]): boolean {
    const current = this.folders().map(f => f.id)
    const chosen = new Set(ids)
    if (ids.length !== current.length || chosen.size !== ids.length || current.some(id => !chosen.has(id))) return false
    const set = this.db.prepare('UPDATE folders SET position = ? WHERE id = ?')
    this.db.exec('BEGIN')
    try {
      ids.forEach((id, position) => set.run(position, id))
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
    return true
  }
  folder(id: string): Folder | undefined {
    const r = this.db.prepare(`SELECT ${FOLDER_COLS} FROM folders sp WHERE sp.id = ?`).get(id) as Row | undefined
    return r ? toFolder(r) : undefined
  }
  createFolder(name: string, appearance: FolderAppearance = DEFAULT_FOLDER_APPEARANCE): Folder {
    const s = { id: randomUUID(), name: folderName(name), createdAt: Date.now(), count: 0, icon: appearance.icon, color: appearance.color }
    this.db.prepare('INSERT INTO folders (id, name, created_at, icon, color, position) VALUES (?, ?, ?, ?, ?, (SELECT MAX(position) + 1 FROM folders))').run(s.id, s.name, s.createdAt, s.icon, s.color)
    return s
  }
  setFolderAppearance(id: string, appearance: FolderAppearance) {
    this.db.prepare('UPDATE folders SET icon = ?, color = ? WHERE id = ?').run(appearance.icon, appearance.color, id)
  }
  /** a blank name keeps the one it had */
  renameFolder(id: string, name: string) {
    const n = folderName(name)
    if (n) this.db.prepare('UPDATE folders SET name = ? WHERE id = ?').run(n, id)
  }
  /** The folder goes; its meetings stay where they are (only the links go, by ON DELETE CASCADE) */
  deleteFolder(id: string) { this.db.prepare('DELETE FROM folders WHERE id = ?').run(id) }
  folderMeetingChoices(folderId: string) {
    const rows = this.db.prepare(`SELECT m.id, m.title, m.started_at, fm.folder_id FROM meetings m
      LEFT JOIN folder_meetings fm ON fm.meeting_id = m.id AND fm.folder_id = ?
      WHERE m.trashed_at IS NULL ORDER BY m.started_at DESC, m.id DESC`).all(folderId)
    return rows.map(row => ({ id: String(row.id), title: String(row.title), startedAt: Number(row.started_at), inFolder: row.folder_id != null }))
  }
  addMeetingsToFolder(folderId: string, ids: string[]): boolean {
    return this.writeAtomically(() => {
      const available = this.db.prepare('SELECT 1 FROM meetings WHERE id = ? AND trashed_at IS NULL')
      const selected = [...new Set(ids)]
      if (!selected.length || selected.some(id => !available.get(id))) return false
      for (const id of selected) this.addToFolder(folderId, id)
      return true
    })
  }
  /** in a folder already: nothing changes */
  addToFolder(folderId: string, meetingId: string) {
    this.writeAtomically(() => {
      this.db.prepare('INSERT OR IGNORE INTO folder_meetings (folder_id, meeting_id, added_at) VALUES (?, ?, ?)').run(folderId, meetingId, Date.now())
      this.db.prepare("UPDATE meetings SET suggestion_state = CASE WHEN suggested_folder_id = ? THEN 'accepted' ELSE 'dismissed' END WHERE id = ? AND (suggestion_state IS NULL OR suggestion_state = 'pending')").run(folderId, meetingId)
    })
  }
  folderSuggestion(id: string): FolderSuggestionRecord {
    const r = this.db.prepare('SELECT suggested_folder_id, suggestion_state, suggestion_confidence, suggestion_attempt FROM meetings WHERE id = ?').get(id) as Row | undefined
    return { folderId: r?.suggested_folder_id == null ? null : String(r.suggested_folder_id), state: (r?.suggestion_state ?? null) as FolderSuggestionRecord['state'], confidence: r?.suggestion_confidence == null ? null : Number(r.suggestion_confidence), attempted: r?.suggestion_attempt == null ? null : String(r.suggestion_attempt) }
  }
  saveFolderSuggestion(id: string, result: { folderId: string | null; confidence: number | null }, attempt: string) {
    this.db.prepare('UPDATE meetings SET suggested_folder_id = ?, suggestion_state = ?, suggestion_confidence = ?, suggestion_attempt = ? WHERE id = ? AND suggestion_state IS NULL')
      .run(result.folderId, result.folderId ? 'pending' : null, result.confidence, attempt, id)
  }
  dismissFolderSuggestion(id: string) {
    this.db.prepare("UPDATE meetings SET suggestion_state = 'dismissed' WHERE id = ? AND (suggestion_state IS NULL OR suggestion_state = 'pending')").run(id)
  }
  removeFromFolder(folderId: string, meetingId: string) { this.db.prepare('DELETE FROM folder_meetings WHERE folder_id = ? AND meeting_id = ?').run(folderId, meetingId) }
  /** the folders a meeting is in, by name */
  foldersOf(meetingId: string): Folder[] {
    return (this.db.prepare(`SELECT ${FOLDER_COLS} FROM folders sp JOIN folder_meetings l ON l.folder_id = sp.id WHERE l.meeting_id = ? ORDER BY sp.name COLLATE NOCASE, sp.created_at`).all(meetingId) as Row[]).map(toFolder)
  }
  /** The meetings in a folder, newest first: what a question about the whole folder would read */
  folderMeetingIds(folderId: string): string[] {
    return (this.db.prepare('SELECT m.id FROM meetings m JOIN folder_meetings l ON l.meeting_id = m.id WHERE l.folder_id = ? AND m.trashed_at IS NULL ORDER BY m.started_at DESC, m.id DESC').all(folderId) as Row[]).map((r) => String(r.id))
  }

  // ---------- Smart Workspaces ----------
  workspace(folderId: string): WorkspaceConfig | undefined {
    const r = this.db.prepare('SELECT config FROM workspace_configs WHERE folder_id = ?').get(folderId) as Row | undefined
    return r ? readWorkspace(r.config) : undefined
  }
  /** false: no such folder */
  setWorkspace(folderId: string, config: WorkspaceConfig): boolean {
    if (!this.db.prepare('SELECT 1 FROM folders WHERE id = ?').get(folderId)) return false
    this.db.prepare('INSERT INTO workspace_configs (folder_id, config, updated_at) VALUES (?, ?, ?) ON CONFLICT(folder_id) DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at')
      .run(folderId, JSON.stringify(config), Date.now())
    return true
  }
  /** the workspaces of the folders a meeting is in */
  workspacesOf(meetingId: string): Array<{ folderId: string; config: WorkspaceConfig }> {
    return (this.db.prepare('SELECT w.folder_id, w.config FROM workspace_configs w JOIN folder_meetings fm ON fm.folder_id = w.folder_id WHERE fm.meeting_id = ? ORDER BY fm.added_at, w.folder_id').all(meetingId) as Row[])
      .map((r) => ({ folderId: String(r.folder_id), config: readWorkspace(r.config) }))
  }
  /** Puts the meeting in every folder whose workspace lists this calendar (and hasn't turned auto-assign off); the folder ids it was added to */
  autoAssignWorkspaces(meetingId: string, calendarId: string): string[] {
    const m = this.db.prepare('SELECT trashed_at FROM meetings WHERE id = ?').get(meetingId) as Row | undefined
    if (!m || m.trashed_at != null) return []
    const added: string[] = []
    for (const r of this.db.prepare('SELECT folder_id, config FROM workspace_configs').all() as Row[]) {
      const config = readWorkspace(r.config), folderId = String(r.folder_id)
      if (config.autoAssign === false || !config.calendarIds.includes(calendarId)) continue
      if (this.db.prepare('SELECT 1 FROM folder_meetings WHERE folder_id = ? AND meeting_id = ?').get(folderId, meetingId)) continue
      this.addToFolder(folderId, meetingId)
      added.push(folderId)
    }
    return added
  }

  // ---------- tasks and timeline ----------
  /**
   * The summary's tasks and timeline, saved for the meeting. Tasks that are still there keep their id, done and reminder;
   * hand-made tasks are never touched. The timeline is replaced. Nothing is announced here: a summary typed in the
   * editor saves on every pause, so task.created waits for announceTasks (a finished summary, an API or MCP write).
   * A line is the same task when its words match exactly, then without case and punctuation, then nearly (same owner, see sameTask).
   * A task deleted by hand stays deleted when its line comes back.
   */
  syncSummaryItems(meetingId: string, md: string): { created: MeetingTask[] } {
    const { tasks, timeline } = extractSummaryItems(md)
    const now = Date.now()
    const created: string[] = [], changed: MeetingTask[] = []
    // a quote is looked up in the transcript once per sync, and only when a task has one
    let quoteLines: QuoteLine[] | undefined
    const where = (t: ExtractedTask) => {
      if (!t.sourceQuote) return undefined
      quoteLines ??= this.segments(meetingId).map((x) => ({ who: x.track === 'me' ? 'You' : x.speaker || 'Them', text: x.text, startMs: x.startMs }))
      return locateQuote(t.sourceQuote, quoteLines)
    }
    this.writeAtomically(() => {
      // live tasks first, so a tie goes to the task still on the lists rather than a tombstone
      const free = (this.db.prepare("SELECT * FROM meeting_tasks WHERE meeting_id = ? AND source = 'summary' ORDER BY deleted, position").all(meetingId) as Row[])
        .map((r) => ({ task: toTask(r), deleted: Number(r.deleted) === 1, box: r.box_done == null ? null : Number(r.box_done) === 1, told: Number(r.announced) === 1 && r.trashed_at == null }))
      const taken = this.anchorsOf(meetingId)
      const lines = tasks.map((t, position) => ({ t, position })).filter(({ t }, i) => tasks.findIndex((u) => taskKey(u) === taskKey(t)) === i)
      const matched = new Map<number, (typeof free)[number]>()
      const claim = (pick: (t: ExtractedTask, candidates: typeof free) => (typeof free)[number] | undefined) => lines.forEach(({ t }, i) => {
        if (matched.has(i)) return
        const old = pick(t, free)
        if (old) { matched.set(i, old); free.splice(free.indexOf(old), 1) }
      })
      // a line that kept its anchor is its task whatever its words now; the words decide for lines without one (a summary written again)
      claim((t, c) => t.anchor ? c.find((o) => o.task.anchor === t.anchor) : undefined)
      claim((t, c) => c.find((o) => taskKey(o.task) === taskKey(t)))
      claim((t, c) => c.find((o) => looseTaskKey(o.task) === looseTaskKey(t)))
      // reworded lines: live tasks only (a tombstone needs the same words), closest pair first so no worse line takes a task
      // an owner fixed or half-typed ("May" -> "Maya") is still the same person; no owner only matches no owner
      const owner = (o: string | null) => looseTaskKey({ text: '', owner: o }).slice(0, -1)
      const sameOwner = (a: string | null, b: string | null) => owner(a) === owner(b) || (!!owner(a) && !!owner(b) && typo(owner(a), owner(b)))
      const pairs = lines.flatMap(({ t }, i) => matched.has(i) ? [] : free.filter((o) => !o.deleted && sameOwner(o.task.owner, t.owner) && sameTask(o.task.text, t.text))
        .map((o) => ({ i, o, d: taskDistance(o.task.text, t.text) })))
      for (const { i, o } of pairs.sort((a, b) => a.d - b.d)) {
        if (matched.has(i) || !free.includes(o)) continue
        matched.set(i, o); free.splice(free.indexOf(o), 1)
      }
      lines.forEach(({ t, position }, i) => {
        const old = matched.get(i)
        const box = t.checkbox ? (t.done ? 1 : 0) : null
        if (old) {
          if (old.told && !old.deleted) changed.push(old.task)
          // a "- [ ]" box decides done only when it changed since it was last read; a plain Next steps bullet keeps what was ticked in the app
          const done = t.checkbox ? (old.box === null || old.box !== t.done ? t.done : old.task.done) : t.done || old.task.done
          this.db.prepare('UPDATE meeting_tasks SET text = ?, owner = ?, email = ?, due_date = ?, kind = ?, position = ?, done = ?, box_done = ?, updated_at = CASE WHEN text = ? AND owner IS ? AND due_date IS ? AND kind = ? AND position = ? AND done = ? THEN updated_at ELSE ? END, completed_at = CASE WHEN ? = 0 THEN NULL WHEN done = 1 THEN completed_at ELSE ? END WHERE id = ?')
            .run(t.text, t.owner, t.email ?? old.task.email, t.dueDate, t.kind, position, done ? 1 : 0, box, t.text, t.owner, t.dueDate, t.kind, position, done ? 1 : 0, now, done ? 1 : 0, now, old.task.id)
          if (done) this.endWaiting(old.task.id)
          this.writeStructure(old.task, t, where(t))
        } else {
          const id = randomUUID()
          const anchor = t.anchor && !taken.has(t.anchor) ? t.anchor : null
          if (anchor) taken.add(anchor)
          const due = t.dueDate ? dueAtOf(t.dueDate, now) : undefined
          this.db.prepare("INSERT INTO meeting_tasks (id, meeting_id, text, owner, email, due_date, kind, done, source, position, box_done, created_at, updated_at, completed_at, anchor, side, due_at, has_due_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'summary', ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(id, meetingId, t.text, t.owner, t.email, t.dueDate, t.kind, t.done ? 1 : 0, position, box, now, now, t.done ? now : null, anchor, anchor ? 'enhanced' : null, due?.at ?? null, due?.hasTime ? 1 : 0)
          this.writeStructure(undefined, t, where(t), id)
          created.push(id)
        }
      })
      // a line taken out of the summary takes its task along; a tombstone stays, in case the line comes back
      for (const gone of free) if (!gone.deleted) this.db.prepare('DELETE FROM meeting_tasks WHERE id = ?').run(gone.task.id)
      this.db.prepare('DELETE FROM meeting_timeline WHERE meeting_id = ?').run(meetingId)
      const ins = this.db.prepare('INSERT INTO meeting_timeline (id, meeting_id, label, detail, kind, at_text, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      timeline.forEach((e, position) => ins.run(randomUUID(), meetingId, e.label, e.detail, e.kind, e.atText, position, now))
    })
    this.tellTasks(changed)
    return { created: created.map((id) => this.task(id)!).filter(Boolean) }
  }
  /**
   * A summary task's steps, provenance and urgency as the summary first gives them. Later saves and rewrites never
   * change what is there: its steps, a quote found in the transcript (with speaker and time), and an urgency, set by
   * the summary or by hand; they only fill in what is still missing.
   */
  private writeStructure(old: MeetingTask | undefined, t: ExtractedTask, at: { speaker: string; startMs: number } | undefined, id = old?.id) {
    if (!id) return
    // steps come from the summary only while the task has none: after that they are the person's (ticked, edited, removed)
    const was = old?.subtasks ?? []
    const subtasks = was.length || !t.subtasks?.length ? was : t.subtasks.map((text) => ({ id: randomUUID(), text, done: false }))
    // a quote is kept only once it is found in the transcript (it is shown as said there), with who said it and when
    const found = at && t.sourceQuote ? { quote: t.sourceQuote, speaker: at.speaker, ts: at.startMs } : undefined
    const next = {
      subtasks: subtasks.length ? JSON.stringify(subtasks) : null,
      quote: found?.quote ?? old?.sourceQuote ?? null, speaker: found?.speaker ?? old?.sourceSpeaker ?? null, ts: found?.ts ?? old?.sourceTsMs ?? null,
      urgency: old?.urgency ?? t.urgency ?? null, reason: old?.urgency ? old.urgencyReason ?? null : t.urgency ? t.urgencyReason ?? null : null,
    }
    const now = { subtasks: was.length ? JSON.stringify(was) : null, quote: old?.sourceQuote ?? null, speaker: old?.sourceSpeaker ?? null, ts: old?.sourceTsMs ?? null,
      urgency: old?.urgency ?? null, reason: old?.urgencyReason ?? null }
    // the summary saves on every pause in typing: only a real change is written (and synced)
    if (JSON.stringify(next) === JSON.stringify(now)) return
    this.db.prepare('UPDATE meeting_tasks SET subtasks_json = ?, source_quote = ?, source_speaker = ?, source_ts_ms = ?, urgency = ?, urgency_reason = ? WHERE id = ?')
      .run(next.subtasks, next.quote, next.speaker, next.ts, next.urgency, next.reason, id)
  }
  /** replaces a task's steps; undefined: no such task */
  setTaskSubtasks(id: string, subtasks: Subtask[]): MeetingTask | undefined {
    const before = this.task(id)
    if (!before) return undefined
    this.db.prepare('UPDATE meeting_tasks SET subtasks_json = ?, updated_at = ? WHERE id = ?').run(subtasks.length ? JSON.stringify(subtasks) : null, Date.now(), id)
    this.tellTasks([before])
    return this.task(id)
  }
  /** ticks or unticks one step; undefined: no such task or step */
  toggleSubtask(id: string, subtaskId: string, done: boolean): MeetingTask | undefined {
    const task = this.task(id)
    if (!task?.subtasks?.some((s) => s.id === subtaskId)) return undefined
    return this.setTaskSubtasks(id, task.subtasks.map((s) => (s.id === subtaskId ? { ...s, done } : s)))
  }
  /** its Eisenhower urgency and why; null clears both. undefined: no such task */
  setTaskUrgency(id: string, urgency: TaskUrgency | null, reason?: string | null): MeetingTask | undefined {
    const before = this.task(id)
    if (!before) return undefined
    const why = urgency && typeof reason === 'string' && reason.trim() ? reason.replace(/\s+/g, ' ').trim().slice(0, 300) : null
    this.db.prepare('UPDATE meeting_tasks SET urgency = ?, urgency_reason = ?, updated_at = ? WHERE id = ?').run(urgency, why, Date.now(), id)
    this.tellTasks([before])
    return this.task(id)
  }
  /** what a note is for (and its ideation framework, brain_dump when left out); false: no such note */
  setNoteKind(id: string, kind: NoteKind, framework?: IdeationFramework | null): boolean {
    const f = kind === 'ideation' ? (framework && isIdeationFramework(framework) ? framework : DEFAULT_IDEATION_FRAMEWORK) : null
    return Number(this.db.prepare('UPDATE meetings SET note_kind = ?, ideation_framework = ?, updated_at = ? WHERE id = ?').run(kind, f, Date.now(), id).changes) > 0
  }
  /** task.created for the meeting's tasks not announced yet (once each); the tasks announced. Their lines get their anchors first */
  announceTasks(meetingId: string): MeetingTask[] {
    try { this.stampSummary(meetingId) } catch (e) { console.error('could not mark the summary tasks', meetingId, e) }
    const ids = (this.db.prepare('UPDATE meeting_tasks SET announced = 1 WHERE meeting_id = ? AND announced = 0 AND deleted = 0 RETURNING id').all(meetingId) as Row[]).map((r) => String(r.id))
    const tasks = ids.map((id) => this.task(id)).filter((t): t is MeetingTask => !!t)
    for (const task of tasks) appEvents.emit('task.created', { task })
    return tasks
  }
  /** task.completed or task.updated for each of these that changed, as it is now; one hidden or binned since tells nothing */
  private tellTasks(before: MeetingTask[]) {
    for (const was of before) {
      // a summary's task not yet announced (no task.created) says nothing either
      if (!(this.db.prepare('SELECT announced FROM meeting_tasks WHERE id = ?').get(was.id) as Row | undefined)?.announced) continue
      const now = this.task(was.id), type = now && taskChange(was, now)
      if (type) appEvents.emit(type, { task: now })
    }
  }
  task(id: string): MeetingTask | undefined {
    const r = this.db.prepare(`SELECT ${TASK_COLS} FROM meeting_tasks t LEFT JOIN meetings m ON m.id = t.meeting_id WHERE t.id = ? AND t.deleted = 0 AND t.trashed_at IS NULL`).get(id) as Row | undefined
    return r ? toTask(r) : undefined
  }
  /** Open tasks of meetings in the Trash are left out. Newest meeting first, then in the summary's order. */
  tasks(filter: TaskFilter = {}): MeetingTask[] {
    const f = filter, person = f.person?.trim().toLocaleLowerCase() || null
    const rows = this.db.prepare(`SELECT ${TASK_COLS} FROM meeting_tasks t LEFT JOIN meetings m ON m.id = t.meeting_id
      WHERE t.deleted = 0 AND t.trashed_at IS NULL AND (t.meeting_id IS NULL OR m.trashed_at IS NULL) AND (? IS NULL OR t.meeting_id = ?) AND (? IS NULL OR t.done = ?)
        AND (? IS NULL OR t.due_at >= ?) AND (? IS NULL OR t.due_at < ?) AND (? IS NULL OR COALESCE(t.priority, 0) = ?)
        AND (? IS NULL OR t.meeting_id IN (SELECT meeting_id FROM folder_meetings WHERE folder_id = ?))
      ORDER BY COALESCE(m.started_at, t.created_at) DESC, t.meeting_id, t.position, t.created_at`).all(f.meetingId ?? null, f.meetingId ?? null, f.done == null ? null : 1, f.done ? 1 : 0,
      f.from ?? null, f.from ?? null, f.to ?? null, f.to ?? null, f.priority ?? null, f.priority ?? null, f.folderId ?? null, f.folderId ?? null) as Row[]
    // a person in JS: SQLite's lower() leaves Özge and ÉMILE as they are
    const tasks = rows.map(toTask)
    return person ? tasks.filter((t) => t.email?.toLocaleLowerCase() === person || t.owner?.toLocaleLowerCase() === person) : tasks
  }
  /** id: one the phone made, so its resend adds the task once */
  createTask(input: { id?: string; meetingId?: string | null; text: string; owner?: string | null; email?: string | null; dueDate?: string | null; kind?: TaskKind; body?: string
    dueAt?: number | null; hasDueTime?: boolean; priority?: TaskPriority | 0 }): MeetingTask {
    const id = input.id ?? randomUUID(), now = Date.now()
    const position = Number((this.db.prepare('SELECT COALESCE(MAX(position) + 1, 0) AS p FROM meeting_tasks WHERE meeting_id IS ?').get(input.meetingId ?? null) as Row).p)
    this.db.prepare("INSERT INTO meeting_tasks (id, meeting_id, text, owner, email, due_date, kind, done, source, position, announced, created_at, updated_at, body, due_at, has_due_time, priority) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'manual', ?, 1, ?, ?, ?, ?, ?, ?)")
      .run(id, input.meetingId ?? null, input.text, input.owner ?? null, input.email ?? null, input.dueDate ?? null, input.kind ?? 'action', position, now, now, input.body ?? null,
        input.dueAt ?? null, input.dueAt != null && input.hasDueTime ? 1 : 0, input.priority ?? 0)
    const task = this.task(id)!
    appEvents.emit('task.created', { task })
    return task
  }
  /**
   * Ticked or unticked. Its "- [ ]" line follows in the same write, unless written: the open note's editor ticked the
   * line itself and its autosave brings it (a write here would be undone by the editor's next save).
   */
  setTaskDone(id: string, done: boolean, o: { written?: boolean } = {}): MeetingTask | undefined {
    const now = Date.now(), before = this.task(id)
    this.writeAtomically(() => {
      // SET reads the row as it was: ticking a done task again keeps when it was first ticked
      this.db.prepare('UPDATE meeting_tasks SET done = ?, updated_at = ?, completed_at = CASE WHEN ? = 0 THEN NULL WHEN done = 1 THEN completed_at ELSE ? END WHERE id = ?').run(done ? 1 : 0, now, done ? 1 : 0, now, id)
      if (done) this.endWaiting(id)
      const r = this.db.prepare('SELECT meeting_id, anchor, side FROM meeting_tasks WHERE id = ?').get(id) as Row | undefined
      if (o.written || r?.meeting_id == null || r.anchor == null) return
      const notes = this.notes(String(r.meeting_id))
      for (const side of (r.side === 'enhanced' ? ['enhanced', 'mine'] : ['mine', 'enhanced']) as NoteSide[]) {
        const next = setBoxByAnchor(notes[side] ?? '', String(r.anchor), done)
        if (next === undefined) continue
        this.db.prepare(`UPDATE notes SET ${side === 'mine' ? 'mine' : 'enhanced'} = ? WHERE meeting_id = ?`).run(next, String(r.meeting_id))
        indexNoteWords(this.db, String(r.meeting_id))
        this.db.prepare('UPDATE meeting_tasks SET box_done = ?, side = ? WHERE id = ?').run(done ? 1 : 0, side, id)
        break
      }
    })
    if (before) this.tellTasks([before])
    return this.task(id)
  }
  /** done: nobody is waited on any more, so reopening it doesn't bring Waiting back */
  private endWaiting(id: string) { this.db.prepare('UPDATE meeting_tasks SET waiting_since = NULL WHERE id = ? AND waiting_since IS NOT NULL').run(id) }
  /**
   * Priority, date, words, description or waiting changed; words change in its line too, unless written: the open note's
   * editor wrote the line itself and its autosave brings it. undefined: no such task
   */
  updateTask(id: string, patch: TaskPatch, o: { written?: boolean } = {}): MeetingTask | undefined {
    const task = this.task(id)
    if (!task) return undefined
    const sets: string[] = [], vals: Array<string | number | null> = []
    if (patch.priority !== undefined) { sets.push('priority = ?'); vals.push(patch.priority) }
    if (patch.dueAt !== undefined) { sets.push('due_at = ?', 'has_due_time = ?'); vals.push(patch.dueAt, patch.dueAt != null && patch.hasDueTime ? 1 : 0) }
    if (patch.body !== undefined) { sets.push('body = ?'); vals.push(patch.body?.trim() ? patch.body : null) }
    if (patch.text !== undefined && patch.text.trim()) { sets.push('text = ?'); vals.push(patch.text.trim()) }
    // marked again while waiting: it keeps waiting since the first time
    if (patch.waiting !== undefined) { sets.push('waiting_since = ?'); vals.push(patch.waiting ? task.waitingSince ?? Date.now() : null) }
    if (!sets.length) return task
    this.writeAtomically(() => {
      this.db.prepare(`UPDATE meeting_tasks SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...vals, Date.now(), id)
      if (!o.written && patch.text?.trim() && task.anchor && task.meetingId) {
        const notes = this.notes(task.meetingId)
        for (const side of ['mine', 'enhanced'] as NoteSide[]) {
          const md = notes[side] ? setLineByAnchor(notes[side]!, task.anchor, taskLineBody(task, patch.text)) : undefined
          if (md === undefined) continue
          this.db.prepare(`UPDATE notes SET ${side === 'mine' ? 'mine' : 'enhanced'} = ? WHERE meeting_id = ?`).run(md, task.meetingId)
          indexNoteWords(this.db, task.meetingId)
          break
        }
      }
    })
    this.tellTasks([task])
    return this.task(id)
  }
  /** minutes the task is expected to take; null clears it. undefined: no such task */
  setTaskEstimate(id: string, minutes: number | null): MeetingTask | undefined {
    if (!this.task(id)) return undefined
    this.db.prepare('UPDATE meeting_tasks SET estimated_minutes = ?, updated_at = ? WHERE id = ?').run(minutes, Date.now(), id)
    return this.task(id)
  }
  /** the block the task is planned in (UTC ms, its IANA zone); null clears it. Never touches Google: googleCalendar/ does that */
  setTaskSchedule(id: string, block: { start: number; end: number; tz?: string | null } | null): MeetingTask | undefined {
    if (!this.task(id)) return undefined
    this.db.prepare('UPDATE meeting_tasks SET scheduled_start = ?, scheduled_end = ?, scheduled_tz = ?, updated_at = ? WHERE id = ?')
      .run(block?.start ?? null, block?.end ?? null, block?.tz ?? null, Date.now(), id)
    return this.task(id)
  }
  /** the Google Calendar event that mirrors the task's block; null unlinks it */
  setTaskGoogleEvent(id: string, link: { eventId: string; calendarId: string } | null) {
    this.db.prepare('UPDATE meeting_tasks SET google_event_id = ?, google_calendar_id = ? WHERE id = ?').run(link?.eventId ?? null, link?.calendarId ?? null, id)
  }
  /** open or done tasks with a block overlapping [from, to), earliest first */
  scheduledTasks(from: number, to: number): MeetingTask[] {
    return (this.db.prepare(`SELECT ${TASK_COLS} FROM meeting_tasks t LEFT JOIN meetings m ON m.id = t.meeting_id
      WHERE t.deleted = 0 AND t.trashed_at IS NULL AND (t.meeting_id IS NULL OR m.trashed_at IS NULL)
        AND t.scheduled_start IS NOT NULL AND t.scheduled_end IS NOT NULL AND t.scheduled_start < ? AND t.scheduled_end > ?
      ORDER BY t.scheduled_start, t.id`).all(to, from) as Row[]).map(toTask)
  }
  /** Due on that local day; the number moved */
  moveTasksToDay(ids: string[], dayKey: string): number {
    const at = noonOf(dayKey)
    if (at === undefined) return 0
    const set = this.db.prepare('UPDATE meeting_tasks SET due_at = ?, has_due_time = 0, updated_at = ? WHERE id = ? AND deleted = 0')
    const before = ids.map((id) => this.task(id)).filter((t): t is MeetingTask => !!t)
    let moved = 0
    this.writeAtomically(() => { for (const id of ids) moved += Number(set.run(at, Date.now(), id).changes) })
    this.tellTasks(before)
    return moved
  }
  /** Open tasks due in [from, to), soonest first; never the Trash */
  dueTasks(from: number, to: number): MeetingTask[] {
    return (this.db.prepare(`SELECT ${TASK_COLS} FROM meeting_tasks t LEFT JOIN meetings m ON m.id = t.meeting_id
      WHERE t.deleted = 0 AND t.trashed_at IS NULL AND t.done = 0 AND t.due_at >= ? AND t.due_at < ? AND (t.meeting_id IS NULL OR m.trashed_at IS NULL)
      ORDER BY t.due_at, t.position, t.created_at`).all(from, to) as Row[]).map(toTask)
  }

  /** the anchors used in a meeting's tasks, deleted ones too (the index is unique per meeting) */
  private anchorsOf(meetingId: string): Set<string> {
    return new Set((this.db.prepare('SELECT anchor FROM meeting_tasks WHERE meeting_id = ? AND anchor IS NOT NULL').all(meetingId) as Row[]).map((r) => String(r.anchor)))
  }
  private freshAnchor(taken: Set<string>): string {
    let a = newAnchor()
    while (taken.has(a)) a = newAnchor()
    taken.add(a)
    return a
  }
  /**
   * The summary's task lines get their tasks' anchors, written straight into the summary (not an edit by anyone, so
   * not through setNotes). A summary written again gets the anchors its lines had before. true: something was written.
   */
  stampSummary(meetingId: string): boolean {
    const enhanced = this.notes(meetingId).enhanced
    if (!enhanced) return false
    const md = enhanced.replace(/\r\n?/g, '\n'), lines = md.split('\n')
    const { tasks } = extractSummaryItems(md, { lines: true })
    const taken = this.anchorsOf(meetingId)
    const rows = this.db.prepare("SELECT * FROM meeting_tasks WHERE meeting_id = ? AND source = 'summary' AND deleted = 0 ORDER BY position").all(meetingId) as Row[]
    let changed = false
    for (const r of rows) {
      const task = toTask(r), line = tasks[Number(r.position)]
      if (!line || line.line == null || taskKey(line) !== taskKey(task)) continue
      const anchor = task.anchor ?? (line.anchor && !taken.has(line.anchor) ? (taken.add(line.anchor), line.anchor) : this.freshAnchor(taken))
      if (!task.anchor || task.side !== 'enhanced') this.db.prepare("UPDATE meeting_tasks SET anchor = ?, side = 'enhanced' WHERE id = ?").run(anchor, task.id)
      if (line.anchor === anchor) continue
      lines[line.line] = `${splitAnchor(lines[line.line]).text} ^t${anchor}`
      changed = true
    }
    if (changed) {
      this.db.prepare('UPDATE notes SET enhanced = ? WHERE meeting_id = ?').run(lines.join('\n'), meetingId)
      indexNoteWords(this.db, meetingId)
    }
    return changed
  }

  /** a meeting's typed lines from the last save not yet taken as tasks: anchor (or words) -> their words */
  private notePending = new Map<string, Map<string, string>>()
  /**
   * The "- [ ]" lines someone typed in My notes (of a meeting, a note, a day): tasks of their own (source 'note'), which
   * the summary's sync never touches. A line is its task by its anchor; one that lost it (the phone, an AI app and an
   * import get the text without anchors) by its words, as summary lines are.
   * stable off (a save while typing): a new line becomes a task only once a second save finds it unchanged, or the editor
   * lets go (settleNoteTasks), so half-typed words never make a task. rewrite: anchors missing from lines are written in.
   * A line taken out takes its task along; a task deleted by hand stays deleted while its line is there.
   * A day's lines are due that day.
   */
  syncNoteItems(meetingId: string, md: string, o: { stable: boolean; rewrite: boolean }): void {
    const m = this.db.prepare('SELECT kind, day_key FROM meetings WHERE id = ?').get(meetingId) as Row | undefined
    if (!m) return
    const lines = extractNoteTasks(md)
    const present = new Set([...md.matchAll(/ \^t([0-9a-z]{8})[ \t]*$/gm)].map((a) => a[1]))
    const dueAt = m.kind === 'day' && m.day_key ? noonOf(String(m.day_key)) ?? null : null
    const before = this.notePending.get(meetingId) ?? new Map<string, string>(), pending = new Map<string, string>()
    const stamps = new Map<number, string>(), told: MeetingTask[] = []
    const now = Date.now()
    let changed = false
    this.writeAtomically(() => {
      const free = (this.db.prepare("SELECT * FROM meeting_tasks WHERE meeting_id = ? AND source = 'note' ORDER BY deleted, position").all(meetingId) as Row[])
        .map((r) => ({ task: toTask(r), deleted: Number(r.deleted) === 1, box: r.box_done == null ? null : Number(r.box_done) === 1, told: r.trashed_at == null }))
      const taken = this.anchorsOf(meetingId)
      const matched = new Map<number, (typeof free)[number]>()
      const claim = (pick: (t: ExtractedTask, candidates: typeof free) => (typeof free)[number] | undefined) => lines.forEach((t, i) => {
        if (matched.has(i)) return
        const old = pick(t, free)
        if (old) { matched.set(i, old); free.splice(free.indexOf(old), 1) }
      })
      claim((t, c) => t.anchor ? c.find((x) => x.task.anchor === t.anchor) : undefined)
      // lines with an anchor no task has are new ones from the editor; only lines without one look for their words
      const bare = (t: ExtractedTask) => !t.anchor || !taken.has(t.anchor)
      claim((t, c) => bare(t) ? c.find((x) => !present.has(x.task.anchor ?? '') && taskKey(x.task) === taskKey(t)) : undefined)
      claim((t, c) => bare(t) ? c.find((x) => !present.has(x.task.anchor ?? '') && looseTaskKey(x.task) === looseTaskKey(t)) : undefined)
      claim((t, c) => bare(t) ? c.filter((x) => !x.deleted && !present.has(x.task.anchor ?? '') && sameTask(x.task.text, t.text))
        .sort((a, b) => taskDistance(a.task.text, t.text) - taskDistance(b.task.text, t.text))[0] : undefined)
      lines.forEach((t, i) => {
        const old = matched.get(i)
        const box = t.done ? 1 : 0
        if (old) {
          // found by its words: a line with a free anchor of its own gives it to the task when nothing is written back
          if (!o.rewrite && t.anchor && t.anchor !== old.task.anchor && !taken.has(t.anchor)) {
            this.db.prepare('UPDATE meeting_tasks SET anchor = ? WHERE id = ?').run(t.anchor, old.task.id)
            taken.add(t.anchor)
          } else if (old.task.anchor && t.anchor !== old.task.anchor) stamps.set(t.line!, old.task.anchor)
          if (old.deleted) return
          if (old.told) told.push(old.task)
          const done = old.box === null || old.box !== t.done ? t.done : old.task.done
          const r = this.db.prepare(`UPDATE meeting_tasks SET text = ?, owner = ?, due_date = ?, kind = ?, position = ?, done = ?, box_done = ?, side = 'mine', trashed_at = NULL,
            updated_at = ?, completed_at = CASE WHEN ? = 0 THEN NULL WHEN done = 1 THEN completed_at ELSE ? END
            WHERE id = ? AND (text IS NOT ? OR owner IS NOT ? OR due_date IS NOT ? OR kind IS NOT ? OR position IS NOT ? OR done IS NOT ? OR box_done IS NOT ? OR side IS NOT 'mine' OR trashed_at IS NOT NULL)`)
            .run(t.text, t.owner, t.dueDate, t.kind, i, done ? 1 : 0, box, now, done ? 1 : 0, now, old.task.id, t.text, t.owner, t.dueDate, t.kind, i, done ? 1 : 0, box)
          if (done) this.endWaiting(old.task.id)
          if (Number(r.changes)) changed = true
          return
        }
        const key = t.anchor ?? `words:${taskKey(t)}`
        if (!o.stable && before.get(key) !== taskKey(t)) { pending.set(key, taskKey(t)); return }
        const own = t.anchor && !taken.has(t.anchor)
        // nothing written back: a line without an anchor of its own waits for one, or its task would have no line
        if (!own && !o.rewrite) { pending.set(key, taskKey(t)); return }
        const anchor = own ? (taken.add(t.anchor!), t.anchor!) : this.freshAnchor(taken)
        if (anchor !== t.anchor) stamps.set(t.line!, anchor)
        const id = randomUUID()
        this.db.prepare(`INSERT INTO meeting_tasks (id, meeting_id, text, owner, email, due_date, kind, done, source, position, box_done, announced, created_at, updated_at, completed_at, anchor, side, due_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'note', ?, ?, 1, ?, ?, ?, ?, 'mine', ?)`)
          .run(id, meetingId, t.text, t.owner, t.email, t.dueDate, t.kind, box, i, box, now, now, t.done ? now : null, anchor, dueAt ?? (t.dueDate ? dueAtOf(t.dueDate, now)?.at ?? null : null))
        changed = true
        const task = this.task(id)
        if (task) appEvents.emit('task.created', { task })
      })
      // a line taken out takes its task along (one whose anchor is still there, with its words cleared for now, stays);
      // from the editor (typing, settle) it is only hidden, so a cut and paste or an undo brings the same task back;
      // hidden ones go on quit (settlePendingNoteTasks) or the next launch
      for (const gone of free) {
        if (gone.deleted || present.has(gone.task.anchor ?? '')) continue
        const r = o.rewrite ? this.db.prepare('DELETE FROM meeting_tasks WHERE id = ?').run(gone.task.id)
          : this.db.prepare('UPDATE meeting_tasks SET trashed_at = ? WHERE id = ? AND trashed_at IS NULL').run(now, gone.task.id)
        if (Number(r.changes)) changed = true
      }
      if (o.rewrite && stamps.size) {
        const out = md.replace(/\r\n?/g, '\n').split('\n')
        for (const [line, anchor] of stamps) out[line] = `${splitAnchor(out[line]).text} ^t${anchor}`
        this.db.prepare('UPDATE notes SET mine = ? WHERE meeting_id = ?').run(out.join('\n'), meetingId)
        indexNoteWords(this.db, meetingId)
      }
    })
    this.notePending.set(meetingId, pending)
    this.tellTasks(told)
    if (changed) this.onTasksChanged()
  }
  /** The editor let go of the notes: their typed lines are taken as they are */
  settleNoteTasks(meetingId: string) {
    if (this.meeting(meetingId)) this.syncNoteItems(meetingId, this.notes(meetingId).mine, { stable: true, rewrite: false })
  }
  /** Quitting: every note saved while typing this session settles */
  settlePendingNoteTasks() {
    for (const id of [...this.notePending.keys()]) this.settleNoteTasks(id)
    this.purgeHiddenNoteTasks()
  }
  private purgeHiddenNoteTasks() { this.db.prepare("DELETE FROM meeting_tasks WHERE source = 'note' AND trashed_at IS NOT NULL").run() }
  /** The note of a local day ("2026-12-13"), made when create is on and none is there (one in the Trash comes back) */
  dayNote(dayKey: string, create = true): Meeting | undefined {
    const at = noonOf(dayKey)
    if (at === undefined) return undefined
    const find = () => this.db.prepare("SELECT * FROM meetings WHERE kind = 'day' AND day_key = ?").get(dayKey) as Row | undefined
    let r = find()
    if (!r && create) {
      const d = new Date(at)
      // prepared, with no event end: never tidied away as an unused agenda note
      this.db.prepare(`INSERT OR IGNORE INTO meetings (id, title, started_at, ended_at, event_id, app, attendees, state, title_source, keep_attendees, kind, day_key, updated_at)
        VALUES (?, ?, ?, NULL, NULL, NULL, '[]', 'prepared', 'user', 1, 'day', ?, ?)`).run(randomUUID(), dayKey, new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), dayKey, Date.now())
      r = find()
    }
    if (r && create && r.trashed_at != null) { this.restoreMeeting(String(r.id)); r = find() }
    return r ? this.readMeeting(r) : undefined
  }
  setTaskReminder(id: string, reminderId: string) { this.db.prepare('UPDATE meeting_tasks SET reminder_id = ?, updated_at = ? WHERE id = ?').run(reminderId, Date.now(), id) }
  /**
   * To the Trash: a tombstone (so the next sync of its summary or notes leaves it out) with the time it went there.
   * A hidden one (its line taken out while typing) is no task to delete.
   */
  deleteTask(id: string, now = Date.now()): boolean {
    return Number(this.db.prepare('UPDATE meeting_tasks SET deleted = 1, binned_at = ?, updated_at = ? WHERE id = ? AND deleted = 0 AND trashed_at IS NULL').run(now, now, id).changes) > 0
  }
  /** Tasks in the Trash, the last deleted first; a trashed meeting's wait with it (restored there, they would show nowhere) */
  trashedTasks(): MeetingTask[] {
    return (this.db.prepare(`SELECT ${TASK_COLS} FROM meeting_tasks t LEFT JOIN meetings m ON m.id = t.meeting_id
      WHERE t.deleted = 1 AND t.binned_at IS NOT NULL AND m.trashed_at IS NULL ORDER BY t.binned_at DESC, t.id`).all() as Row[]).map(toTask)
  }
  /**
   * Out of the Trash. Its line is found as the sync finds it (anchor, then words, then words without punctuation): there,
   * it stays the summary's or the notes' and the line gets its anchor again; gone (or another task holds it), it becomes
   * a task of its own, or the next sync would take it or add a second one
   */
  restoreTask(id: string): boolean {
    let ok = false, resync: string | undefined
    this.writeAtomically(() => {
      const r = this.db.prepare('SELECT * FROM meeting_tasks WHERE id = ? AND deleted = 1 AND binned_at IS NOT NULL').get(id) as Row | undefined
      if (!r) return
      if (r.source !== 'manual') {
        const task = toTask(r), meetingId = String(r.meeting_id)
        const n = this.notes(meetingId)
        const lines = r.source === 'note' ? extractNoteTasks(n.mine) : extractSummaryItems(n.enhanced ?? '').tasks
        const line = (task.anchor ? lines.find((l) => l.anchor === task.anchor) : undefined)
          ?? lines.find((l) => taskKey(l) === taskKey(task)) ?? lines.find((l) => looseTaskKey(l) === looseTaskKey(task))
        const others = (this.db.prepare('SELECT * FROM meeting_tasks WHERE meeting_id = ? AND source = ? AND deleted = 0 AND id != ?').all(meetingId, String(r.source), id) as Row[]).map(toTask)
        const held = !!line && others.some((o) => (!!line.anchor && o.anchor === line.anchor) || taskKey(o) === taskKey(line) || looseTaskKey(o) === looseTaskKey(line))
        if (line && !held && r.source === 'note' && task.anchor && line.anchor !== task.anchor && line.line != null) {
          // only its own line gets its anchor back: a sync here would delete lines hidden while typing
          const out = n.mine.replace(/\r\n?/g, '\n').split('\n')
          out[line.line] = `${splitAnchor(out[line.line]).text} ^t${task.anchor}`
          this.db.prepare('UPDATE notes SET mine = ? WHERE meeting_id = ?').run(out.join('\n'), meetingId)
          indexNoteWords(this.db, meetingId)
        }
        if (line && !held) { if (r.source === 'summary') resync = meetingId }
        else this.db.prepare("UPDATE meeting_tasks SET source = 'manual', anchor = NULL, side = NULL, box_done = NULL WHERE id = ?").run(id)
      }
      ok = Number(this.db.prepare('UPDATE meeting_tasks SET deleted = 0, binned_at = NULL, updated_at = ? WHERE id = ?').run(Date.now(), id).changes) > 0
    })
    if (ok && resync) { this.syncSummaryItems(resync, this.notes(resync).enhanced ?? ''); this.stampSummary(resync) }
    return ok
  }
  /**
   * Out of the Trash for good: a hand-made task goes; one from a summary or notes stays a tombstone, so its line never
   * brings it back. ids: those, else every task in the Trash moved there before `before` (all with none). The number gone.
   */
  eraseTrashedTasks(o: { ids?: string[]; before?: number } = {}): number {
    const ids = o.ids ?? (this.db.prepare('SELECT id FROM meeting_tasks WHERE binned_at IS NOT NULL AND binned_at < ?').all(o.before ?? Number.MAX_SAFE_INTEGER) as Row[]).map((r) => String(r.id))
    let n = 0
    this.writeAtomically(() => {
      for (const id of ids) {
        n += Number(this.db.prepare("DELETE FROM meeting_tasks WHERE id = ? AND source = 'manual' AND deleted = 1 AND binned_at IS NOT NULL").run(id).changes)
          + Number(this.db.prepare('UPDATE meeting_tasks SET binned_at = NULL WHERE id = ? AND deleted = 1 AND binned_at IS NOT NULL').run(id).changes)
      }
    })
    return n
  }

  // ---------- favorites ----------
  /** Starred or not: a meeting or note, a task, a person (by address). false: no such thing */
  setFavorite(kind: FavoriteKind, id: string, on: boolean, now = Date.now()): boolean {
    if (kind === 'person') {
      // a person known only from a meeting or a task gets their row, as their own fields do
      if (!this.person(id)) return false
      id = personEmail(id)
      this.db.prepare("INSERT OR IGNORE INTO people (email, display_name, seen_names, first_seen, last_seen) VALUES (?, NULL, '[]', ?, ?)").run(id, now, now)
    }
    const [table, key] = kind === 'person' ? ['people', 'email = ?'] : kind === 'task' ? ['meeting_tasks', 'id = ? AND deleted = 0 AND trashed_at IS NULL'] : ['meetings', 'id = ?']
    return Number(this.db.prepare(`UPDATE ${table} SET favorited_at = CASE WHEN ? THEN COALESCE(favorited_at, ?) ELSE NULL END WHERE ${key}`).run(on ? 1 : 0, now, id).changes) > 0
  }
  /** What is starred, the last starred first; nothing in the Trash, deleted or hidden */
  favorites(): Favorite[] {
    const rows = this.db.prepare(`
      SELECT CASE WHEN kind = 'meeting' THEN 'meeting' ELSE 'note' END AS kind, id, title, started_at AS at, favorited_at, title_source, day_key FROM meetings
        WHERE favorited_at IS NOT NULL AND trashed_at IS NULL
      UNION ALL SELECT 'task', t.id, t.text, COALESCE(t.due_at, t.created_at), t.favorited_at, NULL, NULL FROM meeting_tasks t LEFT JOIN meetings m ON m.id = t.meeting_id
        WHERE t.favorited_at IS NOT NULL AND t.deleted = 0 AND t.trashed_at IS NULL AND (t.meeting_id IS NULL OR m.trashed_at IS NULL)
      UNION ALL SELECT 'person', email, COALESCE(display_name, email), last_seen, favorited_at, NULL, NULL FROM people WHERE favorited_at IS NOT NULL
      ORDER BY favorited_at DESC, id`).all() as Row[]
    return rows.map((r) => ({ kind: String(r.kind) as Favorite['kind'], id: String(r.id), favoritedAt: Number(r.favorited_at), at: Number(r.at),
      title: r.kind === 'person' ? resolvePeople(this.db, [{ name: '', email: String(r.id) }])[0].name || String(r.id) : String(r.title),
      ...(r.title_source === 'generic' ? { titleSource: 'generic' as const } : {}), ...(r.day_key == null ? {} : { dayKey: String(r.day_key) }) }))
  }
  /** Timeline entries across meetings, newest meeting first, each meeting's in its summary's order. Never the Trash. */
  timeline(limit = 200, meetingId?: string): TimelineEntry[] {
    const rows = this.db.prepare(`SELECT e.*, m.title AS m_title, m.started_at AS m_started_at,
      (SELECT json_group_array(json_object('id', f.id, 'name', f.name)) FROM folders f JOIN folder_meetings fm ON fm.folder_id = f.id WHERE fm.meeting_id = m.id) AS m_folders
      FROM meeting_timeline e JOIN meetings m ON m.id = e.meeting_id WHERE m.trashed_at IS NULL AND (? IS NULL OR e.meeting_id = ?)
      ORDER BY m.started_at DESC, m.id, e.position LIMIT ?`).all(meetingId ?? null, meetingId ?? null, Math.max(1, Math.min(1000, Math.floor(limit)))) as Row[]
    return rows.map((r) => ({ id: String(r.id), meetingId: String(r.meeting_id), label: String(r.label), detail: r.detail == null ? null : String(r.detail), kind: String(r.kind) as TimelineKind,
      atText: r.at_text == null ? null : String(r.at_text), createdAt: Number(r.created_at), meetingTitle: String(r.m_title), meetingStartedAt: Number(r.m_started_at),
      folders: (JSON.parse(String(r.m_folders ?? '[]')) as Row[]).map((f) => ({ id: String(f.id), name: String(f.name) })) }))
  }
  /** Meetings that started in [from, to), oldest first; never the Trash */
  meetingsBetween(from: number, to: number): Meeting[] {
    return (this.db.prepare("SELECT * FROM meetings WHERE trashed_at IS NULL AND kind = 'meeting' AND started_at >= ? AND started_at < ? ORDER BY started_at, rowid").all(from, to) as Row[]).map((r) => this.readMeeting(r))
  }
  /** Earlier meetings that shared someone with this list (by address, else by full name), newest first */
  meetingsWithPeople(people: Person[], before: number, limit: number): Array<{ meeting: Meeting; sharedWith: string[] }> {
    const emails = new Map(people.flatMap((p) => p.email ? [[personEmail(p.email), p.name || p.email] as const] : []))
    const names = new Map(people.filter((p) => !p.email && p.name.trim()).map((p) => [p.name.trim().toLowerCase(), p.name.trim()] as const))
    if (!emails.size && !names.size) return []
    const out: Array<{ meeting: Meeting; sharedWith: string[] }> = []
    for (const r of this.db.prepare("SELECT * FROM meetings WHERE trashed_at IS NULL AND started_at < ? AND state != 'prepared' ORDER BY started_at DESC, rowid DESC LIMIT 2000").iterate(before) as Iterable<Row>) {
      const shared = new Set<string>()
      for (const a of JSON.parse(String(r.attendees)) as Person[]) {
        const viaEmail = a.email ? emails.get(personEmail(a.email)) : undefined
        if (viaEmail) shared.add(viaEmail)
        else if (a.name.trim() && names.has(a.name.trim().toLowerCase())) shared.add(names.get(a.name.trim().toLowerCase())!)
      }
      if (!shared.size) continue
      out.push({ meeting: this.readMeeting(r), sharedWith: [...shared] })
      if (out.length >= limit) break
    }
    return out
  }

  // ---------- attachments ----------
  attachments(meetingId: string): MeetingAttachment[] {
    return (this.db.prepare('SELECT * FROM meeting_attachments WHERE meeting_id = ? ORDER BY created_at, rowid').all(meetingId) as Row[]).map(toAttachment)
  }
  attachment(id: string): MeetingAttachment | undefined {
    const r = this.db.prepare('SELECT * FROM meeting_attachments WHERE id = ?').get(id) as Row | undefined
    return r ? toAttachment(r) : undefined
  }
  addAttachment(a: { meetingId: string; name: string; kind: MeetingAttachment['kind']; path?: string | null; textExcerpt: string }): MeetingAttachment {
    const id = randomUUID()
    this.db.prepare('INSERT INTO meeting_attachments (id, meeting_id, name, kind, path, text_excerpt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, a.meetingId, a.name, a.kind, a.path ?? null, a.textExcerpt, Date.now())
    return this.attachment(id)!
  }
  removeAttachment(id: string): boolean { return Number(this.db.prepare('DELETE FROM meeting_attachments WHERE id = ?').run(id).changes) > 0 }
  /** The attached files' text for a prompt, at most max characters in all; '' with none */
  attachmentsText(meetingId: string, max = 12_000): string {
    let left = max
    const parts: string[] = []
    for (const a of this.attachments(meetingId)) {
      const text = a.textExcerpt.trim()
      if (!text || left <= 0) continue
      const piece = text.length > left ? text.slice(0, left) + '\n…' : text
      left -= piece.length
      parts.push(`<attachment name=${JSON.stringify(a.name)}>\n${piece}\n</attachment>`)
    }
    return parts.join('\n')
  }

  /** After a crash or quit mid-recording: those meetings are stopped, not still recording. */
  markInterrupted(): number {
    return Number(this.db.prepare("UPDATE meetings SET state = 'stopped' WHERE state = 'recording'").run().changes)
  }
}

export function openStore(file: string): Store { return new Store(file) }
