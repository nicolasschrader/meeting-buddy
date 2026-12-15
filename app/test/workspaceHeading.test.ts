import { afterEach, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Workspace } from '../src/renderer/src/components/Workspace'

afterEach(() => vi.unstubAllGlobals())

const folders = [{ id: 's1', name: 'Acme & co', createdAt: 1, count: 2, icon: 'folder' as const, color: 'default' as const }]
function heading(route: string, meeting?: { id: string; title: string }) {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }), innerWidth: 1200, addEventListener() {}, removeEventListener() {}, yogurt: { platform: 'darwin', capabilities: { calendar: true, calendarLink: false } } })
  const html = renderToStaticMarkup(createElement(Workspace, { route, meeting, folders, go() {}, search() {}, shortcuts() {}, dismissDialogs() {}, collapsed: false, sidebarMotion: false, toggleSidebar() {}, children: null }))
  return html.match(/<header\b[\s\S]*?<\/header>/)?.[0] ?? ''
}

it('uses plain page titles and always reserves both history controls', () => {
  for (const route of ['', '/meetings']) expect(heading(route)).toContain('>Meetings</span>')
  for (const [route, label] of [
    ['/chat', 'Ask Buddy'], ['/folder/s1', 'Acme &amp; co'], ['/folder/gone', 'Folder'],
    ['/favorites', 'Favorites'],
  ]) {
    expect(heading(route)).toContain(`>${label}</span>`)
    expect(heading(route)).toContain('data-testid="nav-back"')
    expect(heading(route)).toContain('data-testid="nav-forward"')
    // the search pill in the toolbar brings its own icon; the breadcrumb holds only the two history arrows
    expect((heading(route).match(/<div class="workspace-breadcrumb[\s\S]*?<\/div>/)![0].match(/<svg/g) ?? []).length).toBe(2)
    expect(heading(route)).not.toContain('data-icon="House"')
  }
})

it('a saved chat is still under Ask', () => {
  expect(heading('/chat/abc-1')).toContain('>Ask Buddy</span>')
  expect(heading('/chat/abc-1')).not.toContain('data-icon="AskBubble"')
})

it('keeps the flexible breadcrumb draggable and only its buttons non-draggable', () => {
  for (const route of ['', '/note/a', '/settings']) {
    const html = heading(route)
    expect(html).toContain('class="workspace-breadcrumb drag"')
    const breadcrumb = html.match(/<div class="workspace-breadcrumb[^\"]*">([\s\S]*?)<\/div>/)![1]
    const controls = [...breadcrumb.matchAll(/<button\b[^>]*>/g)]
    expect(controls).toHaveLength(2)
    for (const [button] of controls) expect(button).toMatch(/class="[^"]*\bno-drag\b/)
    expect(breadcrumb.match(/no-drag/g)).toHaveLength(controls.length)
  }
})

it('shows the current meeting title without leaking the previous meeting heading', () => {
  expect(heading('/note/a', { id: 'a', title: 'Launch & review' })).toContain('>Launch &amp; review</span>')
  const next = heading('/note/b', { id: 'a', title: 'Launch & review' })
  expect(next).not.toContain('Launch')
  expect(next).toContain('>Meeting</span>')
})

it('has no Agents destination in the sidebar and no agent status in the Inbox rail', () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true }), innerWidth: 1200, addEventListener() {}, removeEventListener() {}, yogurt: { platform: 'darwin', capabilities: { calendar: true, calendarLink: false } } })
  const html = renderToStaticMarkup(createElement(Workspace, { route: '/today', folders, go() {}, search() {}, shortcuts() {}, dismissDialogs() {}, collapsed: false, sidebarMotion: false, toggleSidebar() {}, children: null }))
  const sidebar = html.match(/<nav aria-label="Workspace">[\s\S]*?<\/nav>/)![0]
  expect([...sidebar.matchAll(/data-testid="(nav-[\w-]+)"/g)].map(m => m[1]).filter(id => !id.endsWith('-count'))).toEqual(['nav-today', 'nav-upcoming', 'nav-calendar', 'nav-home', 'nav-notes', 'nav-timeline', 'nav-people', 'nav-chat'])
  expect(sidebar).not.toContain('Agents')
  const rail = html.match(/<aside id="workspace-rail"[\s\S]*?<\/aside>/)![0]
  // the Inbox is one list of the panel's switcher
  expect(rail).toContain('data-testid="right-panel"')
  expect(rail).toContain('data-testid="inbox-rail" data-view="inbox"')
  expect(rail).toContain('data-testid="task-quick-add"')
  expect(rail).not.toMatch(/rail-agent|Agents|MCP|Webhooks|Otter|Reminders|Local API/)
  expect(html).toContain('aria-label="Hide Inbox"')
})

it('renders the Settings sheet over an inert page', () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true }), innerWidth: 1200, addEventListener() {}, removeEventListener() {}, yogurt: { platform: 'darwin', capabilities: { calendar: true, calendarLink: false } } })
  const html = renderToStaticMarkup(createElement(Workspace, { route: '/today', folders, go() {}, search() {}, shortcuts() {}, dismissDialogs() {}, collapsed: false, sidebarMotion: false, toggleSidebar() {}, settings: createElement('div', { id: 'sheet' }), children: null }))
  expect(html).toMatch(/<header class="workspace-toolbar" inert=""/)
  expect(html).toMatch(/<div class="workspace-content" inert=""/)
  expect(html).toMatch(/<div class="workspace-rail-gap" data-open="true" inert=""/)
  expect(html).toContain('<div id="sheet"></div></div>')
  expect(html).toContain('data-testid="nav-today"')
})
