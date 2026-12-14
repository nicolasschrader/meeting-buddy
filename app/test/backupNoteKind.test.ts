import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { openStore } from '../src/main/store'
import { mergeBackup } from '../src/main/backup'

it('a backup from before notes had a kind brings its hand-written notes back as notes, and its meetings as meetings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mb-kind-'))
  try {
    const old = openStore(join(dir, 'old.db'))
    const base = { endedAt: null, app: null, attendees: [] }
    const note = old.createMeeting({ ...base, title: 'Ideas', startedAt: 1, eventId: null, state: 'prepared' })
    const prepared = old.createMeeting({ ...base, title: 'Standup', startedAt: 2, eventId: 'ev-1', state: 'prepared' })
    const done = old.createMeeting({ ...base, title: 'Call', startedAt: 3, eventId: null, state: 'done' })
    old.close()
    // what an older version wrote: no kind column
    const raw = new DatabaseSync(join(dir, 'old.db'))
    raw.exec('DROP INDEX IF EXISTS meetings_day; ALTER TABLE meetings DROP COLUMN kind')
    raw.close()
    const into = openStore(join(dir, 'into.db'))
    const from = new DatabaseSync(join(dir, 'old.db'))
    try {
      mergeBackup(into.db, from)
      const kind = (id: string) => String((into.db.prepare('SELECT kind FROM meetings WHERE id = ?').get(id) as { kind: string }).kind)
      expect([kind(note.id), kind(prepared.id), kind(done.id)]).toEqual(['note', 'meeting', 'meeting'])
    } finally { from.close(); into.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
