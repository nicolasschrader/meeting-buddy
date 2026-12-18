import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadSettings, setSidebarOrder, sidebarOrderSetting, updateSettings } from '../src/main/settings'
import { SIDEBAR_ITEMS } from '../src/shared/sidebar'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const file = () => { const d = mkdtempSync(join(tmpdir(), 'mb-sidebar-order-')); dirs.push(d); return join(d, 'settings.json') }

describe('sidebar order', () => {
  it('defaults to every page in the standard order', () => {
    expect(sidebarOrderSetting({})).toEqual(['today', 'upcoming', 'calendar', 'notes', 'tasks', 'meetings', 'people', 'ask', 'favorites'])
  })

  it('drops unknown and repeated ids, appends missing pages, and persists the result', () => {
    const f = file()
    updateSettings(f, { theme: 'dark' })
    const saved = setSidebarOrder(f, ['ask', 'bogus', 'notes', 'ask', 7, 'today'])
    expect(saved).toEqual(['ask', 'notes', 'today', 'upcoming', 'calendar', 'tasks', 'meetings', 'people', 'favorites'])
    expect(loadSettings(f)).toEqual({ theme: 'dark', sidebarOrder: saved })
    expect(sidebarOrderSetting(loadSettings(f))).toEqual(saved)
  })

  it('never loses a page: garbage or a stale saved list still reads as all of them', () => {
    const f = file()
    expect(setSidebarOrder(f, 'nope')).toEqual([...SIDEBAR_ITEMS])
    expect(sidebarOrderSetting({ sidebarOrder: ['favorites', 'gone'] as never })).toEqual(['favorites', ...SIDEBAR_ITEMS.filter((k) => k !== 'favorites')])
  })
})
