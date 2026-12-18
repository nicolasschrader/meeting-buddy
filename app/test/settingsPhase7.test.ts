import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { canonicalRoute, isAppRoute, settingsRoute, settingsSections } from '../src/shared/routes'
import { sectionFor, sections, shownSections } from '../src/renderer/src/settingsSections'
import { DataPage, TasksPage } from '../src/renderer/src/screens/settings/DataPages'
import { ShortcutsPage } from '../src/renderer/src/screens/settings/ShortcutsPage'

afterEach(() => vi.unstubAllGlobals())
// what SettingsSidebar's search reads in a section (indexSettings): headings, labels and items marked for it
const INDEXED = /class="[^"]*\b(?:settings-section-heading|settings-label)\b[^"]*"[^>]*>([^<]+)</g
const indexed = (html: string) => [...html.matchAll(INDEXED)].map(m => m[1])

describe('Settings › the Phase 7 sections', () => {
  it('are sections with their own address and label, after the ones there were', () => {
    expect(settingsSections.slice(-9)).toEqual(['appearance', 'shortcuts', 'calendar', 'tasks', 'ai', 'data', 'analytics', 'trash', 'about'])
    vi.stubGlobal('window', { yogurt: { capabilities: { calendar: true } } })
    const visible = shownSections()
    expect(visible.slice().sort()).toEqual(settingsSections.filter(id => id !== 'connections').sort())
    for (const id of visible) {
      expect(isAppRoute(settingsRoute(id))).toBe(true)
      expect(sectionFor(id)).toBe(id)
      expect(sections[id].label().trim()).not.toBe('')
    }
    expect(new Set(visible.map(id => sections[id].label())).size).toBe(visible.length)
  })
  it.each(['connections', 'account', 'phone'])('opens %s in General', focus => {
    expect(sectionFor(focus)).toBe('general')
  })
  it('keeps /trash as an alias of Settings › Trash, and connecting a calendar as a deep link into Calendar', () => {
    expect(canonicalRoute('/trash')).toBe('/settings/trash')
    expect(canonicalRoute('/agents')).toBe('/settings/connections')
    expect(sectionFor('calendar-link')).toBe('calendar')
    expect(isAppRoute('/settings/calendar-link')).toBe(true)
    expect(isAppRoute('/favorites')).toBe(true)
  })
  it('each new page has rows the Settings search finds', () => {
    vi.stubGlobal('window', { yogurt: { os: 'darwin', platform: 'darwin', capabilities: { calendar: true } } })
    expect(indexed(renderToStaticMarkup(createElement(TasksPage)))).toEqual(['Export tasks as CSV'])
    expect(indexed(renderToStaticMarkup(createElement(DataPage)))).toEqual(['Markdown', 'Import Markdown'])
    expect(indexed(renderToStaticMarkup(createElement(ShortcutsPage, {})))).toEqual(['Keyboard shortcuts'])
    // each shortcut row too, found by its name or its keys
    const html = renderToStaticMarkup(createElement(ShortcutsPage, {}))
    const rows = [...html.matchAll(/<dt ([^>]*)>([^<]+)</g)].filter(m => m[1].includes('data-settings-item')).map(m => [m[2], /data-settings-keywords="([^"]*)"/.exec(m[1])?.[1]])
    // ⌘1…⌘9 follow the sidebar's visible pages in order
    expect(rows, html.slice(0, 600)).toContainEqual(['Today', '⌘1'])
    expect(rows).toContainEqual(['Settings', '⌘,'])
    expect(rows.length).toBeGreaterThan(10)
  })
})
