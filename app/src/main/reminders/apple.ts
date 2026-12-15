import { osascript, type ScriptRunner } from '../tasks'
import { RemindersError, type ReminderItem, type RemindersBackend, type ReminderWrite } from './sync'

/**
 * Reminders.app through JavaScript for Automation. Each script is a constant: the list's name and every reminder's
 * words arrive as JSON in one environment variable (MB_PAYLOAD) read by the script itself, so nothing a task says can
 * become code. The answer is JSON on stdout.
 */
const READ_ENV = `ObjC.import('Foundation')
const payload = JSON.parse(ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey('MB_PAYLOAD')) || '{}')
const app = Application('Reminders')
function listNamed(name, make) {
  const found = app.lists.whose({ name: name })
  if (found.length) return { list: found[0], created: false }
  if (!make) return { list: null, created: false }
  const list = app.List({ name: name })
  app.lists.push(list)
  return { list: list, created: true }
}
const ms = (d) => (d ? d.getTime() : null)`

export const LISTS_SCRIPT = `${READ_ENV}
JSON.stringify(app.lists.name())`

export const READ_SCRIPT = `${READ_ENV}
const got = listNamed(payload.list, true)
const rs = got.list.reminders
const ids = rs.id(), names = rs.name(), bodies = rs.body(), done = rs.completed(), dues = rs.dueDate(), allDays = rs.alldayDueDate(), prios = rs.priority()
JSON.stringify({ created: got.created, items: ids.map((id, i) => ({ id: id, title: names[i] || '', notes: bodies[i] || '', completed: !!done[i],
  due: ms(allDays[i]) != null ? ms(allDays[i]) : ms(dues[i]), allDay: allDays[i] != null, priority: prios[i] || 0 })) })`

export const WRITE_SCRIPT = `${READ_ENV}
const list = listNamed(payload.list, true).list
const made = {}
const at = (v) => (v == null ? null : new Date(v))
function setDue(r, due, allDay) {
  if (due == null) { r.dueDate = null; return }
  if (allDay) r.alldayDueDate = at(due); else r.dueDate = at(due)
}
for (const op of payload.ops) {
  if (op.op === 'create') {
    const r = app.Reminder({ name: op.title, body: op.notes, priority: op.priority })
    list.reminders.push(r)
    if (op.due != null) setDue(r, op.due, op.allDay)
    if (op.completed) r.completed = true
    made[op.ref] = r.id()
    continue
  }
  const found = list.reminders.whose({ id: op.id })
  if (!found.length) continue
  const r = found[0]
  if (op.op === 'delete') { app.delete(r); continue }
  if (op.title !== undefined) r.name = op.title
  if (op.notes !== undefined) r.body = op.notes
  if (op.priority !== undefined) r.priority = op.priority
  if ('due' in op) setDue(r, op.due, op.allDay)
  if (op.completed !== undefined) r.completed = op.completed
}
JSON.stringify(made)`

/** JSON escapes every control character (a NUL too, which would end an environment value): the payload arrives whole */
const env = (payload: unknown) => ({ MB_PAYLOAD: JSON.stringify(payload) })
const args = (script: string) => ['-l', 'JavaScript', '-e', script]

export const remindersFailure = (e: unknown): RemindersError => {
  const msg = e instanceof Error ? e.message : String(e)
  return /not allowed|-1743|not authorized|not permitted/i.test(msg)
    ? new RemindersError('denied', 'Meeting Buddy is not allowed to control Reminders. Allow it in System Settings → Privacy & Security → Automation.')
    : new RemindersError('failed', msg.slice(0, 300) || 'Reminders did not answer.')
}

async function run(runner: ScriptRunner, script: string, payload: unknown): Promise<unknown> {
  let out: string
  try { out = await runner(args(script), env(payload)) } catch (e) { throw remindersFailure(e) }
  try { return JSON.parse(out) } catch { throw new RemindersError('failed', 'Reminders gave an answer Meeting Buddy could not read.') }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const itemOf = (r: unknown): ReminderItem | null => {
  if (!r || typeof r !== 'object') return null
  const o = r as Record<string, unknown>
  if (typeof o.id !== 'string' || !o.id) return null
  const priority = num(o.priority) ?? 0
  return { id: o.id, title: typeof o.title === 'string' ? o.title : '', notes: typeof o.notes === 'string' ? o.notes : '', completed: o.completed === true,
    due: num(o.due), allDay: o.allDay === true && num(o.due) != null, priority: priority >= 0 && priority <= 9 ? Math.round(priority) : 0 }
}

/** the Mac's Reminders; unsupported anywhere else */
export function appleReminders(o: { runner?: ScriptRunner; platform?: string } = {}): RemindersBackend & { lists(): Promise<string[]> } {
  const runner = o.runner ?? osascript
  const mac = () => { if ((o.platform ?? process.platform) !== 'darwin') throw new RemindersError('unsupported', 'Apple Reminders needs macOS.') }
  return {
    async lists() {
      mac()
      const got = await run(runner, LISTS_SCRIPT, {})
      return Array.isArray(got) ? [...new Set(got.filter((n): n is string => typeof n === 'string' && !!n.trim()))] : []
    },
    async read(list) {
      mac()
      const got = await run(runner, READ_SCRIPT, { list }) as { created?: unknown; items?: unknown } | null
      if (!got || !Array.isArray(got.items)) throw new RemindersError('failed', 'Reminders gave an answer Meeting Buddy could not read.')
      const items = got.items.map(itemOf)
      // one unreadable reminder would look deleted (its task binned): the whole read counts as failed instead
      if (items.some((i) => !i)) throw new RemindersError('failed', 'Reminders gave an answer Meeting Buddy could not read.')
      return { items: items as ReminderItem[], created: got.created === true }
    },
    async write(list, ops: ReminderWrite[]) {
      mac()
      const got = await run(runner, WRITE_SCRIPT, { list, ops })
      return got && typeof got === 'object' && !Array.isArray(got)
        ? Object.fromEntries(Object.entries(got).filter(([, id]) => typeof id === 'string' && id)) as Record<string, string> : {}
    },
  }
}

/** Reminders kept in memory: fake mode (tests, demos) never drives Reminders.app */
export function memoryReminders(seed: Record<string, ReminderItem[]> = {}): RemindersBackend & { lists(): Promise<string[]>; data: Map<string, ReminderItem[]> } {
  const data = new Map(Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ ...r }))]))
  let next = 0
  return {
    data,
    async lists() { return [...data.keys()] },
    async read(list) {
      const created = !data.has(list)
      if (created) data.set(list, [])
      return { items: data.get(list)!.map((r) => ({ ...r })), created }
    },
    async write(list, ops) {
      if (!data.has(list)) data.set(list, [])
      const items = data.get(list)!, made: Record<string, string> = {}
      for (const op of ops) {
        if (op.op === 'create') {
          const { op: _op, ref, ...fields } = op
          const id = `x-apple-reminder://fake-${++next}`
          items.push({ id, ...fields })
          made[ref] = id
          continue
        }
        const at = items.findIndex((r) => r.id === op.id)
        if (at < 0) continue
        if (op.op === 'delete') { items.splice(at, 1); continue }
        const { op: _op, id: _id, ...fields } = op
        items[at] = { ...items[at], ...fields }
      }
      return made
    },
  }
}
