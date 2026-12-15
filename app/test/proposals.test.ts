import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProposals } from '../src/main/proposals'
import type { ProposedChange } from '../src/shared/types'
import { proposalTools } from '../src/main/library/proposalTools'
import { agentInstructions, agentProposalInstructions } from '../src/main/library/agentPrompt'
import { runAgent, type AgentModel } from '../src/main/library/agent'
import { TASK_TOOLS } from '../src/main/mcp/changes'
import { openStore, type Store } from '../src/main/store'
import { Library } from '../src/main/library/store'
import { createIndexer } from '../src/main/library/indexer'
import { createEmbedder } from '../src/main/library/embedder'
import { createQueue } from '../src/main/notes/queue'
import { FakeEngine } from '../src/main/notes/fake'
import { createAskTools } from '../src/main/library/agentTools'
import { hookConversations } from '../src/main/library/conversations'
import { now, seed } from './fixtures/askAgent'
import { setup } from './mcpRig'

/** Buddy's assistant proposes; the person applies exactly that, through the AI-app tool, or rejects it */
function rig(o: { confirm?: boolean; changes?: boolean } = {}) {
  const { store, mcp, older } = setup({ changes: false })
  const sent: ProposedChange[][] = []
  const run = vi.fn((tool: string, args: Record<string, unknown>) => mcp.run(tool, args))
  const proposals = createProposals({ store, run, send: (l) => sent.push(l), confirm: () => o.confirm ?? true, changes: () => o.changes ?? false, now: () => 42 })
  return { store, older, proposals, run, sent }
}

describe('proposed changes', () => {
  it('wait for the person: Apply runs exactly the proposed AI-app tool (even with AI apps\' changes off), Reject runs nothing', async () => {
    const { store, proposals, run, sent } = rig()
    const told = await proposals.propose('create_task', { text: 'Send the deck', due: '2026-11-03', priority: null, meeting: null })
    expect(told).toContain('waits for the person')
    const [p] = proposals.list()
    expect(p).toMatchObject({ tool: 'create_task', args: { text: 'Send the deck', due: '2026-11-03' }, subject: 'Send the deck', status: 'pending', createdAt: 42 })
    expect(store.tasks()).toEqual([])
    expect(await proposals.apply(p.id)).toBe(true)
    expect(run).toHaveBeenCalledExactlyOnceWith('create_task', { text: 'Send the deck', due: '2026-11-03' })
    expect(store.tasks().map((t) => t.text)).toEqual(['Send the deck'])
    expect(sent.at(-1)![0].status).toBe('applied')
    // applied once: a second click does nothing
    expect(await proposals.apply(p.id)).toBe(false)
    await proposals.propose('create_task', { text: 'Not this one' })
    const second = proposals.list()[0]
    expect(proposals.reject(second.id)).toBe(true)
    expect(proposals.list()[0].status).toBe('rejected')
    expect(await proposals.apply(second.id)).toBe(false)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('a delete only moves the task to the task Trash; a failed apply says why and can be tried again', async () => {
    const { store, proposals } = rig()
    const t = store.createTask({ text: 'Old idea' })
    await proposals.propose('update_task', { id: t.id, trash: true })
    const p = proposals.list()[0]
    expect(p.subject).toBe('Old idea')
    expect(await proposals.apply(p.id)).toBe(true)
    expect(store.trashedTasks().map((x) => x.id)).toEqual([t.id])
    expect(store.db.prepare('SELECT count(*) AS n FROM meeting_tasks WHERE id = ?').get(t.id)).toMatchObject({ n: 1 })
    // the task is gone by the time it is applied
    const u = store.createTask({ text: 'Another' })
    await proposals.propose('complete_task', { id: u.id })
    store.deleteTask(u.id)
    const q = proposals.list()[0]
    expect(await proposals.apply(q.id)).toBe(false)
    expect(proposals.list()[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('No task with id') })
  })

  it('refuses what is no proposal: other tools, unknown tasks, a task with no words', async () => {
    const { proposals } = rig()
    expect(await proposals.propose('trash_meeting', { id: 'x' })).toContain('not a change')
    expect(await proposals.propose('complete_task', { id: 'nope' })).toContain('No task with that id')
    expect(await proposals.propose('create_task', { text: ' ' })).toContain('needs the words')
    expect(proposals.list()).toEqual([])
  })

  it('with confirmation off, a proposal applies at once only while AI apps may make changes; it says Applied once it ran', async () => {
    const on = rig({ confirm: false, changes: true })
    expect(await on.proposals.propose('create_task', { text: 'Right away' })).toBe('Applied.')
    expect(on.proposals.list()[0].status).toBe('applied')
    expect(on.store.tasks().map((t) => t.text)).toEqual(['Right away'])
    const off = rig({ confirm: false, changes: false })
    expect(await off.proposals.propose('create_task', { text: 'Wait for me' })).toContain('waits for the person')
    expect(off.proposals.list()[0].status).toBe('pending')
    expect(off.store.tasks()).toEqual([])
  })

  it('moving a task to the Trash always waits for a click, whatever the settings', async () => {
    const { store, proposals, run } = rig({ confirm: false, changes: true })
    const t = store.createTask({ text: 'Old idea' })
    expect(await proposals.propose('update_task', { id: t.id, trash: true })).toContain('waits for the person')
    expect(proposals.list()[0].status).toBe('pending')
    expect(run).not.toHaveBeenCalled()
    expect(store.task(t.id)).toBeDefined()
  })

  it('an automatic apply that fails is told as failed, and the card says so', async () => {
    const { proposals, store, run } = rig({ confirm: false, changes: true })
    const t = store.createTask({ text: 'Soon gone' })
    run.mockResolvedValueOnce({ ok: false, text: "Yogurt couldn't tick that task. Try again." })
    expect(await proposals.propose('complete_task', { id: t.id })).toContain("Couldn't apply")
    expect(proposals.list()[0]).toMatchObject({ status: 'failed', error: expect.any(String) })
  })
})

describe('the assistant\'s change tools', () => {
  it('are the AI-app task tools, every argument the model writes, left-out ones as null', () => {
    expect(Object.keys(proposalTools)).toEqual(TASK_TOOLS.map((t) => t.name))
    const create = proposalTools.create_task.params as unknown as { properties: Record<string, object>; required: string[] }
    expect(create.required).toEqual(['text', 'due', 'priority', 'meeting'])
    expect(create.properties.text).toEqual({ type: 'string', description: expect.any(String) })
    expect(create.properties.priority).toEqual({ oneOf: [{ type: 'string', enum: ['none', 'high', 'medium', 'low'] }, { type: 'null' }] })
    expect(agentProposalInstructions).not.toContain('No create, update or delete tools are available.')
    expect(agentInstructions).toContain('No create, update or delete tools are available.')
  })

  const stores: Store[] = []
  afterEach(() => { stores.splice(0).forEach((s) => s.close()) })
  it('a change the model calls is proposed, never run, and the model is told it waits', async () => {
    const store = openStore(':memory:'); stores.push(store)
    seed(store)
    const library = new Library(store.db)
    const embedder = createEmbedder({ engine: new FakeEngine(), modelPath: () => undefined, id: 'fake', dims: 768 })
    const indexer = createIndexer({ store, library, embedder, queue: createQueue({ recording: () => false, smallMac: false }) })
    const propose = vi.fn(async () => 'Proposed. It waits for the person to apply or reject it.')
    let n = 0, offered: string[] = [], toldBack: unknown
    const model: AgentModel = { contextSize: 32768, count: async (texts) => texts.map((t) => Math.ceil(t.length / 3)), turn: async (req) => {
      if (++n === 1) { offered = Object.keys(req.tools ?? {}); return { text: '', history: req.history, calls: [{ name: 'create_task', args: { text: 'Send the deck', due: null, priority: null, meeting: null } }], read: 1, written: 1 } }
      const last = [...req.history].reverse().find((h) => h.type === 'model' && h.response.some((r) => typeof r !== 'string' && r.type === 'functionCall'))!
      toldBack = (last as { response: Array<{ result?: unknown }> }).response.find((r) => typeof r !== 'string')!.result
      return { text: 'I proposed a task to send the deck.', history: req.history, calls: [], read: 1, written: 1 }
    } }
    const got = await runAgent({ tools: createAskTools({ store, library, embedder, indexer }, { now }), model, question: 'Add a task to send the deck', history: [], now, propose })
    expect(offered).toEqual(expect.arrayContaining(['search_words', 'create_task', 'complete_task']))
    expect(propose).toHaveBeenCalledExactlyOnceWith('create_task', { text: 'Send the deck', due: null, priority: null, meeting: null })
    expect(toldBack).toBe('Proposed. It waits for the person to apply or reject it.')
    expect(store.tasks()).toEqual([])
    expect(got.answer).toBe('I proposed a task to send the deck.')
  })
})

describe('who may propose', () => {
  const opened: Store[] = []
  afterEach(() => { opened.splice(0).forEach((s) => s.close()) })
  it('only the person\'s own question in Ask: never another app\'s (MCP ask) nor a plain ask', async () => {
    const store = openStore(':memory:'); opened.push(store)
    const library = new Library(store.db), at = new Date(2026, 10, 25, 12).getTime()
    const meeting = store.createMeeting({ title: 'Standup', startedAt: at - 60000, endedAt: at, attendees: [], state: 'done', eventId: null, app: null })
    store.setNotes(meeting.id, { enhanced: 'The paper guide is ready.' })
    const embedder = createEmbedder({ engine: new FakeEngine(), modelPath: () => undefined, id: 'fake', dims: 768 })
    const queue = createQueue({ recording: () => false, smallMac: false })
    const indexer = createIndexer({ store, library, embedder, queue })
    await indexer.schedule()
    const offered: boolean[] = []
    const agent = vi.fn(async (req: Parameters<AgentModel['turn']>[0]) => {
      const can = !!req.tools && 'create_task' in req.tools
      if (req.tools) offered.push(can)
      return can && !req.history.some((h) => h.type === 'model' && h.response.some((r) => typeof r !== 'string'))
        ? { text: '', history: req.history, calls: [{ name: 'create_task', args: { text: 'Print the guide', due: null, priority: null, meeting: null } }], read: 1, written: 1 }
        : { text: 'The paper guide is ready. [1]', history: req.history, calls: [], read: 1, written: 1 }
    })
    const propose = vi.fn(async () => 'Proposed. It waits for the person to apply or reject it.')
    const api = hookConversations({ store, library, indexer, embedder, queue, propose, now: () => at, betaEnabled: () => true, agentEnabled: () => true,
      model: { llm: async () => ({ readAhead: async () => {}, contextSize: 32768, count: async (texts: string[]) => texts.map((s) => Math.ceil(s.length / 4)), chat: async () => '', agent }) as never },
      send: () => {}, sendList: () => {}, waitsForMeeting: () => false, waitsForModel: () => false })
    await api.ask(library.current([], true), 'What about Standup today?').done
    await api.askOnce('What about Standup today?', [])
    expect(propose).not.toHaveBeenCalled()
    expect(offered.length).toBeGreaterThan(1)
    expect(offered.every((x) => !x)).toBe(true)
    await api.ask(library.current([], true), 'Add a task to print the guide', { propose: true }).done
    expect(propose).toHaveBeenCalledExactlyOnceWith('create_task', { text: 'Print the guide', due: null, priority: null, meeting: null })
    expect(offered.at(-1)).toBe(true)
    expect(store.tasks()).toEqual([])
  })
})
