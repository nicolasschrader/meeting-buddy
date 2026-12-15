import { isLocale, LOCALES } from '../../shared/i18n'
import { MAX_TERM, MAX_TERMS } from '../../shared/jargon'
import { WHISPER_CODES, spokenLanguageName } from '../../shared/spoken'
import { REWRITE_NOTE_MAX } from '../../shared/rewriteNote'
import { NOTES_MAX } from '../notes'
import { TITLE_MAX, PEOPLE_MAX } from '../meeting'
import { Busy, Missing, Refusal, bool, day, isoTime, list, oneOf, people, str, type Args } from './args'
import { noonOf } from '../tasks'
import { taskLineBody } from '../../shared/markdown'
import type { Ctx, SaveOutcome, Tool } from './server'
import { restoreMentions } from '../../shared/links'
import type { MeetingTask, TaskPatch } from '../../shared/types'
import type { Store } from '../store'

/**
 * The changes an AI app can make, only with "Let AI apps make changes" on in Settings: filing, renaming, notes,
 * recording and a few settings. Each goes through the function behind the app's own button. Nothing here deletes a
 * meeting or its audio for good, empties the Trash, or touches privacy, permission or AI-app settings. A task is never
 * deleted either: update_task's trash moves it to the task Trash, where the person can restore it.
 */

const id = { type: 'string', description: 'The meeting id, from list_meetings or search' }
const folder = { type: 'string', description: 'The folder: its id or name, from list_folders' }
const taskId = { type: 'string', description: 'The task id, from list_tasks or get_day' }
const due = { type: 'string', description: 'When it is due: a day like 2026-11-03, or a time like 2026-11-03T15:00:00Z ("" for none)' }
const priority = { type: 'string', enum: ['none', 'high', 'medium', 'low'] }
/** a change the person may want to confirm first; destructive: it replaces or removes something */
const change = (destructive = false) => ({ readOnlyHint: false, destructiveHint: destructive, idempotentHint: false, openWorldHint: false })
const tool = (name: string, description: string, properties: object, required: string[] = [], destructive = false): Tool =>
  ({ name, description, inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}) }, annotations: change(destructive) })

/** The changes to tasks and notes, which Yogurt's own assistant may also propose (the person applies each) */
export const TASK_TOOLS: Tool[] = [
  tool('create_task', "Adds a task of the person's own (in their Inbox), optionally due on a day or at a time, with a priority, and for a meeting or note. Gives the task.",
    { text: { type: 'string', description: 'What to do, at most 2000 characters' }, due, priority, meeting: { type: 'string', description: 'The meeting or note it is for: its id, from list_meetings or list_notes' } }, ['text']),
  tool('update_task', "Changes a task: its words (its line in a note changes too), due day or time, priority, description, or whether it waits on someone. trash: true moves it to the task Trash, where the person can restore it.",
    { id: taskId, text: { type: 'string', description: 'At most 2000 characters' }, due, priority, description: { type: 'string', description: 'Notes under the task ("" for none)' },
      waiting: { type: 'boolean' }, trash: { type: 'boolean' } }, ['id'], true),
  tool('complete_task', 'Ticks a task done (done: false opens it again). Its "- [ ]" line in a note is ticked with it.', { id: taskId, done: { type: 'boolean' } }, ['id']),
  tool('append_to_note', "Adds Markdown after the person's own notes of a meeting or note (id), or of a day's note (date: made when there is none). \"- [ ]\" lines become tasks.",
    { id: { type: 'string', description: 'The meeting or note id, from list_meetings, list_notes or get_day' }, date: { type: 'string', description: 'A day like 2026-11-03, instead of id' }, markdown: { type: 'string' } }, ['markdown']),
]

/** the note is open in the window and its editor couldn't take the change just now */
const BUSY = 'That note is open in Yogurt and busy right now, so nothing was changed. Try again in a moment.'
const PRIORITY = { none: 0, high: 1, medium: 2, low: 3 } as const
const PRIORITY_NAME = ['none', 'high', 'medium', 'low'] as const
/** "2026-11-03" is that local day (no time); a full ISO time keeps its time; "" is none */
function dueOf(a: Args): { dueAt: number | null; hasDueTime: boolean } | undefined {
  const s = str(a, 'due', { max: 64 })
  if (s === undefined) return undefined
  if (!s) return { dueAt: null, hasDueTime: false }
  const noon = noonOf(s), ms = noon === undefined ? isoTime(s) : undefined
  if (noon === undefined && ms === undefined) throw new Refusal('due must be a day like 2026-11-03, a time like 2026-11-03T15:00:00Z, or "" for none.')
  return noon === undefined ? { dueAt: ms!, hasDueTime: true } : { dueAt: noon, hasDueTime: false }
}
const localDay = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
/** A task as other apps read it: words as written (no hidden line ids), its day or time, and where it came from */
export function taskOut(store: Pick<Store, 'db'>, t: MeetingTask) {
  const day = t.meetingKind === 'day' && t.meetingId ? (store.db.prepare('SELECT day_key FROM meetings WHERE id = ?').get(t.meetingId) as { day_key?: unknown } | undefined)?.day_key : undefined
  return { id: t.id, text: t.text, done: t.done, owner: t.owner, email: t.email,
    due: t.dueAt == null ? t.dueDate : t.hasDueTime ? new Date(t.dueAt).toISOString() : localDay(t.dueAt),
    priority: t.priority ? PRIORITY_NAME[t.priority] : null, waiting: t.waitingSince != null, description: t.body ?? null,
    meeting: t.meetingId && t.meetingKind !== 'day' ? { id: t.meetingId, title: t.meetingTitle ?? null } : null, day: day == null ? null : String(day),
    completed: t.completedAt == null ? null : new Date(t.completedAt).toISOString() }
}

export const changeTools: Tool[] = [
  tool('create_folder', 'Makes a new folder for filing meetings. Gives its id and name.', { name: { type: 'string', description: 'At most 200 characters' } }, ['name']),
  tool('rename_folder', 'Renames a folder.', { folder, name: { type: 'string', description: 'The new name, at most 200 characters' } }, ['folder', 'name']),
  tool('delete_folder', 'Deletes a folder. Its meetings stay, just no longer filed in it.', { folder }, ['folder'], true),
  tool('add_to_folder', 'Files a meeting in a folder (a meeting can be in several).', { folder, id }, ['folder', 'id']),
  tool('remove_from_folder', 'Takes a meeting out of a folder. The meeting stays.', { folder, id }, ['folder', 'id']),
  tool('accept_folder_suggestion', "Files a meeting in the folder Yogurt suggests for it (get_meeting's suggested_folder).", { id }, ['id']),
  tool('dismiss_folder_suggestion', 'Turns down the folder Yogurt suggests for a meeting, so it stops offering it.', { id }, ['id']),
  tool('rename_meeting', "Gives a meeting the person's own title.", { id, title: { type: 'string', description: 'At most 200 characters' } }, ['id', 'title']),
  tool('set_attendees', 'Sets who was in a meeting, replacing the list. Unedited summaries are written again with the new people.',
    { id, attendees: { type: 'array', description: `At most ${PEOPLE_MAX}`, items: { type: 'object', properties: { name: { type: 'string' }, email: { type: 'string' } }, required: ['name'] } } }, ['id', 'attendees'], true),
  tool('link_calendar_event', "Links a meeting to a calendar event (event_id from upcoming_meetings or calendar_day): it takes the event's title and people, unless the person set their own.",
    { id, event_id: { type: 'string' }, date: { type: 'string', description: "The event's day, like 2026-11-03 (the meeting's own day when left out)" } }, ['id', 'event_id']),
  tool('unlink_calendar_event', "Unlinks a meeting from its calendar event. Its title, people and notes stay.", { id }, ['id']),
  tool('trash_meeting', 'Moves a meeting to the Trash, where it can be restored for 30 days (restore_meeting). Never while it records.', { id }, ['id'], true),
  tool('restore_meeting', 'Brings a meeting back from the Trash (ids from list_trash).', { id: { type: 'string', description: 'The meeting id, from list_trash' } }, ['id']),
  tool('create_note', "Writes a new note of the person's own (not a meeting: nothing is recorded), optionally titled, with Markdown, and filed in a folder. Gives its id; list_notes lists them.",
    { title: { type: 'string', description: 'At most 200 characters' }, markdown: { type: 'string' }, folder }),
  tool('set_my_notes', "Writes the person's own notes for a meeting (Markdown). mode \"replace\" (default) replaces them, \"append\" adds after them.",
    { id, markdown: { type: 'string' }, mode: { type: 'string', enum: ['replace', 'append'] } }, ['id', 'markdown'], true),
  tool('set_summary', "Replaces Yogurt's written summary of a meeting with this Markdown. It counts as the person's edit, so Yogurt won't rewrite it by itself.",
    { id, markdown: { type: 'string' } }, ['id', 'markdown'], true),
  tool('rewrite_summary', "Has Yogurt write a meeting's summary again from its transcript and notes, like its Write again button, optionally with an instruction (\"shorter\", \"focus on decisions\"). It replaces the summary there is, and takes a while: get_meeting shows it once done.",
    { id, instruction: { type: 'string', description: `At most ${REWRITE_NOTE_MAX} characters` } }, ['id'], true),
  tool('start_recording', "Starts taking notes of a call now: Yogurt records the microphone and the call's sound on this computer and transcribes it. Optional title, or event_id (from upcoming_meetings) to take notes for that calendar event. Only one recording at a time. The person should have asked for it: everyone in the call should know they are recorded.",
    { title: { type: 'string', description: 'At most 200 characters' }, event_id: { type: 'string' } }),
  tool('pause_recording', 'Pauses the recording (id: the meeting recording now, the one recording when left out).', { id }),
  tool('resume_recording', 'Carries on a paused recording.', { id }),
  tool('stop_recording', 'Stops the recording. Transcription and summary follow the saved timing choices.', { id }, [], true),
  tool('set_custom_words', `Sets the custom words Yogurt spells right in transcripts and notes (names, products, acronyms), replacing the list: at most ${MAX_TERMS}, each at most ${MAX_TERM} characters. Gives the list kept.`,
    { words: { type: 'array', items: { type: 'string' } } }, ['words'], true),
  tool('set_spoken_language', 'Sets the language spoken in meetings: "en" (English only, the most accurate for English), another language\'s code ("es", "de"…: the most accurate for meetings all in that language) or "multi" (any language, heard per meeting).',
    { language: { type: 'string', enum: [...WHISPER_CODES, 'multi'] } }, ['language']),
  tool('set_transcription_timing', 'Sets when future recordings are transcribed.',
    { timing: { type: 'string', enum: ['live', 'after-call', 'manual'] } }, ['timing']),
  tool('set_summary_timing', 'Sets when future recordings are summarized.',
    { timing: { type: 'string', enum: ['after-call', 'manual'] } }, ['timing']),
  tool('set_summary_language', `Sets the language Yogurt writes new summaries in: a language id (${LOCALES.map((l) => l.id).join(', ')}), or "" for each meeting's own language.`,
    { language: { type: 'string' } }, ['language']),
  ...TASK_TOOLS,
]

const saved = (what: string, r: SaveOutcome) => {
  if (r === 'saved') return
  if (r === 'busy') throw new Busy("Yogurt is writing this meeting's summary right now. Try again once it's done.")
  throw new Refusal(r === 'too-long' ? `That ${what} is too long: at most ${NOTES_MAX} characters.` : `Yogurt couldn't save the ${what}. Try again.`)
}

export function changeHandlers({ d, meetingOf, folderOf, summary, log }: Ctx): Record<string, (a: Args) => Promise<string>> {
  const s = d.store
  const folderNamed = (a: Args) => { const f = folderOf(str(a, 'folder', { max: 200, required: true })); if (!f) throw new Refusal('folder is needed.'); return f }
  const name = (a: Args) => str(a, 'name', { max: 200, required: true })!.replace(/\s+/g, ' ')
  const folders = () => { d.app.changed('folders') }
  /** a meeting that may record now: the one asked for, or the one recording */
  const recordingOf = (a: Args) => {
    const want = str(a, 'id', { max: 64 })
    const cur = d.app.recording()
    if (!cur) throw new Refusal('Yogurt is not recording.')
    if (want && want !== cur.id) throw new Refusal(`That meeting is not the one recording. Yogurt is recording ${JSON.stringify(cur.title)} (${cur.id}).`)
    return cur
  }
  const ok = (v: object) => JSON.stringify(v, null, 2)
  const taskOf = (a: Args) => {
    const want = str(a, 'id', { max: 64, required: true })!
    const t = s.task(want)
    if (!t) throw new Missing(`No task with id ${JSON.stringify(want)}. list_tasks or get_day gives the ids.`)
    return t
  }
  const tasks = () => { d.app.changed('tasks') }
  const priorityOf = (a: Args) => { const p = oneOf(a, 'priority', ['none', 'high', 'medium', 'low'] as const); return p === undefined ? undefined : PRIORITY[p] }
  return {
    async create_folder(a) {
      const n = name(a)
      const same = s.folders().find((f) => f.name.toLowerCase() === n.toLowerCase())
      if (same) throw new Refusal(`There is already a folder called ${JSON.stringify(same.name)} (id ${same.id}).`)
      const f = s.createFolder(n)
      folders()
      log(`create_folder made ${f.id}`)
      return ok({ id: f.id, name: f.name })
    },
    async rename_folder(a) {
      const f = folderNamed(a), n = name(a)
      s.renameFolder(f.id, n); folders()
      return ok({ id: f.id, name: s.folder(f.id)?.name ?? n })
    },
    async delete_folder(a) {
      const f = folderNamed(a)
      s.deleteFolder(f.id); folders()
      return `Deleted the folder ${JSON.stringify(f.name)}. Its ${f.count} meetings stay.`
    },
    async add_to_folder(a) {
      const f = folderNamed(a), m = meetingOf(a.id)
      s.addToFolder(f.id, m.id); folders()
      return ok(summary(s.meeting(m.id)!))
    },
    async remove_from_folder(a) {
      const f = folderNamed(a), m = meetingOf(a.id)
      s.removeFromFolder(f.id, m.id); folders()
      return ok(summary(s.meeting(m.id)!))
    },
    async accept_folder_suggestion(a) {
      const m = meetingOf(a.id)
      const sug = s.folderSuggestion(m.id)
      const f = !s.foldersOf(m.id).length && sug.state === 'pending' && sug.folderId ? s.folder(sug.folderId) : undefined
      if (!f) throw new Refusal('Yogurt has no folder suggestion for this meeting. add_to_folder files it anywhere.')
      s.addToFolder(f.id, m.id); folders()
      return ok(summary(s.meeting(m.id)!))
    },
    async dismiss_folder_suggestion(a) {
      const m = meetingOf(a.id)
      s.dismissFolderSuggestion(m.id); folders()
      return 'Yogurt no longer suggests a folder for this meeting.'
    },
    async rename_meeting(a) {
      const m = meetingOf(a.id)
      const title = str(a, 'title', { max: TITLE_MAX, required: true })!
      if (!d.app.rename(m.id, title)) throw new Refusal("Yogurt couldn't rename that meeting.")
      return ok(summary(s.meeting(m.id)!))
    },
    async set_attendees(a) {
      const m = meetingOf(a.id)
      const who = people(list(a, 'attendees', { max: PEOPLE_MAX, required: true })!, 'attendees')
      if (!d.app.setAttendees(m.id, who)) throw new Refusal("Yogurt couldn't change who was in that meeting.")
      return ok(summary(s.meeting(m.id)!))
    },
    async link_calendar_event(a) {
      const m = meetingOf(a.id)
      const eventId = str(a, 'event_id', { max: 1024, required: true })!
      if (!(await d.app.linkEvent(m.id, eventId, day(a, 'date')))) throw new Refusal('That event is not on the calendar that day. upcoming_meetings or calendar_day gives the event ids.')
      return ok(summary(s.meeting(m.id)!))
    },
    async unlink_calendar_event(a) {
      const m = meetingOf(a.id)
      if (!m.eventId) throw new Refusal('That meeting is not linked to a calendar event.')
      d.app.unlinkEvent(m.id)
      return ok(summary(s.meeting(m.id)!))
    },
    async trash_meeting(a) {
      const m = meetingOf(a.id)
      const r = d.app.trash(m.id)
      if (r === 'recording') throw new Refusal('That meeting is recording. Stop it first (stop_recording).')
      if (r !== 'trashed') throw new Refusal("Yogurt couldn't move that meeting to the Trash right now. Try again in a moment.")
      return `Moved ${JSON.stringify(m.title)} to the Trash. restore_meeting brings it back for 30 days.`
    },
    async restore_meeting(a) {
      const want = str(a, 'id', { max: 64, required: true })!
      const m = s.meeting(want)
      if (!m || m.trashedAt == null) throw new Refusal(`No meeting with id ${JSON.stringify(want)} in the Trash. list_trash gives the ids.`)
      d.app.restore(m.id)
      return ok(summary(s.meeting(m.id)!))
    },
    async create_note(a) {
      const title = str(a, 'title', { max: TITLE_MAX })
      const md = str(a, 'markdown', { max: NOTES_MAX, keepSpace: true })
      const f = folderOf(str(a, 'folder', { max: 200 }))
      const m = d.app.createNote({ ...(f ? { folderId: f.id } : {}), ...(title ? { title } : {}) })
      if (md?.trim()) saved('note', d.app.setMyNotes(m.id, md))
      if (f) folders()
      log(`create_note made ${m.id}`)
      return ok({ id: m.id, title: s.meeting(m.id)!.title, folders: s.foldersOf(m.id).map((x) => ({ id: x.id, name: x.name })), myNotes: s.notesOut(m.id).mine })
    },
    async set_my_notes(a) {
      const m = meetingOf(a.id)
      const md = str(a, 'markdown', { max: NOTES_MAX, required: true, keepSpace: true })!
      const mode = oneOf(a, 'mode', ['replace', 'append'] as const) ?? 'replace'
      const was = s.notes(m.id).mine
      // it read mentions as words (notesOut): those words link again
      const words = restoreMentions(was, md)
      // open in the window: its editor makes the change and saves, or its next save would undo it
      const here = await d.app.editNote(m.id, { kind: mode, markdown: words })
      if (here === 'busy') throw new Busy(BUSY)
      if (here === 'closed') saved('notes', d.app.setMyNotes(m.id, mode === 'append' && was.trim() ? `${was.replace(/\s+$/, '')}\n\n${words}` : words))
      if (here === 'done') s.settleNoteTasks(m.id)
      if (here === 'pending') return ok({ id: m.id, saving: true, note: 'Written in the note open in Yogurt; it is still being saved. Do not send it again.' })
      return ok({ id: m.id, myNotes: s.notesOut(m.id).mine })
    },
    async set_summary(a) {
      const m = meetingOf(a.id)
      if (m.state === 'recording') throw new Refusal('That meeting is recording. Its summary is written once it stops.')
      saved('summary', d.app.setSummary(m.id, str(a, 'markdown', { max: NOTES_MAX, required: true, keepSpace: true })!))
      return ok({ id: m.id, summary: s.notesOut(m.id).enhanced })
    },
    async rewrite_summary(a) {
      const m = meetingOf(a.id)
      if (m.state === 'recording') throw new Refusal('That meeting is recording. Its summary is written once it stops.')
      const instruction = str(a, 'instruction', { max: REWRITE_NOTE_MAX }) ?? ''
      if (d.app.rewriteSummary(m.id, instruction) === 'busy') throw new Refusal('Yogurt is still working on this meeting (its transcript or summary). Try again once it is done.')
      return d.app.notesReady() ? 'Yogurt is writing the summary again. get_meeting shows it once done, usually within a minute or two.'
        : "Yogurt will write the summary once its notes model has downloaded."
    },
    async start_recording(a) {
      const title = str(a, 'title', { max: TITLE_MAX })
      const eventId = str(a, 'event_id', { max: 1024 })
      const cur = d.app.recording()
      if (cur) throw new Refusal(`Yogurt is already recording ${JSON.stringify(cur.title)} (${cur.id}). Stop it first (stop_recording).`)
      const r = await d.app.startRecording({ ...(title ? { title } : {}), ...(eventId ? { eventId } : {}) })
      if ('error' in r) throw new Refusal(r.error === 'gone' ? 'That event is not coming up on the calendar any more. upcoming_meetings gives the events.' : "Yogurt couldn't start recording. Try again.")
      log(`start_recording made ${r.id}`)
      return ok({ ...summary(s.meeting(r.id)!), recording: true })
    },
    async pause_recording(a) {
      const m = recordingOf(a)
      if (!d.app.pauseRecording(m.id, true)) throw new Refusal('The recording is already paused.')
      return `Paused recording ${JSON.stringify(m.title)}.`
    },
    async resume_recording(a) {
      const m = recordingOf(a)
      if (!d.app.pauseRecording(m.id, false)) throw new Refusal('The recording is not paused.')
      return `Recording ${JSON.stringify(m.title)} again.`
    },
    async stop_recording(a) {
      const m = recordingOf(a)
      if (!d.app.stopRecording(m.id)) throw new Refusal("Yogurt couldn't stop the recording. Try again.")
      return `Stopped recording ${JSON.stringify(m.title)} (${m.id}). Yogurt is finishing the transcript and writing the summary: get_meeting shows them once done.`
    },
    async set_custom_words(a) {
      const words = list(a, 'words', { max: MAX_TERMS, required: true })!
      if (words.some((w) => typeof w !== 'string')) throw new Refusal('words must be a list of text.')
      return ok({ custom_words: d.app.setJargon(words as string[]) })
    },
    async set_spoken_language(a) {
      const v = oneOf(a, 'language', [...WHISPER_CODES, 'multi'] as const)
      if (!v) throw new Refusal('language is needed: "en", another language\'s code ("es", "de"…) or "multi".')
      d.app.setSpoken(v)
      return `Meetings are now heard as ${v === 'multi' ? 'any language' : `${spokenLanguageName(v, 'en')} only`}.`
    },
    async set_transcription_timing(a) {
      const value = oneOf(a, 'timing', ['live', 'after-call', 'manual'] as const)
      if (!value) throw new Refusal('timing is required.')
      d.app.setTranscriptionTiming(value)
      return `Transcription timing is now ${value} for future recordings.`
    },
    async set_summary_timing(a) {
      const value = oneOf(a, 'timing', ['after-call', 'manual'] as const)
      if (!value) throw new Refusal('timing is required.')
      d.app.setSummaryTiming(value)
      return `Summary timing is now ${value} for future recordings.`
    },
    async create_task(a) {
      const text = str(a, 'text', { max: 2000, required: true })!.replace(/\s+/g, ' ')
      const m = a.meeting == null ? undefined : meetingOf(a.meeting)
      if (m?.kind === 'day') throw new Refusal('That is a day\'s note: append_to_note with its date adds a "- [ ]" line there.')
      const when = dueOf(a), p = priorityOf(a)
      const t = s.createTask({ meetingId: m?.id ?? null, text, ...(when ? { dueAt: when.dueAt, hasDueTime: when.hasDueTime } : {}), ...(p === undefined ? {} : { priority: p }) })
      tasks()
      return ok(taskOut(s, t))
    },
    async update_task(a) {
      const t = taskOf(a)
      if (bool(a, 'trash')) {
        if (!s.deleteTask(t.id)) throw new Refusal("Yogurt couldn't move that task to the Trash. Try again.")
        tasks()
        return `Moved the task ${JSON.stringify(t.text)} to the task Trash. The person can restore it there.`
      }
      const patch: TaskPatch = {}
      const text = str(a, 'text', { max: 2000 })
      if (text !== undefined) { if (!text) throw new Refusal("text can't be blank."); patch.text = text.replace(/\s+/g, ' ') }
      const when = dueOf(a)
      if (when) { patch.dueAt = when.dueAt; patch.hasDueTime = when.hasDueTime }
      const p = priorityOf(a)
      if (p !== undefined) patch.priority = p
      const body = str(a, 'description', { max: 20_000, keepSpace: true })
      if (body !== undefined) patch.body = body.trim() ? body : null
      const waiting = bool(a, 'waiting')
      if (waiting !== undefined) patch.waiting = waiting
      if (!Object.keys(patch).length) throw new Refusal('Nothing to change: give text, due, priority, description, waiting or trash.')
      // new words for a line in a note open in the window: its editor writes them, or its next save would undo them
      const here = patch.text !== undefined && t.meetingId && t.anchor ? await d.app.editNote(t.meetingId, { kind: 'line', anchor: t.anchor, markdown: taskLineBody(t, patch.text) }) : 'closed'
      if (here === 'busy') throw new Busy(BUSY)
      const next = s.updateTask(t.id, patch, { written: here === 'done' || here === 'pending' })
      tasks()
      return ok(taskOut(s, next ?? t))
    },
    async complete_task(a) {
      const t = taskOf(a)
      const done = bool(a, 'done') ?? true
      if (!(await d.app.tickTask(t.id, done))) throw new Refusal("Yogurt couldn't tick that task. Try again.")
      return ok(taskOut(s, s.task(t.id) ?? { ...t, done }))
    },
    async append_to_note(a) {
      const md = str(a, 'markdown', { max: NOTES_MAX, required: true, keepSpace: true })!
      const date = str(a, 'date', { max: 16 })
      if (a.id == null && !date) throw new Refusal('id or date is needed.')
      if (date && noonOf(date) === undefined) throw new Refusal('date must be a day, like 2026-11-03.')
      if (date && s.dayNote(date, false)?.trashedAt != null) throw new Refusal("That day's note is in the Trash. The person can restore it there.")
      const m = date ? s.dayNote(date)! : meetingOf(a.id)
      const was = s.notes(m.id).mine
      // it read mentions as words (notesOut): those words link again
      const words = restoreMentions(was, md)
      // open in the window: its editor adds them and saves, or its next save would drop them
      const here = await d.app.editNote(m.id, { kind: 'append', markdown: words })
      if (here === 'busy') throw new Busy(BUSY)
      if (here === 'closed') saved('notes', d.app.setMyNotes(m.id, was.trim() ? `${was.replace(/\s+$/, '')}\n\n${words}` : words))
      // the editor saved it as typing, whose lines wait to hold still: these are tasks now, as with the note closed
      if (here === 'done') s.settleNoteTasks(m.id)
      tasks()
      // in the open note, still being saved: there already, so it must not be sent again
      if (here === 'pending') return ok({ id: m.id, added: true, saving: true, note: 'Added in the note open in Yogurt; it is still being saved. Do not send it again.' })
      return ok({ id: m.id, myNotes: s.notesOut(m.id).mine })
    },
    async set_summary_language(a) {
      const v = str(a, 'language', { max: 16 })
      if (v === undefined || (v !== '' && !isLocale(v))) throw new Refusal(`language must be one of: ${LOCALES.map((l) => `${l.id} (${l.english})`).join(', ')}, or "" for each meeting's own language.`)
      d.app.setSummaryLanguage(v)
      return v ? `New summaries are written in ${LOCALES.find((l) => l.id === v)!.english}.` : "New summaries are written in each meeting's own language."
    },
  }
}
