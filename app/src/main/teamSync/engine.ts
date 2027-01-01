import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { notesWithoutAnchors } from '../../shared/markdown'
import type { MeetingTask, TeamEvent, TeamFolder, TeamFolderMember, TeamLease, TeamLeaseKey, TeamOrg, TeamResult, TeamRole, TeamScope, TeamServerInfo, TeamStatus, TeamToken } from '../../shared/types'
import { GOOGLE_PREFIX } from '../googleCalendar/sync'
import { isId } from '../ipcArgs'
import { indexNoteWords, type Folder, type Store } from '../store'
import { isIdeationFramework, isNoteKind } from '../../shared/ideation'
import { cleanSubtasks, isTaskUrgency, readSubtasks } from '../../shared/structuredTask'
import { uploadAudio } from './audio'
import {
  TeamClient, TeamHttpError, authorizeUrl, isAuthCallback, netFetch, normalizeServerUrl, parseAuthCallback, pkcePair,
  type Fetch, type Mutation, type MutationResult, type SseEvent, type SyncChange, type WireFolder, type WireMeeting, type WireNote, type WireTask, type WireTimeEntry,
} from './client'
import { createLeases, leaseKey } from './leases'
import { SYNCED_NOW, UNCLEAR, sharedFolder } from './schema'

type Row = Record<string, unknown>
type QueueRow = { seq: number; mutation_id: string | null; entity_type: string; entity_id: string; payload_json: string | null; base_version: number | null; attempts: number }

export const BATCH = 200
export const SIGN_IN_TIMEOUT_MS = 5 * 60_000
const TICK_MS = 15_000
const PULL_EVERY_MS = 5 * 60_000
const MAX_BACKOFF_MS = 5 * 60_000
/** folders before the meetings in them, meetings before their notes and tasks (a note sent first finds no meeting) */
const PHASES = [['folder'], ['meeting'], ['note', 'task', 'time_entry']]
const PRIORITY_OUT: Record<number, string> = { 1: 'high', 2: 'medium', 3: 'low' }
const PRIORITY_IN: Record<string, number> = { high: 1, medium: 2, low: 3 }

/** who sees a meeting and whether it is there: named in a change only when changed here since the server last agreed (D-17) */
const RIGHTS = ['visibility', 'folderId', 'attendees', 'icalUid', 'recurrenceStartUtc', 'deleted'] as const
/** refusals that mean only these parts: what was sent beside them gets a try of its own */
const PART_REFUSED: Record<string, readonly string[]> = { content_only: RIGHTS, folder_not_writable: ['folderId', 'visibility'], only_owner_moves_meeting: ['folderId'], only_owner_changes_visibility: ['visibility'] }

const iso = (ms: unknown) => (ms == null ? null : new Date(Number(ms)).toISOString())
const ms = (s: string | null | undefined) => { if (!s) return null; const t = Date.parse(s); return Number.isNaN(t) ? null : t }
const num = (x: unknown) => (x == null ? null : Number(x))
const str = (x: unknown, max: number) => (x == null || x === '' ? null : String(x).slice(0, max))
const parseJson = <T>(s: unknown, fallback: T): T => { try { return JSON.parse(String(s)) as T } catch { return fallback } }
const wirePeople = (list: unknown) => (Array.isArray(list) ? list as Array<{ name?: unknown; email?: unknown } | null> : []).slice(0, 500).map((p) => ({ email: str(p?.email, 320), name: str(p?.name, 300) }))
/** whether a part differs from what was agreed. No folder here and none known is no change: this Mac may just not have it */
const changedHere = (key: string, here: unknown, agreed: unknown) => !same(here, agreed) && !(key === 'folderId' && here === null && agreed === undefined)
const errorCode = (e: unknown) => e instanceof TeamHttpError ? (e.status === 401 ? 'unauthorized' : e.status === 0 ? 'network' : e.code) : 'failed'

export type TeamSyncDeps = {
  store: Store
  /** the network; tests pass a fake. Only ever called once a person connected a server */
  fetch?: Fetch
  /** the session token under the system keychain; throws when there is none (never a plain-text fallback) */
  seal(plain: string): string
  open(sealed: string): string
  openExternal(url: string): unknown
  now?: () => number
  /** the name others see on a recording lease */
  holderName?: () => string
  /** local rows changed from the server: the lists read again */
  localChanged?(what: { meetings: boolean; tasks: boolean; time?: boolean }): void
  emit?(event: TeamEvent): void
  emitLeases?(leases: TeamLease[]): void
  /** the meeting's recording to upload (one file: the server keeps one per meeting) */
  audioFile?(meetingId: string): Promise<string | null>
}

export type TeamSync = ReturnType<typeof createTeamSync>

export function createTeamSync(d: TeamSyncDeps) {
  const db = d.store.db
  const fetcher = d.fetch ?? netFetch
  const now = d.now ?? Date.now
  let client: TeamClient | null = null
  let info: TeamServerInfo | null = null
  let orgs: TeamOrg[] = []
  let error: string | null = null
  let live = false
  let running: Promise<void> | null = null
  let signIn: { state: string; resolve: (r: { code: string } | { error: string }) => void } | null = null
  let loops: { gen: number; tick: ReturnType<typeof setInterval>; abort: AbortController | null; waits: Set<() => void> } | null = null
  let loopGen = 0
  let chat: ((ev: SseEvent) => void) | null = null
  let lastPull = 0
  let pullSoon: ReturnType<typeof setTimeout> | null = null

  // ---------- state ----------
  const state = () => db.prepare('SELECT * FROM sync_state WHERE id = 1').get() as Row | undefined
  function setState(patch: Record<string, string | number | null>) {
    db.prepare('INSERT OR IGNORE INTO sync_state (id) VALUES (1)').run()
    const keys = Object.keys(patch)
    db.prepare(`UPDATE sync_state SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = 1`).run(...keys.map((k) => patch[k]))
  }
  const me = () => (state()?.user_id == null ? null : String(state()!.user_id))
  /** bound: a session and an org, the only state in which anything is sent */
  const bound = () => { const s = state(); return client && s?.org_id != null && s.session_sealed != null ? client : null }

  function status(): TeamStatus {
    const s = state()
    const count = (q: string) => Number((db.prepare(`SELECT count(*) AS n FROM sync_queue WHERE ${q}`).get() as Row).n)
    return {
      connected: !!(s?.session_sealed && s.server_url), serverUrl: s?.server_url == null ? null : String(s.server_url), server: info,
      user: s?.user_id == null ? null : { id: String(s.user_id), email: String(s.user_email ?? ''), name: String(s.user_name ?? '') },
      orgs, orgId: s?.org_id == null ? null : String(s.org_id), syncing: !!running, signingIn: !!signIn, live,
      lastSyncedAt: num(s?.last_synced_at), pending: count('quarantined_reason IS NULL'), quarantined: count('quarantined_reason IS NOT NULL'), error,
    }
  }
  const emitStatus = () => d.emit?.({ type: 'status', status: status() })
  const fail = (code: string) => { error = code; emitStatus(); return status() }

  /** pulled or server records written here: the outbox triggers stay quiet (no echo) and it is all or nothing */
  function applying<T>(fn: () => T): T {
    db.exec('BEGIN')
    try {
      db.prepare('INSERT OR IGNORE INTO sync_state (id) VALUES (1)').run()
      db.prepare('UPDATE sync_state SET applying = 1 WHERE id = 1').run()
      const r = fn()
      db.prepare('UPDATE sync_state SET applying = 0 WHERE id = 1').run()
      db.exec('COMMIT')
      return r
    } catch (e) { db.exec('ROLLBACK'); throw e }
  }

  // ---------- local rows and their wire ids ----------
  const meetingRow = (id: string) => db.prepare('SELECT * FROM meetings WHERE id = ?').get(id) as Row | undefined
  const wireId = (m: Row) => String(m.canonical_server_id ?? m.id)
  /** the local meeting a server id names: a merged one by its canonical id first */
  const localMeeting = (serverId: string | null | undefined) =>
    !serverId ? undefined : (db.prepare('SELECT * FROM meetings WHERE canonical_server_id = ? ORDER BY started_at LIMIT 1').get(serverId) as Row | undefined) ?? meetingRow(serverId)
  /**
   * someone else's meeting (pulled, or merged into a teammate's canonical one): this Mac may change its title and, by the
   * person's own hand, its attendees, never its transcript, folder, visibility or existence. Unknown who this is: treated as someone else's
   */
  const notOwned = (m: Row) => m.canonical_server_id != null || (m.server_owner_id != null && m.server_owner_id !== me())
  const pending = (type: string, id: string) => !!db.prepare('SELECT 1 FROM sync_queue WHERE entity_type = ? AND entity_id = ? AND quarantined_reason IS NULL').get(type, id)
  const sharedFolderOf = (meetingId: string) => {
    const id = (db.prepare(`SELECT ${sharedFolder('?')} AS id`).get(meetingId) as Row).id
    return id == null ? null : String(id)
  }
  /** what this Mac and the server last agreed on for a meeting; a part that is missing is not known */
  const agreedOn = (m: Row): Row => {
    const a = parseJson<Row>(m.synced_fields ?? '{}', {})
    return 'attendees' in a ? { ...a, attendees: wirePeople(a.attendees) } : a
  }
  /** parts set to undefined are forgotten */
  const agree = (id: string, parts: Row) => {
    const m = meetingRow(id)
    if (m) db.prepare('UPDATE meetings SET synced_fields = ? WHERE id = ?').run(JSON.stringify({ ...agreedOn(m), ...parts }), id)
  }
  const partsOf = (data: Row, keys: readonly string[]) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]))
  /**
   * After a server record was written here: how the meeting stands now is agreed. What the owner changed here and the
   * server doesn't have yet stays open; true when there is such a part.
   */
  function agreeWith(w: WireMeeting, id: string, was: Row | undefined): boolean {
    db.prepare(`UPDATE meetings SET synced_fields = ${SYNCED_NOW}, attendees_edited = NULL WHERE id = ?`).run(id)
    if (!was || notOwned(was)) return false
    const here = agreedOn(meetingRow(id)!), before = agreedOn(was)
    if (before.folderRefused && here.folderId !== w.folderId) agree(id, { folderRefused: true })
    const theirs: Row = { visibility: w.visibility, folderId: w.folderId, deleted: w.deletedAt != null }
    // never known whether it was deleted there (agreeOnUpdate): that it is here is then no restore
    const open = Object.keys(theirs).filter((k) => changedHere(k, here[k], before[k]) && !same(here[k], theirs[k]) && !(k === 'deleted' && before.deleted === undefined && !here.deleted))
    if (open.length) agree(id, partsOf(theirs, open))
    return open.length > 0
  }
  type Unclear = { data: Row; server?: Row; meetingId?: string }
  const unclearRow = (id: string) => {
    const r = db.prepare("SELECT seq, payload_json FROM sync_queue WHERE entity_type = 'meeting' AND entity_id = ? AND quarantined_reason = ?").get(id, UNCLEAR) as Row | undefined
    return r && { seq: Number(r.seq), p: JSON.parse(String(r.payload_json)) as Unclear }
  }
  /**
   * A server record of a meeting with something unclear since the update (agreeOnUpdate): a part is settled when the server has
   * it as it was here, or the person decided it again since (sent). What differs stays set aside, with how the server has it.
   */
  function settleUnclear(m: Row, w: WireMeeting, sent: Row = {}) {
    const u = unclearRow(String(m.id))
    // signed out while this was on its way: nobody knows whose meeting it is
    if (!u || me() == null || Number(w.version) < Number(m.version ?? 0)) return
    const mine = notOwned(m) ? ['title', 'attendees'] : ['visibility', 'folderId', 'deleted']
    const theirs: Row = { title: w.title, attendees: parseJson(localPeople(w), []), visibility: w.visibility, folderId: w.folderId, deleted: w.deletedAt != null }
    const left = mine.filter((k) => k in u.p.data && !(k in sent) && !(k === 'attendees' ? same(wirePeople(u.p.data[k]), wirePeople(theirs[k])) : same(u.p.data[k], theirs[k])))
    if (mine.includes('folderId') && 'folderId' in u.p.data && !left.includes('folderId')) agree(String(m.id), { folderRefused: undefined })
    if (!left.length) db.prepare('DELETE FROM sync_queue WHERE seq = ?').run(u.seq)
    else db.prepare('UPDATE sync_queue SET payload_json = ? WHERE seq = ?').run(JSON.stringify({ ...u.p, data: partsOf(u.p.data, left), ...(notOwned(m) ? {} : { server: partsOf(theirs, left) }) }), u.seq)
  }

  function meetingData(m: Row): Record<string, unknown> {
    const id = String(m.id)
    return {
      visibility: 'shared', title: String(m.title).slice(0, 1000), startedAt: iso(m.started_at), endedAt: iso(m.ended_at),
      attendees: wirePeople(parseJson(m.attendees, [])),
      icalUid: str(m.ical_uid, 1000), recurrenceStartUtc: m.recurrence_start_utc == null ? null : String(m.recurrence_start_utc),
      folderId: sharedFolderOf(id), deleted: m.trashed_at != null,
      noteKind: m.note_kind === 'ideation' ? 'ideation' : 'meeting', ideationFramework: m.note_kind === 'ideation' && isIdeationFramework(m.ideation_framework) ? m.ideation_framework : null,
      transcript: (db.prepare('SELECT track, start_ms, end_ms, text, speaker FROM segments WHERE meeting_id = ? AND hidden = 0 ORDER BY start_ms, id').all(id) as Row[])
        .map((s) => ({ track: s.track, startMs: Number(s.start_ms), endMs: Number(s.end_ms), text: String(s.text), speaker: s.speaker ?? null })),
      timeline: (db.prepare('SELECT id, label, detail, kind, at_text FROM meeting_timeline WHERE meeting_id = ? ORDER BY position LIMIT 1000').all(id) as Row[])
        .map((t) => ({ id: String(t.id), label: String(t.label).slice(0, 500), detail: str(t.detail, 5000), kind: str(t.kind, 50), atText: str(t.at_text, 50) })),
    }
  }

  /**
   * What a queue row sends, built from the row as it is now. Private content never leaves: a meeting, note or task
   * that is not shared builds nothing, unless the server already has it, and then only the change that takes it
   * back (visibility private, or deleted). Of a meeting the server has, the parts in RIGHTS go only when they were
   * changed here: how they stand on this Mac may be old, or never have been the person's doing. Sharing names the folder
   * too while the server has refused the one shown here (folderRefused): it would open the meeting in the one before.
   */
  function build(type: string, entityId: string): Mutation | null {
    if (type === 'meeting') {
      const m = meetingRow(entityId)
      if (!m) return null
      const agreed = agreedOn(m)
      if (m.visibility !== 'shared') return m.version != null && !notOwned(m) ? { type: 'meeting', id: wireId(m), baseVersion: num(m.version), data: { visibility: 'private' } } : null
      if (notOwned(m)) {
        const here: Row = { title: String(m.title).slice(0, 1000), ...(m.attendees_edited == null ? {} : { attendees: wirePeople(parseJson(m.attendees_edited, [])) }) }
        const data = partsOf(here, Object.keys(here).filter((k) => changedHere(k, here[k], agreed[k])))
        return Object.keys(data).length ? { type: 'meeting', id: wireId(m), baseVersion: num(m.version), data } : null
      }
      const data = meetingData(m)
      if (m.version != null) for (const k of RIGHTS) if (!changedHere(k, data[k], agreed[k]) && !(k === 'folderId' && agreed.folderRefused && 'visibility' in data)) delete data[k]
      return { type: 'meeting', id: wireId(m), baseVersion: num(m.version), data }
    }
    if (type === 'note') {
      const [meetingId, kind] = entityId.split(':') as [string, 'mine' | 'summary']
      const m = meetingRow(meetingId), n = db.prepare('SELECT * FROM notes WHERE meeting_id = ?').get(meetingId) as Row | undefined
      if (!m || m.visibility !== 'shared' || !n || (kind !== 'mine' && kind !== 'summary')) return null
      const out = notesWithoutAnchors({ mine: String(n.mine ?? ''), enhanced: n.enhanced == null ? null : String(n.enhanced) })
      return { type: 'notes', meetingId: wireId(m), kind, baseVersion: num(kind === 'mine' ? n.mine_version : n.summary_version), markdown: (kind === 'mine' ? out.mine : out.enhanced ?? '').slice(0, 2_000_000) }
    }
    if (type === 'task') {
      const t = db.prepare('SELECT * FROM meeting_tasks WHERE id = ?').get(entityId) as Row | undefined
      // a line hidden while typing is no task yet
      if (!t || t.trashed_at != null) return null
      const m = t.meeting_id == null ? undefined : meetingRow(String(t.meeting_id))
      // a team task with no meeting here came from the server (a task proposed to this person)
      const team = m ? m.visibility === 'shared' : t.version != null
      const text = String(t.text).trim().slice(0, 5000)
      if (!team || !text) return t.version != null ? { type: 'task', id: entityId, baseVersion: num(t.version), data: { deleted: true } } : null
      return { type: 'task', id: entityId, baseVersion: num(t.version), data: {
        ...(m ? { meetingId: wireId(m) } : {}), text, ownerLabel: str(t.owner ?? t.email, 320), dueAt: iso(t.due_at), hasDueTime: Number(t.has_due_time) === 1,
        priority: PRIORITY_OUT[Number(t.priority)] ?? null, estimatedMinutes: t.estimated_minutes == null ? null : Math.max(0, Math.min(100_000, Math.round(Number(t.estimated_minutes)))),
        scheduledStart: iso(t.scheduled_start), scheduledEnd: iso(t.scheduled_end), scheduledTz: str(t.scheduled_tz, 100), googleEventId: str(t.google_event_id, 1000),
        done: Number(t.done) === 1, deleted: Number(t.deleted) === 1,
        subtasks: readSubtasks(t.subtasks_json), sourceQuote: str(t.source_quote, 1000), sourceSpeaker: str(t.source_speaker, 200),
        sourceTsMs: t.source_ts_ms == null ? null : Math.max(0, Math.round(Number(t.source_ts_ms))), urgency: isTaskUrgency(t.urgency) ? t.urgency : null, urgencyReason: str(t.urgency_reason, 300) } }
    }
    if (type === 'time_entry') {
      // personal on the server (only its owner reads it, RLS), so every entry goes, a private meeting's title as its label too
      const e = db.prepare('SELECT * FROM time_entries WHERE id = ?').get(entityId) as Row | undefined
      if (!e) return null
      const m = e.meeting_id == null ? undefined : meetingRow(String(e.meeting_id))
      return { type: 'time_entry', id: entityId, data: { taskId: str(e.task_id, 200), meetingId: m ? wireId(m) : str(e.meeting_id, 200), workspaceId: str(e.workspace_id, 200),
        label: String(e.label ?? '').slice(0, 1000), startedAt: iso(e.started_at), endedAt: iso(e.ended_at), source: e.source === 'meeting' ? 'meeting' : 'timer', note: str(e.note, 20_000) } }
    }
    if (type === 'folder') {
      const f = db.prepare('SELECT * FROM folders WHERE id = ?').get(entityId) as Row | undefined
      if (!f) return null
      if (Number(f.is_shared) !== 1) return { type: 'folder', id: entityId, data: { isShared: false } }
      return { type: 'folder', id: entityId, data: { name: String(f.name).slice(0, 200), icon: str(f.icon, 100), color: str(f.color, 50), isShared: true,
        audioSyncEnabled: Number(f.audio_sync_enabled) === 1, audioRetentionDays: Number(f.audio_retention_days ?? 30) } }
    }
    return null
  }

  // ---------- conflict copies ----------
  /** a note of its own holding what this Mac had, so nothing is ever silently overwritten; once per server conflict note */
  function saveConflictCopy(o: { title: string; markdown: string; sourceId: string }): string | null {
    const had = db.prepare("SELECT id FROM meetings WHERE source = 'team-conflict' AND source_id = ?").get(o.sourceId) as Row | undefined
    if (had) return null
    const id = randomUUID(), at = now()
    db.prepare("INSERT INTO meetings (id, title, started_at, ended_at, attendees, state, kind, title_source, source, source_id, updated_at) VALUES (?, ?, ?, NULL, '[]', 'prepared', 'note', 'user', 'team-conflict', ?, ?)")
      .run(id, o.title.slice(0, 300), at, o.sourceId, at)
    db.prepare('INSERT INTO notes (meeting_id, mine) VALUES (?, ?)').run(id, o.markdown)
    indexNoteWords(db, id)
    d.emit?.({ type: 'conflict', noteId: id, title: o.title })
    return id
  }
  const conflictTitle = (what: string) => `${what} (conflict copy)`

  // ---------- applying server records ----------
  const mapAssignment = (t: WireTask) => {
    const mine = me()
    // who this is unknown: no task reads as proposed to them
    if (!t.assigneeUserId || !mine || t.assigneeUserId !== mine) return { status: 'none', by: null }
    return { status: t.assignmentStatus, by: t.creatorUserId !== t.assigneeUserId ? t.creatorUserId : null }
  }

  /** a server that stores what a note is for: written only when the record says (an older server's silence changes nothing) */
  const writeNoteKind = (id: string, w: WireMeeting) => {
    if (!('noteKind' in w) || !isNoteKind(w.noteKind)) return
    db.prepare('UPDATE meetings SET note_kind = ?, ideation_framework = ? WHERE id = ?')
      .run(w.noteKind, w.noteKind === 'ideation' && isIdeationFramework(w.ideationFramework) ? w.ideationFramework : null, id)
  }
  /** the same for a task's steps, provenance and urgency: each only when its key is in the record, checked first */
  const writeTaskStructure = (id: string, t: WireTask) => {
    const sets: string[] = [], vals: Array<string | number | null> = []
    const put = (key: keyof WireTask, col: string, value: string | number | null | undefined) => { if (key in t && value !== undefined) { sets.push(`${col} = ?`); vals.push(value) } }
    const subtasks = cleanSubtasks(t.subtasks, randomUUID)
    put('subtasks', 'subtasks_json', t.subtasks === null ? null : subtasks && (subtasks.length ? JSON.stringify(subtasks) : null))
    const text = (v: unknown, max: number) => (v === null ? null : typeof v === 'string' ? (v.trim() ? v.trim().slice(0, max) : null) : undefined)
    put('sourceQuote', 'source_quote', text(t.sourceQuote, 1000))
    put('sourceSpeaker', 'source_speaker', text(t.sourceSpeaker, 200))
    put('sourceTsMs', 'source_ts_ms', t.sourceTsMs === null ? null : typeof t.sourceTsMs === 'number' && Number.isFinite(t.sourceTsMs) && t.sourceTsMs >= 0 ? Math.round(t.sourceTsMs) : undefined)
    put('urgency', 'urgency', t.urgency === null ? null : isTaskUrgency(t.urgency) ? t.urgency : undefined)
    put('urgencyReason', 'urgency_reason', text(t.urgencyReason, 300))
    if (sets.length) db.prepare(`UPDATE meeting_tasks SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id)
  }

  const localPeople = (w: WireMeeting) => JSON.stringify((w.attendees ?? []).map((a) => ({ name: a.name ?? a.email ?? '', email: a.email ?? null })))
  function writeMeeting(w: WireMeeting, local: Row | undefined): string {
    const attendees = localPeople(w)
    if (local) {
      // its visibility here is this Mac's to choose: a server record never makes a private meeting shared
      db.prepare('UPDATE meetings SET title = ?, ended_at = ?, attendees = ?, ical_uid = ?, recurrence_start_utc = ?, version = ?, server_owner_id = COALESCE(?, server_owner_id), updated_at = ? WHERE id = ?')
        .run(w.title, ms(w.endedAt), attendees, w.icalUid ?? null, w.recurrenceStartUtc ?? null, w.version, w.ownerUserId ?? null, now(), String(local.id))
      writeNoteKind(String(local.id), w)
      return String(local.id)
    }
    db.prepare("INSERT INTO meetings (id, title, started_at, ended_at, attendees, state, kind, title_source, visibility, ical_uid, recurrence_start_utc, version, server_owner_id, updated_at) VALUES (?, ?, ?, ?, ?, 'done', 'meeting', 'user', ?, ?, ?, ?, ?, ?)")
      .run(w.id, w.title, ms(w.startedAt) ?? now(), ms(w.endedAt), attendees, w.visibility === 'shared' ? 'shared' : 'private', w.icalUid ?? null, w.recurrenceStartUtc ?? null, w.version, w.ownerUserId ?? null, now())
    writeNoteKind(w.id, w)
    if (Array.isArray(w.transcript)) {
      const add = db.prepare('INSERT INTO segments (meeting_id, track, start_ms, end_ms, text, speaker) VALUES (?, ?, ?, ?, ?, ?)')
      for (const s of w.transcript as Row[]) if (s && typeof s.text === 'string') add.run(w.id, s.track === 'me' ? 'me' : 'them', Number(s.startMs) || 0, Number(s.endMs) || 0, s.text, typeof s.speaker === 'string' ? s.speaker : null)
    }
    return w.id
  }

  function applyMeeting(w: WireMeeting, deleted: boolean): boolean {
    // ids become primary keys and folder names here: only ones this app could have made
    if (!isId(w.id)) return false
    const local = localMeeting(w.id)
    if (local && pending('meeting', String(local.id))) return false
    if (local) settleUnclear(local, w)
    if (deleted) {
      if (!local || local.visibility !== 'shared' || local.trashed_at != null) return false
      // perhaps brought back here by hand before the update: then nothing takes it away by itself
      if (unclearRow(String(local.id))?.p.data.deleted === false) return false
      db.prepare('UPDATE meetings SET trashed_at = ? WHERE id = ?').run(now(), String(local.id))
      agree(String(local.id), { deleted: true })
      return true
    }
    if (local && local.version != null && Number(local.version) >= w.version) return false
    const id = writeMeeting(w, local)
    // taken out here and not sent yet (it is private), or the server never took the folder shown here: not put back
    const agreed = local && !notOwned(local) ? agreedOn(local) : {}, takenOut = !!agreed.folderRefused || agreed.folderId === w.folderId
    if (w.folderId && !takenOut && db.prepare('SELECT 1 FROM folders WHERE id = ?').get(w.folderId)) db.prepare('INSERT OR IGNORE INTO folder_meetings (folder_id, meeting_id, added_at) VALUES (?, ?, ?)').run(w.folderId, id, now())
    agreeWith(w, id, local)
    return true
  }

  function applyNote(n: WireNote): boolean {
    const local = localMeeting(n.meetingId)
    if (n.kind === 'conflict') return !!saveConflictCopy({ title: conflictTitle(local ? String(local.title) : 'Synced note'), markdown: n.markdown, sourceId: n.id })
    if (!local || (n.kind === 'mine' && me() && n.userId !== me())) return false
    const id = String(local.id), col = n.kind === 'mine' ? 'mine' : 'enhanced', vcol = n.kind === 'mine' ? 'mine_version' : 'summary_version'
    if (pending('note', `${id}:${n.kind}`)) return false
    const cur = db.prepare(`SELECT ${vcol} AS v FROM notes WHERE meeting_id = ?`).get(id) as Row | undefined
    if (cur?.v != null && Number(cur.v) >= n.version) return false
    // text here the server never had (no version) that differs: kept as a copy before the server's replaces it
    const had = cur ? db.prepare(`SELECT ${col} AS t FROM notes WHERE meeting_id = ?`).get(id) as Row : undefined
    if (cur?.v == null && had?.t != null && String(had.t).trim() !== '' && String(had.t) !== n.markdown) {
      saveConflictCopy({ title: conflictTitle(`${String(local.title)} — ${n.kind === 'mine' ? 'My notes' : 'Summary'}`), markdown: String(had.t), sourceId: `local:${id}:${n.kind}:${n.id}:${n.version}` })
    }
    if (cur) db.prepare(`UPDATE notes SET ${col} = ?, ${vcol} = ? WHERE meeting_id = ?`).run(n.markdown, n.version, id)
    else db.prepare(`INSERT INTO notes (meeting_id, ${col}, ${vcol}) VALUES (?, ?, ?)`).run(id, n.markdown, n.version)
    indexNoteWords(db, id)
    return true
  }

  function applyTask(t: WireTask, deleted: boolean): boolean {
    if (!isId(t.id) || pending('task', t.id)) return false
    const local = db.prepare('SELECT version FROM meeting_tasks WHERE id = ?').get(t.id) as Row | undefined
    if (local?.version != null && Number(local.version) >= t.version) return false
    const meetingId = t.meetingId ? (localMeeting(t.meetingId)?.id as string | undefined) ?? null : null
    const a = mapAssignment(t), label = t.ownerLabel ?? null, isEmail = !!label?.includes('@'), at = now()
    const done = t.done ? 1 : 0, gone = deleted || t.deletedAt ? 1 : 0
    if (!local) {
      if (gone) return false
      db.prepare(`INSERT INTO meeting_tasks (id, meeting_id, text, owner, email, kind, done, source, position, announced, created_at, updated_at, due_at, has_due_time, priority,
        estimated_minutes, scheduled_start, scheduled_end, scheduled_tz, google_event_id, completed_at, version, assignment_status, assigned_by)
        VALUES (?, ?, ?, ?, ?, 'action', ?, 'manual', 0, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(t.id, meetingId, t.text, isEmail ? null : label, isEmail ? label : null, done, at, at, ms(t.dueAt), t.hasDueTime ? 1 : 0, PRIORITY_IN[t.priority ?? ''] ?? 0,
          t.estimatedMinutes, ms(t.scheduledStart), ms(t.scheduledEnd), t.scheduledTz, t.googleEventId, done ? at : null, t.version, a.status, a.by)
      writeTaskStructure(t.id, t)
      return true
    }
    db.prepare(`UPDATE meeting_tasks SET meeting_id = COALESCE(?, meeting_id), text = ?, owner = ?, email = ?, done = ?, deleted = ?, updated_at = ?, due_at = ?, has_due_time = ?, priority = ?,
      estimated_minutes = ?, scheduled_start = ?, scheduled_end = ?, scheduled_tz = ?, google_event_id = ?, completed_at = CASE WHEN ? = 1 THEN COALESCE(completed_at, ?) ELSE NULL END,
      version = ?, assignment_status = ?, assigned_by = ? WHERE id = ?`)
      .run(meetingId, t.text, isEmail ? null : label, isEmail ? label : null, done, gone, at, ms(t.dueAt), t.hasDueTime ? 1 : 0, PRIORITY_IN[t.priority ?? ''] ?? 0,
        t.estimatedMinutes, ms(t.scheduledStart), ms(t.scheduledEnd), t.scheduledTz, t.googleEventId, done, at, t.version, a.status, a.by, t.id)
    writeTaskStructure(t.id, t)
    return true
  }

  function applyFolder(f: WireFolder, deleted: boolean): boolean {
    if (!isId(f.id) || pending('folder', f.id)) return false
    if (deleted || f.deletedAt) return db.prepare('DELETE FROM folders WHERE id = ? AND is_shared = 1').run(f.id).changes > 0
    db.prepare(`INSERT INTO folders (id, name, created_at, icon, color, position, is_shared, audio_sync_enabled, audio_retention_days)
      VALUES (?, ?, ?, ?, ?, (SELECT MAX(position) + 1 FROM folders), ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, icon = excluded.icon, color = excluded.color, is_shared = excluded.is_shared,
        audio_sync_enabled = excluded.audio_sync_enabled, audio_retention_days = excluded.audio_retention_days`)
      .run(f.id, f.name, now(), f.icon ?? 'folder', f.color ?? 'default', f.isShared ? 1 : 0, f.audioSyncEnabled ? 1 : 0, f.audioRetentionDays)
    return true
  }

  function applyTimeline(t: { id: string; meetingId: string; label: string; detail: string | null; kind: string | null; atText: string | null }): boolean {
    const local = localMeeting(t.meetingId)
    if (!local || !isId(t.id)) return false
    db.prepare(`INSERT INTO meeting_timeline (id, meeting_id, label, detail, kind, at_text, position, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT(id) DO UPDATE SET label = excluded.label, detail = excluded.detail, kind = excluded.kind, at_text = excluded.at_text`)
      .run(t.id, String(local.id), t.label, t.detail, t.kind ?? 'event', t.atText, now())
    return true
  }

  /** another device's time entry (or this Mac's, back); one that would be a second running timer or a second entry for a meeting is left out */
  function applyTimeEntry(e: WireTimeEntry, deleted: boolean): boolean {
    if (!isId(e.id) || pending('time_entry', e.id)) return false
    if (deleted || e.deletedAt) return Number(db.prepare('DELETE FROM time_entries WHERE id = ?').run(e.id).changes) > 0
    const started = ms(e.startedAt)
    if (started == null) return false
    const meetingId = e.meetingId ? String(localMeeting(e.meetingId)?.id ?? e.meetingId) : null, at = now()
    try {
      db.prepare(`INSERT INTO time_entries (id, task_id, meeting_id, workspace_id, label, started_at, ended_at, source, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET task_id = excluded.task_id, meeting_id = excluded.meeting_id, workspace_id = excluded.workspace_id, label = excluded.label,
          started_at = excluded.started_at, ended_at = excluded.ended_at, source = excluded.source, note = excluded.note, updated_at = excluded.updated_at`)
        .run(e.id, e.taskId ?? null, meetingId, e.workspaceId ?? null, e.label || null, started, ms(e.endedAt), e.source === 'meeting' ? 'meeting' : 'timer', e.note ?? null, at, at)
    } catch { return false } // a unique index (time_entries_running, time_entries_meeting): only this statement is undone, never the page
    return true
  }

  /** one pulled change */
  function applyChange(c: SyncChange): 'meeting' | 'task' | 'time' | null {
    switch (c.entity) {
      case 'meeting': return applyMeeting(c.data as WireMeeting, c.deleted) ? 'meeting' : null
      case 'note': return applyNote(c.data as WireNote) ? 'meeting' : null
      case 'task': return applyTask(c.data as WireTask, c.deleted) ? 'task' : null
      case 'folder': return applyFolder(c.data as WireFolder, c.deleted) ? 'meeting' : null
      case 'timeline': return c.deleted ? null : applyTimeline(c.data as Parameters<typeof applyTimeline>[0]) ? 'meeting' : null
      case 'time_entry': return applyTimeEntry(c.data as WireTimeEntry, c.deleted) ? 'time' : null
      default: return null
    }
  }

  // ---------- push ----------
  function freeze(row: QueueRow): QueueRow | null {
    const m = build(row.entity_type, row.entity_id)
    if (!m) { db.prepare('DELETE FROM sync_queue WHERE seq = ?').run(row.seq); return null }
    const mutationId = randomUUID(), payload = JSON.stringify(m), base = 'baseVersion' in m ? m.baseVersion : null
    db.prepare('UPDATE sync_queue SET mutation_id = ?, payload_json = ?, base_version = ? WHERE seq = ?').run(mutationId, payload, base, row.seq)
    return { ...row, mutation_id: mutationId, payload_json: payload, base_version: base }
  }

  const reopen = (type: string, id: string) => db.prepare(`INSERT INTO sync_queue (entity_type, entity_id, created_at) SELECT ?, ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM sync_queue WHERE entity_type = ? AND entity_id = ? AND payload_json IS NULL)`).run(type, id, now(), type, id)
  const isTeamTask = (t: Row | undefined) => {
    if (!t) return false
    const m = t.meeting_id == null ? undefined : meetingRow(String(t.meeting_id))
    return m ? m.visibility === 'shared' : t.version != null
  }
  /**
   * A frozen row is checked against the live row before it goes: content of something made private since never
   * leaves. Never tried: dropped. Tried before (the server may have it): the same mutationId now carries only the
   * take-back, and settle() sends another if the server's answer still shows it shared.
   */
  function revalidate(row: QueueRow): QueueRow | null {
    const p = JSON.parse(row.payload_json!) as Mutation
    const drop = () => { db.prepare('DELETE FROM sync_queue WHERE seq = ?').run(row.seq); return null }
    const strip = (data: Record<string, unknown>) => {
      const payload = JSON.stringify({ ...p, data })
      db.prepare('UPDATE sync_queue SET payload_json = ? WHERE seq = ?').run(payload, row.seq)
      return { ...row, payload_json: payload }
    }
    if (p.type === 'meeting' && 'title' in p.data) {
      const m = meetingRow(row.entity_id)
      if (m?.visibility === 'shared') return row
      return row.attempts === 0 || !m ? drop() : strip({ visibility: 'private' })
    }
    if (p.type === 'notes') return meetingRow(row.entity_id.split(':')[0])?.visibility === 'shared' ? row : drop()
    if (p.type === 'task' && p.data.deleted !== true) {
      const t = db.prepare('SELECT * FROM meeting_tasks WHERE id = ?').get(row.entity_id) as Row | undefined
      if (isTeamTask(t)) return row
      return row.attempts === 0 || !t ? drop() : strip({ deleted: true })
    }
    return row
  }

  function nextBatch(types: string[]): QueueRow[] {
    const inList = types.map(() => '?').join(', ')
    const frozen = db.prepare(`SELECT * FROM sync_queue WHERE entity_type IN (${inList}) AND payload_json IS NOT NULL AND quarantined_reason IS NULL ORDER BY seq LIMIT ?`)
      .all(...types, BATCH) as QueueRow[]
    // an entity already on its way waits for that answer before its next change is built
    const open = db.prepare(`SELECT * FROM sync_queue q WHERE q.entity_type IN (${inList}) AND q.payload_json IS NULL AND NOT EXISTS (SELECT 1 FROM sync_queue f
      WHERE f.entity_type = q.entity_type AND f.entity_id = q.entity_id AND f.payload_json IS NOT NULL AND f.quarantined_reason IS NULL) ORDER BY q.seq LIMIT ?`)
      .all(...types, BATCH - frozen.length) as QueueRow[]
    db.exec('BEGIN')
    try {
      const checked = frozen.map(revalidate).filter((r): r is QueueRow => !!r)
      const built = open.map(freeze).filter((r): r is QueueRow => !!r)
      db.exec('COMMIT')
      return [...checked, ...built]
    } catch (e) { db.exec('ROLLBACK'); throw e }
  }

  function backoff(rows: QueueRow[]) {
    const set = db.prepare('UPDATE sync_queue SET attempts = attempts + 1, next_retry_at = ? WHERE seq = ?')
    for (const r of rows) set.run(now() + Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(r.attempts + 1, 16)) * (0.75 + Math.random() * 0.5), r.seq)
  }
  const quarantine = (rows: QueueRow[], reason: string) => { for (const r of rows) db.prepare('UPDATE sync_queue SET quarantined_reason = ? WHERE seq = ?').run(reason.slice(0, 200), r.seq) }

  /** false: stopped on an error worth retrying later (backoff set). Throws when signed out or no longer in the org */
  async function send(c: TeamClient, rows: QueueRow[]): Promise<boolean> {
    let res: { results: MutationResult[] }
    try {
      res = await c.push(rows.map((r) => ({ ...JSON.parse(r.payload_json!), mutationId: r.mutation_id! })))
    } catch (e) {
      if (!(e instanceof TeamHttpError)) throw e
      // signed out, or no longer in the org: these wait (backoff) instead of trying every tick
      if (e.status === 401 || e.status === 403) { backoff(rows); throw e }
      if (e.status === 400 || e.status === 413 || e.status === 422) {
        // one bad mutation fails the whole batch: alone, each says which
        if (rows.length > 1) { for (const r of rows) if (!(await send(c, [r]))) return false; return true }
        quarantine(rows, `invalid:${e.code}`)
        return true
      }
      backoff(rows)
      error = errorCode(e)
      return false
    }
    const results = new Map(res.results.map((r) => [r.mutationId, r]))
    let meetings = false, tasks = false
    for (const row of rows) {
      const r = results.get(row.mutation_id!)
      if (!r) continue
      const what = applying(() => settle(row, r))
      meetings ||= what === 'meeting'
      tasks ||= what === 'task'
    }
    if (meetings || tasks) d.localChanged?.({ meetings, tasks })
    return true
  }

  /** a server's answer to one mutation, in one transaction with the queue row it settles */
  function settle(row: QueueRow, r: MutationResult): 'meeting' | 'task' | null {
    const done = () => db.prepare('DELETE FROM sync_queue WHERE seq = ?').run(row.seq)
    const dropOpen = () => db.prepare('DELETE FROM sync_queue WHERE entity_type = ? AND entity_id = ? AND payload_json IS NULL').run(row.entity_type, row.entity_id)
    const sent = JSON.parse(row.payload_json!) as Mutation
    if (r.status === 'rejected' || r.status === 'forbidden') {
      quarantine([row], `${r.status}:${r.reason}`)
      const refused = sent.type === 'meeting' && sent.baseVersion != null ? partsOf(sent.data, PART_REFUSED[r.reason] ?? []) : {}
      // asked and answered: later changes don't ask again, and the rest goes without it
      if (Object.keys(refused).length) { agree(row.entity_id, { ...refused, ...('folderId' in refused ? { folderRefused: true } : {}) }); reopen('meeting', row.entity_id) }
      return null
    }
    if (r.status === 'ok') {
      done()
      const rec = r.record as { version?: number; kind?: string; visibility?: string; ownerUserId?: string } & Partial<WireTask>
      if (sent.type === 'meeting') {
        // a server that counts from the start again had lost the meeting (an older backup) and made it anew from this part: all of it goes
        const lost = sent.baseVersion != null && rec.version != null && rec.version <= sent.baseVersion && 'title' in sent.data && !('visibility' in sent.data && 'attendees' in sent.data)
        const m = meetingRow(row.entity_id)
        if (lost && m && !notOwned(m)) {
          db.prepare('UPDATE meetings SET synced_fields = NULL WHERE id = ?').run(row.entity_id)
          reopen('meeting', row.entity_id)
        } else {
          if (m) settleUnclear(m, rec as unknown as WireMeeting, sent.data)
          agree(row.entity_id, { ...partsOf(sent.data, ['title', ...RIGHTS]), ...('folderId' in sent.data ? { folderRefused: undefined } : {}) })
        }
        db.prepare('UPDATE meetings SET version = ?, server_owner_id = COALESCE(?, server_owner_id) WHERE id = ?').run(rec.version ?? null, rec.ownerUserId ?? null, row.entity_id)
        // made private while this was on its way: the server still shows it shared, so it is taken back
        if (rec.visibility === 'shared' && meetingRow(row.entity_id)?.visibility === 'private') reopen('meeting', row.entity_id)
      }
      else if (row.entity_type === 'note') {
        const [meetingId, kind] = row.entity_id.split(':')
        db.prepare(`UPDATE notes SET ${kind === 'mine' ? 'mine_version' : 'summary_version'} = ? WHERE meeting_id = ?`).run(rec.version ?? null, meetingId)
      } else if (row.entity_type === 'task' && rec.version != null) {
        // the server works out who a task is for (owner_label): its answer says
        const a = rec.id ? mapAssignment(rec as WireTask) : { status: 'none', by: null }
        db.prepare('UPDATE meeting_tasks SET version = ?, assignment_status = ?, assigned_by = ? WHERE id = ?').run(rec.version, a.status, a.by, row.entity_id)
        const t = db.prepare('SELECT * FROM meeting_tasks WHERE id = ?').get(row.entity_id) as Row | undefined
        if (t && !rec.deletedAt && !isTeamTask(t)) reopen('task', row.entity_id)
      }
      return null
    }
    if (r.status === 'merged') {
      // one meeting per calendar occurrence: this one is a copy of canonicalId. The local id stays (its folder on disk,
      // its rows); the wire uses the canonical id from now on, both ways
      done()
      const m = meetingRow(row.entity_id)
      if (!m) return null
      const old = wireId(m)
      db.prepare('UPDATE meetings SET canonical_server_id = ?, version = ?, server_owner_id = ? WHERE id = ?').run(r.canonicalId, r.serverRecord.version, r.serverRecord.ownerUserId ?? null, row.entity_id)
      for (const q of db.prepare("SELECT seq, payload_json FROM sync_queue WHERE entity_type IN ('note', 'task', 'time_entry') AND payload_json IS NOT NULL").all() as Row[]) {
        const p = JSON.parse(String(q.payload_json)) as { meetingId?: string; data?: { meetingId?: string } }
        if (p.meetingId !== old && p.data?.meetingId !== old) continue
        if (p.meetingId === old) p.meetingId = r.canonicalId
        if (p.data?.meetingId === old) p.data.meetingId = r.canonicalId
        db.prepare('UPDATE sync_queue SET payload_json = ? WHERE seq = ?').run(JSON.stringify(p), Number(q.seq))
      }
      if (r.conflictNoteId) saveConflictCopy({ title: conflictTitle(String(m.title)), markdown: meetingCopy(m), sourceId: r.conflictNoteId })
      // its list is the one that counts: a person added here later is added to that one
      if (Array.isArray(r.serverRecord.attendees)) db.prepare('UPDATE meetings SET attendees = ? WHERE id = ?').run(localPeople(r.serverRecord), row.entity_id)
      // the title here stays, and replaces the teammate's only once it is changed again
      if (sent.type === 'meeting') agree(row.entity_id, partsOf(sent.data, ['title']))
      return 'meeting'
    }
    if (r.status !== 'conflict') return null
    // conflict: the server's version stands here, and what this Mac has now (newer than what was sent, if edited since) is kept as a copy
    done()
    const sourceId = r.conflictNoteId ?? `conflict:${row.mutation_id}`
    if (row.entity_type === 'meeting') {
      const m = meetingRow(row.entity_id), server = r.serverRecord as WireMeeting | null
      if (!m) return null
      saveConflictCopy({ title: conflictTitle(String(m.title)), markdown: meetingCopy(m), sourceId })
      if (server) {
        dropOpen()
        writeMeeting(server, m)
        settleUnclear(m, server, partsOf(sent.type === 'meeting' ? sent.data : {}, ['title']))
        if (agreeWith(server, row.entity_id, m) || (m.visibility !== 'shared' && server.visibility === 'shared')) reopen('meeting', row.entity_id)
      }
      return 'meeting'
    }
    if (row.entity_type === 'note' && sent.type === 'notes') {
      const [meetingId, kind] = row.entity_id.split(':')
      const m = meetingRow(meetingId), n = db.prepare('SELECT * FROM notes WHERE meeting_id = ?').get(meetingId) as Row | undefined
      const server = r.serverRecord as WireNote | null
      const mine = kind === 'mine' ? String(n?.mine ?? sent.markdown) : String(n?.enhanced ?? sent.markdown)
      saveConflictCopy({ title: conflictTitle(`${m ? String(m.title) : 'Note'} — ${kind === 'mine' ? 'My notes' : 'Summary'}`), markdown: mine, sourceId })
      if (server && m) {
        dropOpen()
        db.prepare(`UPDATE notes SET ${kind === 'mine' ? 'mine' : 'enhanced'} = ?, ${kind === 'mine' ? 'mine_version' : 'summary_version'} = ? WHERE meeting_id = ?`).run(server.markdown, server.version, meetingId)
        indexNoteWords(db, meetingId)
      }
      return 'meeting'
    }
    if (row.entity_type === 'task') {
      const t = db.prepare('SELECT text, done, owner, due_at FROM meeting_tasks WHERE id = ?').get(row.entity_id) as Row | undefined
      const server = r.serverRecord as WireTask | null
      if (t) saveConflictCopy({ title: conflictTitle(`Task: ${String(t.text).slice(0, 80)}`), sourceId,
        markdown: `> Sync conflict: this task was changed here and on the team server. The server's version is in your tasks; this Mac's is kept below.\n\n- [${Number(t.done) ? 'x' : ' '}] ${String(t.text)}${t.owner ? ` (${String(t.owner)})` : ''}${t.due_at ? ` — due ${iso(t.due_at)}` : ''}` })
      if (server) {
        dropOpen()
        db.prepare('UPDATE meeting_tasks SET version = NULL WHERE id = ?').run(row.entity_id)
        applyTask(server, !!server.deletedAt)
      }
      return 'task'
    }
    return null
  }
  function meetingCopy(m: Row): string {
    const people = parseJson<Array<{ name?: string; email?: string | null }>>(m.attendees, []).map((p) => p.email ? `${p.name || p.email} <${p.email}>` : p.name).filter(Boolean)
    const n = db.prepare('SELECT mine, enhanced FROM notes WHERE meeting_id = ?').get(String(m.id)) as Row | undefined
    return [`> Sync conflict: "${String(m.title)}" was changed here and on the team server. The server's version is in the meeting; this Mac's is kept here.`, '',
      `**Title:** ${String(m.title)}`, `**Started:** ${iso(m.started_at)}`, ...(people.length ? [`**Attendees:** ${people.join(', ')}`] : []),
      ...(n?.mine ? ['', '## My notes', '', String(n.mine)] : []), ...(n?.enhanced ? ['', '## Summary', '', String(n.enhanced)] : [])].join('\n')
  }

  async function push(c: TeamClient): Promise<boolean> {
    // a batch waiting out its backoff holds everything after it, so a note never goes before its meeting
    const waiting = db.prepare('SELECT 1 FROM sync_queue WHERE quarantined_reason IS NULL AND next_retry_at > ? LIMIT 1').get(now())
    if (waiting) return false
    for (const types of PHASES) {
      for (let round = 0; round < 100; round++) {
        const rows = nextBatch(types)
        if (!rows.length) break
        if (!(await send(c, rows))) return false
      }
    }
    return true
  }

  // ---------- pull ----------
  async function pull(c: TeamClient) {
    let meetings = false, tasks = false, time = false
    for (let page = 0; page < 1000; page++) {
      const s = state()
      const res = await c.pull(Number(s?.cursor ?? 0))
      if (s?.epoch != null && res.epoch !== String(s.epoch)) {
        // the server's history was reset (a restore): read everything again from the start; local rows and the outbox stay
        setState({ cursor: 0, epoch: res.epoch })
        continue
      }
      applying(() => {
        for (const ch of res.changes) {
          const what = applyChange(ch)
          meetings ||= what === 'meeting'
          tasks ||= what === 'task'
          time ||= what === 'time'
        }
        setState({ cursor: res.cursor, epoch: res.epoch })
      })
      if (!res.more) break
    }
    lastPull = now()
    if (meetings || tasks || time) d.localChanged?.({ meetings, tasks, time })
  }

  /** push, then pull; never anything without a session and an org */
  function syncNow(): Promise<TeamStatus> {
    const c = bound()
    if (!c) return Promise.resolve(status())
    if (!running) {
      running = (async () => {
        emitStatus()
        try {
          if (!info) info = await c.info().catch(() => null)
          const pushed = await push(c)
          await pull(c)
          if (pushed) error = null
          setState({ last_synced_at: now() })
        } catch (e) {
          error = errorCode(e)
          if (!(e instanceof TeamHttpError)) console.warn('TEAM sync failed', e instanceof Error ? e.message : e)
          if (error === 'unauthorized') stopLoops()
        }
      })().finally(() => { running = null; emitStatus() })
    }
    return running.then(status)
  }

  // ---------- live events ----------
  function wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const l = loops
      if (!l) { resolve(); return }
      const done = () => { clearTimeout(t); l.waits.delete(done); resolve() }
      const t = setTimeout(done, ms)
      l.waits.add(done)
    })
  }

  async function onEvent(ev: SseEvent) {
    const data = parseJson<unknown>(ev.data, null)
    if (ev.event === 'task.updated' || ev.event === 'task.proposed') {
      const t = data as WireTask | null
      if (!t?.id) return
      const changed = applying(() => applyTask(t, !!t.deletedAt))
      if (changed) d.localChanged?.({ meetings: false, tasks: true })
      d.emit?.({ type: ev.event, taskId: t.id, task: (d.store.task(t.id) as MeetingTask | undefined) ?? null })
    } else if (ev.event === 'lease.updated') leases.onEvent(data)
    else if (ev.event === 'meeting.ready' || ev.event === 'meeting.updated') {
      const id = (data as { id?: unknown } | null)?.id
      if (typeof id !== 'string') return
      if (pullSoon) clearTimeout(pullSoon)
      pullSoon = setTimeout(() => { pullSoon = null; void syncNow().then(() => d.emit?.({ type: 'meeting.updated', meetingId: String(localMeeting(id)?.id ?? id) })) }, 500)
    }
  }

  async function runEvents(gen: number) {
    let delay = 1000
    while (loops && loops.gen === gen) {
      const c = bound()
      if (!c) break
      const abort = new AbortController()
      loops.abort = abort
      try {
        for await (const ev of c.events(abort.signal, { chat: !!chat })) {
          if (!live) { live = true; emitStatus() }
          delay = 1000
          if (ev.event === 'ready' || ev.event.startsWith('chat.')) chat?.(ev)
          await onEvent(ev).catch((e) => console.warn('TEAM event failed', e instanceof Error ? e.message : e))
        }
      } catch (e) {
        if (errorCode(e) === 'unauthorized') { error = 'unauthorized'; stopLoops(); emitStatus(); break }
      }
      if (live) { live = false; emitStatus() }
      if (!loops || loops.gen !== gen) break
      // chatStream ended it, to open it again the other way
      if (abort.signal.aborted) continue
      await wait(delay * (0.75 + Math.random() * 0.5))
      delay = Math.min(delay * 2, 30_000)
    }
  }

  function startLoops() {
    stopLoops()
    const gen = ++loopGen
    const tick = setInterval(() => {
      const due = db.prepare('SELECT 1 FROM sync_queue WHERE quarantined_reason IS NULL AND (next_retry_at IS NULL OR next_retry_at <= ?) LIMIT 1').get(now())
      if (due || now() - lastPull >= PULL_EVERY_MS) void syncNow()
    }, TICK_MS)
    tick.unref?.()
    loops = { gen, tick, abort: null, waits: new Set() }
    void runEvents(gen)
  }
  function stopLoops() {
    if (!loops) return
    clearInterval(loops.tick)
    loops.abort?.abort()
    for (const w of [...loops.waits]) w()
    loops = null
    if (pullSoon) { clearTimeout(pullSoon); pullSoon = null }
    if (live) { live = false }
  }

  const leases = createLeases({ client: () => bound(), holderName: () => d.holderName?.() ?? (state()?.user_name ? String(state()!.user_name) : 'Someone'), now,
    onChange: (l) => d.emitLeases?.(l) })

  /**
   * A meeting's calendar occurrence as the team keys it (iCal UID and its start in UTC): what sharing writes on the
   * meeting and what a recording lease holds. A Google event (google:<calendar>/<event>, cachedEvents) gives its iCalUID;
   * any other event only its own id, which no teammate's calendar shares. null: no calendar event.
   */
  function occurrenceOf(m: Row): { icalUid: string; start: string | null } | null {
    if (m.ical_uid != null) return { icalUid: String(m.ical_uid), start: m.recurrence_start_utc == null ? null : String(m.recurrence_start_utc) }
    if (m.event_id == null) return null
    const eventId = String(m.event_id), google = eventId.startsWith(GOOGLE_PREFIX) ? eventId.slice(GOOGLE_PREFIX.length) : null, cut = google?.lastIndexOf('/') ?? -1
    const g = google && cut > 0 ? db.prepare('SELECT ical_uid, recurrence_start_utc, start_at FROM google_calendar_events WHERE calendar_id = ? AND event_id = ? AND ical_uid IS NOT NULL')
      .get(google.slice(0, cut), google.slice(cut + 1)) as Row | undefined : undefined
    return { icalUid: g?.ical_uid != null ? String(g.ical_uid) : eventId, start: iso(g?.recurrence_start_utc ?? g?.start_at ?? m.event_started_at ?? m.started_at) }
  }

  /**
   * Recording leases taken by themselves: one per recording of a calendar meeting, while bound to a server that has
   * them. Never in the way of recording here: alone, offline, refused or someone else's (409), it records all the same.
   * key: held; stopped: the recording ended before the acquire answered, so it is given back as soon as it does.
   */
  const recordingLeases = new Map<string, { key: TeamLeaseKey | null; stopped: boolean }>()
  async function recordingStarted(meetingId: string): Promise<void> {
    const c = bound(), m = meetingRow(meetingId)
    if (!c || !m || recordingLeases.has(meetingId)) return
    const o = occurrenceOf(m), key = o && leaseKey({ icalUid: o.icalUid, recurrenceStartUtc: o.start })
    if (!key) return
    const mine = { key: null as TeamLeaseKey | null, stopped: false }
    recordingLeases.set(meetingId, mine)
    try {
      if (!info) info = await c.info().catch(() => null)
      if (!info?.features?.recordingLeases || mine.stopped) return
      const r = await leases.acquire(key, wireId(m))
      if (!r.ok) return
      if (!r.value.held) {
        d.emit?.({ type: 'lease.busy', meetingId, holder: r.value.holder })
        void leases.refresh().catch(() => undefined)
        return
      }
      mine.key = key
      if (mine.stopped) await leases.release(key)
    } finally {
      if ((mine.stopped || !mine.key) && recordingLeases.get(meetingId) === mine) recordingLeases.delete(meetingId)
    }
  }
  async function recordingStopped(meetingId: string): Promise<void> {
    const mine = recordingLeases.get(meetingId)
    if (!mine) return
    mine.stopped = true
    if (!mine.key) return
    recordingLeases.delete(meetingId)
    await leases.release(mine.key)
  }

  // ---------- connecting ----------
  /** every shared thing, once a Mac is bound to an org: what changed while it was not goes up (a stale copy comes back as a conflict copy, never lost) */
  function enqueueAllShared() {
    const at = now(), open = (type: string, col: string) => `NOT EXISTS (SELECT 1 FROM sync_queue q WHERE q.entity_type = '${type}' AND q.entity_id = ${col} AND q.payload_json IS NULL)`
    db.prepare(`INSERT INTO sync_queue (entity_type, entity_id, created_at) SELECT 'folder', id, ? FROM folders WHERE is_shared = 1 AND ${open('folder', 'id')}`).run(at)
    // a meeting made private while signed out still has to be taken back on the server
    db.prepare(`INSERT INTO sync_queue (entity_type, entity_id, created_at) SELECT 'meeting', id, ? FROM meetings
      WHERE (visibility = 'shared' OR version IS NOT NULL) AND ${open('meeting', 'id')}`).run(at)
    db.prepare(`INSERT INTO sync_queue (entity_type, entity_id, created_at) SELECT 'note', n.meeting_id || ':mine', ? FROM notes n JOIN meetings m ON m.id = n.meeting_id
      WHERE m.visibility = 'shared' AND n.mine != '' AND ${open('note', "n.meeting_id || ':mine'")}`).run(at)
    db.prepare(`INSERT INTO sync_queue (entity_type, entity_id, created_at) SELECT 'note', n.meeting_id || ':summary', ? FROM notes n JOIN meetings m ON m.id = n.meeting_id
      WHERE m.visibility = 'shared' AND n.enhanced IS NOT NULL AND ${open('note', "n.meeting_id || ':summary'")}`).run(at)
    db.prepare(`INSERT INTO sync_queue (entity_type, entity_id, created_at) SELECT 'task', t.id, ? FROM meeting_tasks t JOIN meetings m ON m.id = t.meeting_id
      WHERE m.visibility = 'shared' AND t.trashed_at IS NULL AND ${open('task', 't.id')}`).run(at)
    // time entries are the person's own: their history goes too, so their other devices see it
    db.prepare(`INSERT INTO sync_queue (entity_type, entity_id, created_at) SELECT 'time_entry', id, ? FROM time_entries WHERE ${open('time_entry', 'id')}`).run(at)
  }

  async function bind(orgId: string): Promise<TeamStatus> {
    const s = state()
    if (!client || !s?.server_url) return fail('not_connected')
    const key = `${String(s.server_url)}|${orgId}`
    db.exec('BEGIN')
    try {
      // another server or team: what this Mac knew of the last one means nothing there
      if (s.bound_key !== key) {
        // nothing shared with the last team goes to this one: sharing starts again, one meeting and folder at a time
        db.exec(`UPDATE meetings SET version = NULL, canonical_server_id = NULL, server_owner_id = NULL, synced_fields = NULL, attendees_edited = NULL WHERE version IS NOT NULL OR canonical_server_id IS NOT NULL OR server_owner_id IS NOT NULL;
          UPDATE meetings SET visibility = 'private' WHERE visibility != 'private';
          UPDATE folders SET is_shared = 0, audio_sync_enabled = 0 WHERE is_shared != 0 OR audio_sync_enabled != 0;
          UPDATE notes SET mine_version = NULL, summary_version = NULL WHERE mine_version IS NOT NULL OR summary_version IS NOT NULL;
          UPDATE meeting_tasks SET version = NULL, assignment_status = 'none', assigned_by = NULL WHERE version IS NOT NULL OR assignment_status != 'none';
          DELETE FROM sync_queue;`)
        setState({ cursor: 0, epoch: null })
      }
      setState({ org_id: orgId, bound_key: key })
      enqueueAllShared()
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
    client = client.withOrg(orgId)
    error = null
    startLoops()
    void leases.refresh().catch(() => undefined)
    return syncNow()
  }

  async function finishConnect(serverUrl: string, token: string, server: TeamServerInfo, orgId?: string): Promise<TeamStatus> {
    let sealed: string
    try { sealed = d.seal(token) } catch { return fail('no_keychain') }
    const c = new TeamClient({ fetch: fetcher, serverUrl, token })
    let list: TeamOrg[]
    try { list = await c.orgs() } catch (e) { return fail(errorCode(e)) }
    const user = await c.me()
    stopLoops()
    await leases.stop()
    setState({ server_url: serverUrl, session_sealed: sealed, org_id: null, user_id: user?.id ?? null, user_email: user?.email ?? null, user_name: user?.name ?? null })
    client = c
    info = server
    orgs = list
    error = null
    const pick = orgId && list.some((o) => o.id === orgId) ? orgId : list.length === 1 ? list[0].id : null
    if (pick) return bind(pick)
    emitStatus()
    return status()
  }

  async function probe(raw: string): Promise<TeamResult<{ url: string; info: TeamServerInfo }>> {
    const url = normalizeServerUrl(raw)
    if (!url) return { ok: false, error: 'invalid_server_url' }
    try {
      const i = await new TeamClient({ fetch: fetcher, serverUrl: url }).info()
      if (!i || typeof i !== 'object' || !i.features || !i.auth) return { ok: false, error: 'not_a_team_server' }
      return { ok: true, value: { url, info: i } }
    } catch (e) { return { ok: false, error: errorCode(e) === 'network' ? 'unreachable' : errorCode(e) } }
  }

  /** a call that needs the org: its error as a code, never a throw across IPC */
  async function withOrg<T>(fn: (c: TeamClient) => Promise<T>): Promise<TeamResult<T>> {
    const c = bound()
    if (!c) return { ok: false, error: 'not_connected' }
    try { return { ok: true, value: await fn(c) } } catch (e) {
      const code = errorCode(e)
      if (code === 'unauthorized') { error = code; stopLoops(); emitStatus() }
      return { ok: false, error: code }
    }
  }

  return {
    status,
    /**
     * What waited at the update while nobody can tell what the person wants: counted in quarantined, never sent by itself. here:
     * as this Mac had it (folder, sharing, deletion, someone else's title or list); server: how it stands there, null while not known.
     * A task or meeting already gone here has here.deleted; title is null then
     */
    unclear: (): Array<{ meetingId: string | null; taskId: string | null; title: string | null; here: Record<string, unknown>; server: Record<string, unknown> | null; at: number }> =>
      (db.prepare('SELECT q.*, (SELECT title FROM meetings WHERE id = q.entity_id) AS title FROM sync_queue q WHERE q.quarantined_reason = ? ORDER BY q.seq').all(UNCLEAR) as Row[]).map((r) => {
        const p = JSON.parse(String(r.payload_json)) as Unclear, task = r.entity_type === 'task'
        return { meetingId: task ? p.meetingId ?? null : String(r.entity_id), taskId: task ? String(r.entity_id) : null, title: r.title == null ? null : String(r.title), here: p.data, server: p.server ?? null, at: Number(r.created_at) }
      }),
    /** the signed-in session the live team chat uses (liveChat/): the same client, so the token stays in here. null: none, or refused */
    session(): { client: TeamClient; userId: string; orgId: string; key: string } | null {
      const c = bound(), id = me(), s = state()
      return c && id && error !== 'unauthorized' ? { client: c, userId: id, orgId: String(s!.org_id), key: `${String(s!.server_url)}|${String(s!.org_id)}|${id}` } : null
    },
    /** the one event stream carries the live chat's events too while there is someone to give them to, and never otherwise */
    chatStream(to: ((ev: SseEvent) => void) | null) {
      const reopen = !!chat !== !!to
      chat = to
      if (reopen) loops?.abort?.abort()
    },
    /** at launch: resumes a saved connection; with none, nothing at all happens (no timer, no request) */
    start() {
      const s = state()
      if (!s?.server_url || !s.session_sealed) return
      let token: string
      try { token = d.open(String(s.session_sealed)) } catch { error = 'no_keychain'; return }
      client = new TeamClient({ fetch: fetcher, serverUrl: String(s.server_url), token, orgId: s.org_id == null ? null : String(s.org_id) })
      if (s.org_id == null) { void client.orgs().then((l) => { orgs = l; emitStatus() }, () => undefined); return }
      startLoops()
      void leases.refresh().catch(() => undefined)
      void syncNow()
    },
    stop() {
      stopLoops()
      void leases.stop()
      signIn?.resolve({ error: 'cancelled' })
    },
    async probeServer(raw: string): Promise<TeamResult<TeamServerInfo>> {
      const r = await probe(raw)
      return r.ok ? { ok: true, value: r.value.info } : r
    },
    async connectPkce(o: { serverUrl: string; provider?: string }): Promise<TeamStatus> {
      const p = await probe(o.serverUrl)
      if (!p.ok) return fail(p.error)
      if (!p.value.info.auth.pkce) return fail('pkce_unsupported')
      if (o.provider && !p.value.info.auth.providers.includes(o.provider)) return fail('unknown_provider')
      const pair = pkcePair()
      signIn?.resolve({ error: 'superseded' })
      emitStatus()
      const result = await new Promise<{ code: string } | { error: string }>((resolve) => {
        const timer = setTimeout(() => finish({ error: 'timeout' }), SIGN_IN_TIMEOUT_MS)
        const finish = (r: { code: string } | { error: string }) => { clearTimeout(timer); if (signIn?.resolve === finish) signIn = null; resolve(r) }
        signIn = { state: pair.state, resolve: finish }
        emitStatus()
        Promise.resolve().then(() => d.openExternal(authorizeUrl(p.value.url, { challenge: pair.challenge, state: pair.state, provider: o.provider }))).catch(() => finish({ error: 'open_failed' }))
      })
      if ('error' in result) return fail(result.error)
      let token: string
      try { token = await new TeamClient({ fetch: fetcher, serverUrl: p.value.url }).exchangeCode(result.code, pair.verifier) } catch (e) { return fail(errorCode(e)) }
      return finishConnect(p.value.url, token, p.value.info)
    },
    /** meetingbuddy://auth-callback: true when it was one (then it never goes on to the deep links, and is never logged) */
    handleAuthCallback(url: string): boolean {
      if (!isAuthCallback(url)) return false
      const r = parseAuthCallback(url)
      if (r && signIn && r.state === signIn.state) signIn.resolve('code' in r ? { code: r.code } : { error: r.error })
      return true
    },
    async connectWithToken(o: { serverUrl: string; token: string; orgId?: string }): Promise<TeamStatus> {
      // agents' tokens can't sync (every sync route is session only)
      if (o.token.startsWith('mb_pat_')) return fail('session_required')
      const p = await probe(o.serverUrl)
      if (!p.ok) return fail(p.error)
      return finishConnect(p.value.url, o.token, p.value.info, o.orgId)
    },
    async disconnect(): Promise<TeamStatus> {
      stopLoops()
      await leases.stop({ release: true })
      signIn?.resolve({ error: 'cancelled' })
      db.exec('BEGIN')
      try {
        // the binding (bound_key) stays: signing in to the same team again keeps what this Mac knows of it
        setState({ server_url: null, org_id: null, session_sealed: null, user_id: null, user_email: null, user_name: null, cursor: 0, epoch: null })
        // what is unclear since the update stays: signing in to the same team again does not clear it up
        db.prepare('DELETE FROM sync_queue WHERE quarantined_reason IS NOT ?').run(UNCLEAR)
        db.exec('COMMIT')
      } catch (e) { db.exec('ROLLBACK'); throw e }
      client = null
      info = null
      orgs = []
      error = null
      emitStatus()
      return status()
    },
    async selectOrg(orgId: string): Promise<TeamStatus> {
      if (!client || !state()?.session_sealed) return fail('not_connected')
      try { orgs = await client.withOrg(null).orgs() } catch (e) { return fail(errorCode(e)) }
      if (!orgs.some((o) => o.id === orgId)) return fail('not_an_org_member')
      return bind(orgId)
    },
    async createOrg(o: { name: string; slug: string }): Promise<TeamStatus> {
      if (!client || !state()?.session_sealed) return fail('not_connected')
      let org: TeamOrg
      try { org = await client.withOrg(null).createOrg(o) } catch (e) { return fail(errorCode(e)) }
      orgs = [...orgs.filter((x) => x.id !== org.id), org]
      return bind(org.id)
    },
    syncNow,
    listFolders: (): Promise<TeamResult<TeamFolder[]>> => withOrg((c) => c.folders()),
    async setFolderSharing(folderId: string, o: { isShared?: boolean; audioSyncEnabled?: boolean; audioRetentionDays?: number }): Promise<TeamResult<Folder>> {
      if (!bound()) return { ok: false, error: 'not_connected' }
      if (!d.store.folder(folderId)) return { ok: false, error: 'not_found' }
      const sets: string[] = [], vals: number[] = []
      if (o.isShared !== undefined) { sets.push('is_shared = ?'); vals.push(o.isShared ? 1 : 0) }
      if (o.audioSyncEnabled !== undefined) { sets.push('audio_sync_enabled = ?'); vals.push(o.audioSyncEnabled ? 1 : 0) }
      if (o.audioRetentionDays !== undefined) { sets.push('audio_retention_days = ?'); vals.push(o.audioRetentionDays) }
      if (sets.length) db.prepare(`UPDATE folders SET ${sets.join(', ')} WHERE id = ?`).run(...vals, folderId)
      void syncNow()
      return { ok: true, value: d.store.folder(folderId)! }
    },
    listFolderMembers: (folderId: string): Promise<TeamResult<TeamFolderMember[]>> => withOrg((c) => c.folderMembers(folderId)),
    addFolderMember: (folderId: string, email: string, role: TeamRole) => withOrg((c) => c.addFolderMember(folderId, email, role)),
    updateFolderMemberRole: (folderId: string, userId: string, role: TeamRole) => withOrg((c) => c.setFolderMemberRole(folderId, userId, role)),
    removeFolderMember: (folderId: string, userId: string) => withOrg(async (c) => { await c.removeFolderMember(folderId, userId); return true as const }),
    async setMeetingVisibility(meetingId: string, visibility: 'private' | 'shared'): Promise<TeamResult<'private' | 'shared'>> {
      const m = meetingRow(meetingId)
      if (!m) return { ok: false, error: 'not_found' }
      if (visibility === 'shared' && !bound()) return { ok: false, error: 'not_connected' }
      if (m.source === 'team-conflict' && visibility === 'shared') return { ok: false, error: 'conflict_copy' }
      if (notOwned(m)) return { ok: false, error: 'not_owner' }
      // one meeting per calendar occurrence on the server: the event's iCal UID and start, when it has an event
      const o = m.ical_uid != null || visibility === 'shared' ? occurrenceOf(m) : null
      const icalUid = o?.icalUid ?? null, start = o?.start ?? null
      db.prepare('UPDATE meetings SET visibility = ?, ical_uid = ?, recurrence_start_utc = ? WHERE id = ?').run(visibility, icalUid, start, meetingId)
      // asked for by hand: it goes even when this Mac thought it was shared all along
      if (visibility === 'shared') db.prepare("UPDATE meetings SET synced_fields = json_remove(synced_fields, '$.visibility') WHERE id = ?").run(meetingId)
      d.localChanged?.({ meetings: true, tasks: false })
      void syncNow()
      return { ok: true, value: visibility }
    },
    activeLeases: () => leases.active(),
    acquireLease: (key: TeamLeaseKey & { meetingId?: string }) => leases.acquire(key, key.meetingId),
    releaseLease: (key: TeamLeaseKey) => leases.release(key),
    /** the lease key of a meeting's calendar occurrence, null when it has none */
    leaseKeyOf(meetingId: string): TeamLeaseKey | null {
      const m = meetingRow(meetingId), o = m && occurrenceOf(m)
      return o ? leaseKey({ icalUid: o.icalUid, recurrenceStartUtc: o.start }) : null
    },
    /** the occurrence whose lease this Mac holds for a recording: all the live chat may tell the server about a calendar event */
    heldLease: (meetingId: string): TeamLeaseKey | null => recordingLeases.get(meetingId)?.key ?? null,
    /** this Mac's own calendar event of an occurrence, by its iCal UID and original start, never by title or time */
    eventOf(key: TeamLeaseKey): string | null {
      const at = Date.parse(key.recurrenceStartUtc)
      const r = db.prepare('SELECT calendar_id, event_id FROM google_calendar_events WHERE ical_uid = ? AND coalesce(recurrence_start_utc, start_at) = ? LIMIT 1').get(key.icalUid, at) as Row | undefined
      return r ? `${GOOGLE_PREFIX}${String(r.calendar_id)}/${String(r.event_id)}` : null
    },
    /** someone else records this meeting's calendar event now */
    recordedElsewhere(meetingId: string): boolean {
      const key = this.leaseKeyOf(meetingId)
      return !!key && leases.active().some((l) => l.icalUid === key.icalUid && l.recurrenceStartUtc === key.recurrenceStartUtc && l.holderUserId !== me())
    },
    /** a live chat's recording taken over here: its lease moved with it (liveChat/), renewed and given back like any other */
    async adoptLease(meetingId: string, key: TeamLeaseKey): Promise<void> {
      if (recordingLeases.has(meetingId)) return
      const mine = { key: null as TeamLeaseKey | null, stopped: false }
      recordingLeases.set(meetingId, mine)
      const r = await leases.acquire(key)
      if (r.ok && r.value.held) mine.key = key
      if (mine.key && mine.stopped) await leases.release(key)
      if ((mine.stopped || !mine.key) && recordingLeases.get(meetingId) === mine) recordingLeases.delete(meetingId)
    },
    /** a recording started or stopped here (index.ts, onMeetingStart / onMeetingStop): its lease, taken and given back by itself */
    recordingStarted,
    recordingStopped,
    async decideTaskAssignment(taskId: string, decision: 'accept' | 'decline'): Promise<TeamResult<MeetingTask>> {
      const r = await withOrg((c) => c.decideAssignment(taskId, decision))
      if (!r.ok) return r
      applying(() => applyTask(r.value, !!r.value.deletedAt))
      d.localChanged?.({ meetings: false, tasks: true })
      const task = d.store.task(taskId)
      return task ? { ok: true, value: task } : { ok: false, error: 'not_found' }
    },
    listTokens: (): Promise<TeamResult<TeamToken[]>> => withOrg((c) => c.tokens()),
    createToken: (o: { name: string; scopes: TeamScope[]; expiresInDays?: number }) => withOrg((c) => c.createToken(o)),
    revokeToken: (tokenId: string) => withOrg(async (c) => { await c.revokeToken(tokenId); return true as const }),
    async uploadMeetingAudio(meetingId: string): Promise<TeamResult<{ objectKey: string }>> {
      const c = bound(), m = meetingRow(meetingId)
      if (!c) return { ok: false, error: 'not_connected' }
      if (!m) return { ok: false, error: 'not_found' }
      if (m.version == null) return { ok: false, error: 'not_synced_yet' }
      const folder = sharedFolderOf(meetingId)
      const audioSyncEnabled = !!folder && Number((db.prepare('SELECT audio_sync_enabled FROM folders WHERE id = ?').get(folder) as Row).audio_sync_enabled) === 1
      if (!info) info = await c.info().catch(() => null)
      const r = await uploadAudio({ client: c, info, wireMeetingId: wireId(m), shared: m.visibility === 'shared', audioSyncEnabled, file: (await d.audioFile?.(meetingId)) ?? null })
      if (!r.ok) return r
      // the server noted the object on the meeting (a new version): known here, so the next push is no conflict with itself
      db.prepare('UPDATE meetings SET version = ? WHERE id = ? AND (version IS NULL OR version < ?)').run(r.value.meetingVersion, meetingId, r.value.meetingVersion)
      return { ok: true, value: { objectKey: r.value.objectKey } }
    },
  }
}
