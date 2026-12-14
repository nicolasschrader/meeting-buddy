import { ipcMain } from 'electron'
import { personAddress } from '../shared/links'
import type { PersonPatch } from '../shared/types'
import { isId, text } from './ipcArgs'
import type { Store } from './store'

const email = (x: unknown) => typeof x === 'string' && x.length <= 320 ? personAddress(x) : null

/** Mentions and people for the window: backlinks, what @ offers, the People page. Every argument is checked here. */
export function hookLinks(d: { store: Store; changed(): void }) {
  const { store } = d
  ipcMain.handle('links:backlinks', (_e, kind: unknown, id: unknown) => {
    if (kind === 'person') { const e = email(id); return e ? store.backlinks('person', e) : [] }
    return kind === 'meeting' && isId(id) ? store.backlinks('meeting', id) : []
  })
  ipcMain.handle('links:search', (_e, q: unknown) => store.linkSuggestions(text(q, 100) ?? ''))
  ipcMain.handle('people:list', () => store.peopleList())
  ipcMain.handle('people:get', (_e, raw: unknown) => { const e = email(raw); return e ? store.person(e) : undefined })
  ipcMain.handle('people:update', (_e, raw: unknown, patch: unknown) => {
    const e = email(raw)
    if (!e || !patch || typeof patch !== 'object') return false
    const p = patch as Record<string, unknown>, clean: PersonPatch = {}
    for (const [field, max] of [['company', 200], ['role', 200], ['phone', 60], ['notes', 20_000]] as const) {
      if (p[field] === null) clean[field] = null
      else if (p[field] !== undefined) { const v = text(p[field], max); if (v === undefined) return false; clean[field] = v }
    }
    const ok = store.updatePerson(e, clean)
    if (ok) d.changed()
    return ok
  })
}
