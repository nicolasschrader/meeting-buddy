/** One step of a multi-step task */
export type Subtask = { id: string; text: string; done: boolean }
/** Eisenhower matrix: urgent+important, important, urgent, neither */
export type TaskUrgency = 'do_first' | 'schedule' | 'delegate' | 'backlog'

export const TASK_URGENCIES: readonly TaskUrgency[] = ['do_first', 'schedule', 'delegate', 'backlog']
export const isTaskUrgency = (v: unknown): v is TaskUrgency => TASK_URGENCIES.includes(v as TaskUrgency)

export const MAX_SUBTASKS = 50
const SUBTASK_TEXT = 500
const SUBTASK_ID = /^[\w-]{1,64}$/

/**
 * Subtasks from the window, the database or a synced record, cleaned: at most MAX_SUBTASKS, each with an id
 * (newId for one without), words on one line and a done flag. undefined: not a list at all.
 */
export function cleanSubtasks(raw: unknown, newId: () => string): Subtask[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  const out: Subtask[] = []
  for (const s of raw) {
    if (out.length >= MAX_SUBTASKS) break
    if (!s || typeof s !== 'object') continue
    const o = s as Record<string, unknown>
    const text = typeof o.text === 'string' ? o.text.replace(/\s+/g, ' ').trim().slice(0, SUBTASK_TEXT) : ''
    if (!text) continue
    let id = typeof o.id === 'string' && SUBTASK_ID.test(o.id) ? o.id : newId()
    if (seen.has(id)) id = newId()
    seen.add(id)
    out.push({ id, text, done: o.done === true })
  }
  return out
}

/** a subtasks column as saved: a JSON list, read leniently (a broken one reads as none) */
export function readSubtasks(json: unknown): Subtask[] {
  if (json == null || json === '') return []
  try { return (cleanSubtasks(JSON.parse(String(json)), () => '') ?? []).filter((s) => s.id) } catch { return [] }
}
