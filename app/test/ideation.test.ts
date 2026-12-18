import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { enhance, enhancePrompt, transcriptHead, type Llm } from '../src/main/notes/enhance'
import { IDEATION_SECTIONS, ideationPrompt } from '../src/main/notes/ideation'
import { IDEATION_FRAMEWORKS, isIdeationFramework, isNoteKind } from '../src/shared/ideation'

const cleanup: Array<() => unknown> = []
afterEach(() => { for (const f of cleanup.splice(0).reverse()) f() })
function newStore(): Store {
  const dir = mkdtempSync(join(tmpdir(), 'mb-ideation-'))
  const store = openStore(join(dir, 'yogurt.db'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => store.close())
  return store
}

const input = { transcript: 'You: what if onboarding started from the calendar', title: 'Onboarding', mine: '', language: 'English' }

describe('ideation summary prompts', () => {
  it('each framework asks for its own sections, in order, after the transcript (never a meeting\'s next steps)', () => {
    expect(IDEATION_FRAMEWORKS.map((f) => f.id)).toEqual(['brain_dump', 'scamper', 'first_principles', 'prompt_forge'])
    for (const { id } of IDEATION_FRAMEWORKS) {
      const p = ideationPrompt({ ...input, framework: id }, transcriptHead)
      expect(p.startsWith(transcriptHead + input.transcript)).toBe(true)
      const at = IDEATION_SECTIONS[id].map((s) => p.indexOf(`"## ${s}"`))
      expect(at.every((i) => i > 0)).toBe(true)
      expect([...at].sort((a, b) => a - b)).toEqual(at)
      expect(p).not.toContain('## Next steps')
    }
    expect(IDEATION_SECTIONS.brain_dump).toEqual(['Executive TL;DR', 'Core ideas & theses', 'Decisions in flight', 'Open questions', 'Next best step'])
    expect(IDEATION_SECTIONS.scamper).toEqual(['Substitute', 'Combine', 'Adapt', 'Modify', 'Put to another use', 'Eliminate', 'Reverse', 'Next best step'])
    expect(IDEATION_SECTIONS.first_principles).toEqual(['Stated assumptions', 'Fundamental truths', 'Rebuilt solution', 'Next best step'])
    const forge = ideationPrompt({ ...input, framework: 'prompt_forge' }, transcriptHead)
    for (const part of ['Role:', 'Goal:', 'Context:', 'Constraints:', 'Output format:', '{{placeholders}}']) expect(forge).toContain(part)
  })

  it('the meeting prompt hands over to the framework; a rewrite note still applies', () => {
    const p = enhancePrompt({ ...input, attendees: [], ideation: 'first_principles', note: 'shorter please' })
    expect(p.startsWith(transcriptHead + input.transcript)).toBe(true)
    expect(p).toContain('"## Stated assumptions"')
    expect(p).toContain('"shorter please"')
    expect(p).not.toContain('People invited')
  })

  it('an ideation summary never asks the model again for next steps', async () => {
    const prompts: string[] = []
    const llm: Llm = { contextSize: 32_000, count: async (t) => t.map((x) => Math.ceil(x.length / 4)), chat: async (prompt) => { prompts.push(prompt); return '## Executive TL;DR\nStart from the calendar.' } }
    const md = await enhance({ meeting: { title: 'Onboarding', attendees: [] }, mine: '', language: 'en', context: { ideation: 'brain_dump' },
      segments: [{ id: 1, meetingId: 'm', track: 'me', startMs: 0, endMs: 1000, text: 'what if onboarding started from the calendar', speaker: null }] }, llm, () => {})
    expect(md).toContain('Start from the calendar.')
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain('Executive TL;DR')
  })
})

describe('ideation notes in the store', () => {
  it('a note is a meeting unless marked; an ideation note keeps its framework (brain_dump when none)', () => {
    const store = newStore()
    const m = store.createMeeting({ title: '', startedAt: Date.now(), endedAt: null, eventId: null, app: null, attendees: [], state: 'done' })
    expect(store.meeting(m.id)?.noteKind).toBeUndefined()
    expect(store.setNoteKind(m.id, 'ideation')).toBe(true)
    expect(store.meeting(m.id)).toMatchObject({ noteKind: 'ideation', ideationFramework: 'brain_dump' })
    store.setNoteKind(m.id, 'ideation', 'scamper')
    expect(store.meeting(m.id)?.ideationFramework).toBe('scamper')
    expect(store.meetingCards({ limit: 10 }).find((c) => c.id === m.id)).toMatchObject({ noteKind: 'ideation', ideationFramework: 'scamper' })
    store.setNoteKind(m.id, 'meeting', 'scamper')
    expect(store.meeting(m.id)?.noteKind).toBeUndefined()
    expect(store.db.prepare('SELECT note_kind, ideation_framework FROM meetings WHERE id = ?').get(m.id)).toEqual({ note_kind: 'meeting', ideation_framework: null })
    expect(store.setNoteKind('missing', 'ideation')).toBe(false)
    expect([isNoteKind('ideation'), isNoteKind('day'), isIdeationFramework('scamper'), isIdeationFramework('swot')]).toEqual([true, false, true, false])
  })
})
