import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openStore, type Store } from '../src/main/store'
import { appUrl, deepLinkRoute, linksIn, parseAppUrl, personAddress, personOfRoute, plainMentions, restoreMentions, routeOf } from '../src/shared/links'
import { docToMd, mdToDoc, notesWithoutAnchors } from '../src/shared/markdown'
import { isAppRoute } from '../src/shared/routes'
import { applyOp, notesHash } from '../src/main/companion/records'
import { createDeepLinks, deepLinkIn } from '../src/main/deepLink'
import { mergePeople } from '../src/main/people'
import { extractNoteTasks } from '../src/main/tasks'

/** the notes index as builds up to version 5 create it (committed store.ts) */
const OLD_NOTES_INDEX = `
      CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(mine, enhanced, content='notes', content_rowid='id');
      CREATE TRIGGER IF NOT EXISTS notes_ai AFTER INSERT ON notes BEGIN
        INSERT INTO notes_fts(rowid, mine, enhanced) VALUES (new.id, new.mine, new.enhanced); END;
      CREATE TRIGGER IF NOT EXISTS notes_ad AFTER DELETE ON notes BEGIN
        INSERT INTO notes_fts(notes_fts, rowid, mine, enhanced) VALUES ('delete', old.id, old.mine, old.enhanced); END;
      CREATE TRIGGER IF NOT EXISTS notes_au AFTER UPDATE ON notes BEGIN
        INSERT INTO notes_fts(notes_fts, rowid, mine, enhanced) VALUES ('delete', old.id, old.mine, old.enhanced);
        INSERT INTO notes_fts(rowid, mine, enhanced) VALUES (new.id, new.mine, new.enhanced); END;`

let store: Store
beforeEach(() => { store = openStore(':memory:') })
const base = { endedAt: 2000, eventId: null, app: null, state: 'done' as const }
const meeting = (title: string, attendees: Array<{ name: string; email: string | null }> = [], startedAt = 1000) => store.createMeeting({ ...base, title, startedAt, attendees })

describe('app addresses', () => {
  it('build and read back meetings, notes and people; anything else is refused', () => {
    expect(appUrl({ kind: 'meeting', id: 'abc-123' })).toBe('meetingbuddy://meeting/abc-123')
    expect(appUrl({ kind: 'person', id: "o'neil(x)@example.com" })).toBe('meetingbuddy://person/o%27neil%28x%29%40example.com')
    expect(parseAppUrl(appUrl({ kind: 'person', id: "o'neil(x)@example.com" }))).toEqual({ kind: 'person', id: "o'neil(x)@example.com" })
    expect(parseAppUrl('meetingbuddy://NOTE/n1/')).toEqual({ kind: 'note', id: 'n1' })
    expect(parseAppUrl('meetingbuddy://meeting/abc?t=1200')).toEqual({ kind: 'meeting', id: 'abc' })
    for (const bad of ['https://meeting/abc', 'meetingbuddy://folder/x', 'meetingbuddy://meeting/../../etc', 'meetingbuddy://meeting/a%2Fb', 'meetingbuddy://person/nobody',
      'meetingbuddy://meeting/%E0%A4%A', 'meetingbuddy://meeting/', 42, null]) expect(parseAppUrl(bad)).toBeNull()
  })

  it('open only routes the window may go to', () => {
    expect(deepLinkRoute('meetingbuddy://meeting/abc')).toBe('/note/abc')
    expect(deepLinkRoute('meetingbuddy://note/abc')).toBe('/note/abc')
    const person = deepLinkRoute('meetingbuddy://person/Ann%40Example.com')!
    expect(person).toBe('/person/ann%40example.com')
    expect(isAppRoute(person)).toBe(true)
    expect(personOfRoute(person)).toBe('ann@example.com')
    expect(deepLinkRoute('meetingbuddy://settings/x')).toBeNull()
    expect(isAppRoute('/person/a b')).toBe(false)
    expect(isAppRoute('/people')).toBe(true)
    expect(routeOf({ kind: 'note', id: 'n' })).toBe('/note/n')
  })
})

describe('the deep link handler', () => {
  it('finds the address among launch arguments', () => {
    expect(deepLinkIn(['/Applications/Meeting Buddy', '--hidden', 'meetingbuddy://meeting/abc'])).toBe('meetingbuddy://meeting/abc')
    expect(deepLinkIn(['/Applications/Meeting Buddy', '--hidden'])).toBeUndefined()
  })

  it('holds the last address until ready, then opens it; a refused one opens nothing', () => {
    const open = vi.fn()
    const links = createDeepLinks({ open, exists: () => true })
    expect(links.receive('meetingbuddy://meeting/first')).toBe(true)
    expect(links.receive('meetingbuddy://note/second')).toBe(true)
    expect(open).not.toHaveBeenCalled()
    links.ready()
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('/note/second')
    expect(links.receive('javascript:alert(1)')).toBe(false)
    expect(links.receive('meetingbuddy://person/ann%40example.com')).toBe(true)
    expect(open).toHaveBeenLastCalledWith('/person/ann%40example.com')
    expect(open).toHaveBeenCalledTimes(2)
  })
})

describe('mentions in Markdown', () => {
  const md = '- [ ] Ask [Ann Lee](meetingbuddy://person/ann%40example.com) about [Design \\[v2\\] review](meetingbuddy://meeting/m-1) ^tabcd1234'

  it('round-trip through the editor with the task anchor kept', () => {
    const doc = mdToDoc(md, { rich: true, tables: true })
    const item = doc.content![0].content![0]
    expect(item.attrs).toEqual({ checked: false, anchor: 'abcd1234' })
    expect(item.content![0].content!.find((n) => n.text === 'Ann Lee')!.marks).toEqual([{ type: 'link', attrs: { href: 'meetingbuddy://person/ann%40example.com' } }])
    expect(docToMd(doc)).toBe(md)
  })

  it('are indexed once per target, a meeting and a note alike, and read as words where they leave the app', () => {
    expect(linksIn(`${md}\nAgain [Ann](meetingbuddy://person/ann%40example.com), [a note](meetingbuddy://note/n-2), [web](https://example.com), [bad](meetingbuddy://meeting/a%2Fb)`))
      .toEqual([{ toKind: 'person', toId: 'ann@example.com' }, { toKind: 'meeting', toId: 'm-1' }, { toKind: 'meeting', toId: 'n-2' }])
    expect(plainMentions(md)).toBe('- [ ] Ask Ann Lee about Design \\[v2\\] review ^tabcd1234')
    expect(plainMentions('[web](https://example.com)')).toBe('[web](https://example.com)')
    expect(notesWithoutAnchors({ mine: md, enhanced: null })).toEqual({ mine: '- [ ] Ask Ann Lee about Design \\[v2\\] review', enhanced: null })
    expect(notesWithoutAnchors({ mine: md, enhanced: null }, { links: true }).mine).toBe(md.replace(' ^tabcd1234', ''))
  })

  it('leave a task line its plain words', () => {
    expect(extractNoteTasks(md).map((t) => t.text)).toEqual(['Ask Ann Lee about Design [v2] review'])
  })
})

describe('backlinks', () => {
  it('follow every save of either side, leave out the Trash and a note linking itself, and go with the target', () => {
    const target = meeting('Design review'), a = meeting('Weekly sync', [], 2000), b = meeting('Planning', [], 3000)
    store.setNotes(a.id, { mine: `See [Design review](${appUrl({ kind: 'meeting', id: target.id })}) and [me](${appUrl({ kind: 'meeting', id: a.id })})` })
    store.setNotes(b.id, { enhanced: `- [Design review](${appUrl({ kind: 'note', id: target.id })}) with [Ann](meetingbuddy://person/ann%40example.com)` })
    expect(store.backlinks('meeting', target.id).map((l) => l.title)).toEqual(['Planning', 'Weekly sync'])
    expect(store.backlinks('meeting', a.id)).toEqual([])
    expect(store.backlinks('person', 'ANN@example.com').map((l) => l.id)).toEqual([b.id])
    // the mention removed: the link goes
    store.setNotes(a.id, { mine: 'Nothing here' })
    expect(store.backlinks('meeting', target.id).map((l) => l.title)).toEqual(['Planning'])
    store.trashMeeting(b.id)
    expect(store.backlinks('meeting', target.id)).toEqual([])
    store.db.prepare('DELETE FROM meetings WHERE id = ?').run(b.id)
    expect(store.db.prepare('SELECT count(*) AS n FROM meeting_links').get()).toEqual({ n: 0 })
  })

  it('a phone edit keeps the mention and its link', () => {
    const target = meeting('Design review'), m = meeting('Sync', [], 2000)
    const link = `[Design review](${appUrl({ kind: 'meeting', id: target.id })})`
    store.setNotes(m.id, { mine: `desk ${link}` })
    const phoneSees = store.notesOut(m.id, { links: true }).mine
    expect(phoneSees).toBe(`desk ${link}`)
    applyOp(store, { kind: 'setMine', meetingId: m.id, text: `${phoneSees} and more`, baseHash: notesHash(phoneSees) }, { notesRewrite: (id, mine) => store.setNotes(id, { mine }), nowMs: () => 5000 })
    expect(store.notes(m.id).mine).toBe(`desk ${link} and more`)
    expect(store.backlinks('meeting', target.id).map((l) => l.id)).toEqual([m.id])
    // everywhere else it reads as words
    expect(store.notesOut(m.id).mine).toBe('desk Design review and more')
  })

  it('a database from before the index is indexed once, and gets the people fields', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'yogurt-links-')), 'yogurt.db')
    const first = openStore(file)
    const target = first.createMeeting({ ...base, title: 'Target', startedAt: 1, attendees: [] })
    const source = first.createMeeting({ ...base, title: 'Source', startedAt: 2, attendees: [] })
    first.db.exec(`DROP TABLE meeting_links; PRAGMA user_version = 4`)
    first.db.prepare('UPDATE notes SET mine = ? WHERE meeting_id = ?').run(`[Target](meetingbuddy://meeting/${target.id})`, source.id)
    first.db.prepare('INSERT OR IGNORE INTO notes (meeting_id, mine) VALUES (?, ?)').run(source.id, `[Target](meetingbuddy://meeting/${target.id})`)
    first.db.close()
    const again = openStore(file)
    expect(again.db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 6 })
    expect(again.backlinks('meeting', target.id).map((l) => l.id)).toEqual([source.id])
    const cols = (again.db.prepare('PRAGMA table_info(people)').all() as Array<{ name: string }>).map((c) => c.name)
    expect(cols).toEqual(expect.arrayContaining(['company', 'role', 'phone', 'notes_md', 'favorited_at']))
    again.db.close()
  })
})

describe('people', () => {
  it('lists attendees and task owners; a person page has their meetings and open tasks; fields save', () => {
    const one = meeting('Budget review', [{ name: 'Ann Lee', email: 'ann@acme.com' }, { name: 'Bo Park', email: null }], 1000)
    const two = meeting('Pricing', [{ name: 'Ann Lee', email: 'Ann@acme.com' }], 2000)
    meeting('Other', [{ name: 'Cy Dee', email: 'cy@example.com' }], 3000)
    const mine = store.createTask({ meetingId: two.id, text: 'Send the quote' })
    store.createTask({ meetingId: null, text: 'Call back', owner: 'Dana Fox', email: 'dana@fox.io' })
    const theirs = store.createTask({ meetingId: null, text: 'Share the deck', owner: 'Ann Lee', email: 'ann@acme.com' })
    store.setTaskDone(store.createTask({ meetingId: one.id, text: 'Done already' }).id, true)
    const list = store.peopleList()
    expect(list.map((p) => [p.name, p.email, p.meetings])).toEqual([['Ann Lee', 'ann@acme.com', 2], ['Cy Dee', 'cy@example.com', 1], ['Bo Park', null, 1], ['Dana Fox', 'dana@fox.io', 0]])
    // the page's rule: theirs by address, and the open ones of meetings they were at
    expect(list[0]).toMatchObject({ domain: 'acme.com', openTasks: 2 })
    const ann = store.person('ANN@acme.com')!
    expect(ann.meetings.map((m) => m.title)).toEqual(['Pricing', 'Budget review'])
    expect(ann.tasks.map((t) => t.id).sort()).toEqual([mine.id, theirs.id].sort())
    expect(store.person('nobody@acme.com')).toBeUndefined()
    expect(store.updatePerson('ann@acme.com', { company: ' Acme Inc ', role: 'CFO', phone: '', notes: 'Prefers email' })).toBe(true)
    expect(store.person('ann@acme.com')).toMatchObject({ company: 'Acme Inc', role: 'CFO', phone: null, notes: 'Prefers email' })
    expect(store.peopleList()[0]).toMatchObject({ company: 'Acme Inc', role: 'CFO' })
    // known only from a task: gets a row of their own
    expect(store.updatePerson('dana@fox.io', { role: 'Founder' })).toBe(true)
    expect(store.person('dana@fox.io')).toMatchObject({ name: 'Dana Fox', role: 'Founder' })
    expect(store.updatePerson('nobody@acme.com', { role: 'x' })).toBe(false)
  })

  it('@ offers people with an address, then meetings and notes by title, never the Trash', () => {
    meeting('Design review', [{ name: 'Ann Lee', email: 'ann@acme.com' }, { name: 'Bo Park', email: null }])
    const gone = meeting('Design old', [], 500)
    store.trashMeeting(gone.id)
    expect(store.linkSuggestions('').map((s) => [s.kind, s.title])).toEqual([['person', 'Ann Lee'], ['meeting', 'Design review']])
    expect(store.linkSuggestions('desi').map((s) => s.title)).toEqual(['Design review'])
    expect(store.linkSuggestions('ann').map((s) => s.id)).toEqual(['ann@acme.com'])
    expect(store.linkSuggestions('100%_')).toEqual([])
  })

  it('a backup brings a person\'s fields only where this Mac has none', () => {
    meeting('Here', [{ name: 'Ann Lee', email: 'ann@acme.com' }])
    store.updatePerson('ann@acme.com', { role: 'CFO' })
    const other = new DatabaseSync(':memory:')
    other.exec(`CREATE TABLE people (email TEXT PRIMARY KEY, display_name TEXT, seen_names TEXT NOT NULL DEFAULT '[]', first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, company TEXT, role TEXT, phone TEXT, notes_md TEXT, favorited_at INTEGER);
      INSERT INTO people VALUES ('ann@acme.com', NULL, '["Ann Lee"]', 1, 2, 'Acme', 'CEO', '+1 555', NULL, NULL)`)
    mergePeople(store.db, other)
    expect(store.person('ann@acme.com')).toMatchObject({ company: 'Acme', role: 'CFO', phone: '+1 555' })
  })
})

describe('gate 7 fixes', () => {
  it('a link whose words are the address itself (a pasted address) leaves as nothing', () => {
    const md = 'See [meetingbuddy://person/ann%40example.com](meetingbuddy://person/ann%40example.com) and [Ann](meetingbuddy://person/ann%40example.com)'
    expect(plainMentions(md)).toBe('See  and Ann')
    const store = openStore(':memory:')
    const m = store.createMeeting({ ...base, title: 'Pasted', startedAt: 1, attendees: [] })
    store.setNotes(m.id, { mine: md })
    expect(store.notesOut(m.id).mine).not.toContain('meetingbuddy')
  })

  it('search reads a mention as its words: an address never matches', () => {
    const target = meeting('Design review', [], 1), src = meeting('Sync', [], 2)
    store.setNotes(src.id, { mine: `Budget with [Ann Lee](meetingbuddy://person/ann%40example.com), see [Design review](${appUrl({ kind: 'meeting', id: target.id })})` })
    for (const q of ['meetingbuddy', 'per', 'com', '40example', target.id.slice(0, 8)]) expect(store.searchPage(q, 10).hits.map((h) => h.meetingId), q).not.toContain(src.id)
    expect(store.searchPage('budget', 10).hits.map((h) => h.meetingId)).toContain(src.id)
    expect(store.searchPage('Ann', 10).hits.map((h) => h.meetingId)).toContain(src.id)
    // the highlight lands on the words themselves
    expect(store.searchPage('Lee', 10).hits.find((h) => h.meetingId === src.id)?.parts.filter((p) => p.hit).map((p) => p.text)).toEqual(['Lee'])
  })

  it('a database indexed before is indexed again once, by the words', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'yogurt-links-fts-')), 'yogurt.db')
    const first = openStore(file)
    const src = first.createMeeting({ ...base, title: 'Source', startedAt: 2, attendees: [] })
    first.setNotes(src.id, { mine: 'Lunch with [Ann](meetingbuddy://person/ann%40example.com)' })
    // as version 5 left it: the raw Markdown in the index
    first.db.exec(`DROP TRIGGER notes_ai; DROP TRIGGER notes_ad; DROP TRIGGER notes_au; DROP TABLE notes_fts;
      ${OLD_NOTES_INDEX}
      INSERT INTO notes_fts(notes_fts) VALUES ('rebuild'); PRAGMA user_version = 5`)
    expect(first.searchPage('meetingbuddy', 10).hits.length).toBe(1)
    first.db.close()
    const again = openStore(file)
    expect(again.searchPage('meetingbuddy', 10).hits).toEqual([])
    expect(again.searchPage('lunch', 10).hits.map((h) => h.meetingId)).toEqual([src.id])
    again.db.exec("INSERT INTO notes_fts(notes_fts) VALUES ('integrity-check')")
    again.db.close()
  })

  it('an older build on the same profile still saves, searches and deletes notes; the next save here has the words again', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'yogurt-links-old-')), 'yogurt.db')
    const now = openStore(file)
    const kept = now.createMeeting({ ...base, title: 'Kept', startedAt: 1, attendees: [] }), gone = now.createMeeting({ ...base, title: 'Gone', startedAt: 2, attendees: [] })
    now.setNotes(kept.id, { mine: 'Lunch with [Ann](meetingbuddy://person/ann%40example.com)' })
    now.setNotes(gone.id, { mine: 'budget' })
    now.db.close()
    // what the committed build runs on the file: its schema (a no-op here), a save, a search, a delete; no functions of ours
    const old = new DatabaseSync(file)
    old.exec(`PRAGMA foreign_keys = ON; ${OLD_NOTES_INDEX}`)
    old.prepare('INSERT INTO notes (meeting_id, mine, enhanced, edited) VALUES (?, ?, ?, ?) ON CONFLICT(meeting_id) DO UPDATE SET mine = excluded.mine, enhanced = excluded.enhanced, edited = excluded.edited')
      .run(kept.id, 'Dinner with [Ann](meetingbuddy://person/ann%40example.com)', null, 0)
    expect(old.prepare(`SELECT r.meeting_id, highlight(notes_fts, 0, '[', ']') AS h FROM notes_fts JOIN notes r ON r.id = notes_fts.rowid WHERE notes_fts MATCH ?`).all('mine: "dinner"'))
      .toEqual([{ meeting_id: kept.id, h: '[Dinner] with [Ann](meetingbuddy://person/ann%40example.com)' }])
    old.prepare('DELETE FROM meetings WHERE id = ?').run(gone.id)
    expect(old.prepare(`SELECT rowid FROM notes_fts WHERE notes_fts MATCH 'budget'`).all()).toEqual([])
    old.close()
    const back = openStore(file)
    back.setNotes(kept.id, { mine: back.notes(kept.id).mine })
    expect(back.searchPage('meetingbuddy', 10).hits).toEqual([])
    expect(back.searchPage('dinner', 10).hits.map((h) => h.meetingId)).toEqual([kept.id])
    back.db.exec("INSERT INTO notes_fts(notes_fts) VALUES ('integrity-check')")
    back.db.close()
  })

  it('the words an AI app writes back get their mentions again', () => {
    const was = 'Prep [Design \\[v2\\] review](meetingbuddy://meeting/m-1) with [Ann Lee](meetingbuddy://person/ann%40example.com) and [Ann Lee](meetingbuddy://person/ann%40example.com)'
    expect(restoreMentions(was, 'Prep Design \\[v2\\] review with Ann Lee and Ann Lee, then Ann Leeds')).toBe(
      'Prep [Design \\[v2\\] review](meetingbuddy://meeting/m-1) with [Ann Lee](meetingbuddy://person/ann%40example.com) and [Ann Lee](meetingbuddy://person/ann%40example.com), then Ann Leeds')
    // already linked, or the words gone: left as they are
    expect(restoreMentions(was, '[Ann Lee](https://example.com) only')).toBe('[Ann Lee](https://example.com) only')
    expect(restoreMentions('no links', 'Ann Lee')).toBe('Ann Lee')
  })

  it('two mentions with the same words go back to their own targets, and only when as many come back', () => {
    const A = 'meetingbuddy://meeting/aaaa1111', B = 'meetingbuddy://meeting/bbbb2222'
    const was = `first [Sync](${A}) then [Sync](${B})`
    expect(restoreMentions(was, plainMentions(was))).toBe(was)
    expect(restoreMentions(was, 'first Sync then Sync, Sync again')).toBe('first Sync then Sync, Sync again')
    expect(restoreMentions(was, 'only Sync')).toBe('only Sync')
  })

  it('words inside an address, an email or code are never linked', () => {
    const ann = 'call [Ann](meetingbuddy://person/ann%40example.com)'
    for (const next of ['see https://example.com/Ann/profile', 'see <https://x.io/Ann>', 'run `greet Ann`', '```\nAnn = 1\n```', 'mail Ann@example.com', '![Ann](https://x/a.png)']) {
      expect(restoreMentions(ann, next), next).toBe(next)
    }
    expect(restoreMentions(ann, 'call Ann, not `Ann`')).toBe('call [Ann](meetingbuddy://person/ann%40example.com), not `Ann`')
  })

  it('a note full of "[" reads fast', () => {
    const t0 = performance.now()
    plainMentions('['.repeat(50_000)); linksIn('['.repeat(50_000))
    expect(performance.now() - t0).toBeLessThan(500)
  })

  it('a person address reads the same in the window and in the app address', () => {
    expect(personAddress(' Ann@Intranet ')).toBe('ann@intranet')
    expect(personAddress('nobody')).toBeNull()
    expect(personAddress(42)).toBeNull()
    expect(parseAppUrl('meetingbuddy://person/ann%40intranet')).toEqual({ kind: 'person', id: personAddress('ann@intranet') })
  })

  it('an address opens only what exists, also one that arrived before ready', () => {
    const open = vi.fn()
    const known = new Set(['meeting:m1', 'person:ann@example.com'])
    const links = createDeepLinks({ open, exists: (t) => known.has(`${t.kind}:${t.id}`) })
    expect(links.receive('meetingbuddy://person/nobody%40example.com')).toBe(true)
    links.ready()
    expect(open).not.toHaveBeenCalled()
    expect(links.receive('meetingbuddy://person/nobody%40example.com')).toBe(false)
    expect(links.receive('meetingbuddy://meeting/gone')).toBe(false)
    expect(links.receive('meetingbuddy://person/ann%40example.com')).toBe(true)
    expect(open).toHaveBeenCalledWith('/person/ann%40example.com')
    expect(open).toHaveBeenCalledTimes(1)
  })
})
