import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openStore } from '../src/main/store'
import { cardTitle } from '../src/renderer/src/screens/Notes'

it('a checklist reads as its words in a card preview', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mb-cards-'))
  const store = openStore(join(dir, 'yogurt.db'))
  try {
    const m = store.createMeeting({ title: 'New note', titleSource: 'generic', startedAt: Date.now(), endedAt: null, eventId: null, app: null, attendees: [], state: 'prepared' })
    store.setNotes(m.id, { mine: '- [ ] Book the venue\n- [x] Send invites\n1. [ ] Order cake' })
    expect(store.preview(m.id)).not.toMatch(/\[[ x]\]/)
    expect(store.preview(m.id)).toContain('Book the venue')
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('a note nobody titled reads by its first words; a titled one keeps its title', () => {
  expect(cardTitle({ title: 'New note', titleSource: 'generic', preview: 'Seeds to order before spring' })).toBe('Seeds to order before spring')
  expect(cardTitle({ title: 'New note', titleSource: 'generic', preview: 'one two three four five six seven eight' })).toBe('one two three four five six seven…')
  expect(cardTitle({ title: 'Garden', titleSource: 'user', preview: 'Seeds' })).toBe('Garden')
  expect(cardTitle({ title: 'New note', titleSource: 'generic', preview: '' })).toBe('New note')
})
