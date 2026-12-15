import { randomUUID } from 'node:crypto'
import type { ProposedChange } from '../shared/types'
import { TASK_TOOLS } from './mcp/changes'
import type { ToolRun } from './mcp/server'
import type { Store } from './store'

/** the change tools Buddy's assistant may propose: the AI-app ones for tasks and notes */
const TOOLS = new Set(TASK_TOOLS.map((t) => t.name))
/** the last this many proposals stay on the card, applied or not */
const KEPT = 20

/**
 * Changes Buddy's assistant proposes, shown in the AI panel to apply or reject. Apply runs exactly the proposed call
 * through the AI-app tool (mcp/changes.ts), so it changes what Settings' own buttons change and deletes nothing for
 * good: a task only goes to the task Trash. With confirmation off (Settings › AI) a proposal is applied at once, but
 * only while "Let AI apps make changes" is on, and never a move to the Trash: that always waits for a click.
 * Kept in memory: a restart drops what was not applied.
 */
export function createProposals(d: {
  store: Pick<Store, 'task' | 'meeting'>
  run(tool: string, args: Record<string, unknown>): Promise<ToolRun>
  send(list: ProposedChange[]): void
  /** Settings › AI "Ask before applying changes": on unless turned off */
  confirm(): boolean
  /** Settings › AI apps "Let AI apps make changes" */
  changes(): boolean
  now?(): number
}) {
  let list: ProposedChange[] = []
  const changed = () => d.send(list.map((p) => ({ ...p })))
  const subjectOf = (tool: string, a: Record<string, unknown>) => {
    if (tool === 'create_task') return String(a.text ?? '')
    if (tool === 'append_to_note') return typeof a.date === 'string' ? a.date : (typeof a.id === 'string' && d.store.meeting(a.id)?.title) || ''
    return typeof a.id === 'string' ? d.store.task(a.id)?.text ?? '' : ''
  }
  async function apply(id: string): Promise<boolean> {
    const p = list.find((x) => x.id === id && (x.status === 'pending' || x.status === 'failed'))
    if (!p) return false
    p.status = 'applying'; delete p.error; changed()
    const r = await d.run(p.tool, p.args)
    p.status = r.ok ? 'applied' : 'failed'
    if (!r.ok) p.error = r.text
    changed()
    return r.ok
  }
  return {
    list: () => list.map((p) => ({ ...p })),
    /** what the model is told back, once an automatic apply has run */
    async propose(tool: string, raw: unknown): Promise<string> {
      if (!TOOLS.has(tool)) return `${tool} is not a change Buddy can propose.`
      // the model's grammar writes every argument: null ones were left out
      const args = Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}).filter(([, v]) => v !== null && v !== undefined))
      if (tool !== 'create_task' && tool !== 'append_to_note' && !(typeof args.id === 'string' && d.store.task(args.id))) return 'No task with that id. Use an id from the tasks you read.'
      if (tool === 'create_task' && !(typeof args.text === 'string' && args.text.trim())) return 'create_task needs the words of the task.'
      const target = tool === 'create_task' && typeof args.meeting === 'string' ? d.store.meeting(args.meeting)?.title : undefined
      const p: ProposedChange = { id: randomUUID(), tool: tool as ProposedChange['tool'], args, subject: subjectOf(tool, args), ...(target ? { target } : {}), status: 'pending', createdAt: (d.now ?? Date.now)() }
      list = [p, ...list].slice(0, KEPT)
      changed()
      if (d.confirm() || !d.changes() || args.trash === true) return 'Proposed. It waits for the person to apply or reject it.'
      return await apply(p.id) ? 'Applied.' : `Couldn't apply it: ${list.find((x) => x.id === p.id)?.error ?? 'try again'}`
    },
    apply,
    reject(id: string): boolean {
      const p = list.find((x) => x.id === id && (x.status === 'pending' || x.status === 'failed'))
      if (!p) return false
      p.status = 'rejected'; delete p.error
      changed()
      return true
    },
  }
}
export type Proposals = ReturnType<typeof createProposals>
