import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync(new URL('../src/renderer/src/workspace.css', import.meta.url), 'utf8')

it('keeps the Meetings header one fixed height, the page title\'s line, whether or not the search button shows', () => {
  expect(css).toMatch(/\.native-home \.library-page-heading \{[^}]*height:40px;/)
  expect(css).toMatch(/\.library-page-heading h1 \{[^}]*line-height:40px;/)
  expect(css).toContain('.workspace:not(.sidebar-collapsed) .home-search { display:none; }')
})

it('keeps Home one full-width column at every width, with no Agenda track to hide', () => {
  expect(css).toContain('.native-home { height:100%;padding-top:52px;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);min-height:0; }')
  expect(css).not.toMatch(/--agenda-track|--agenda-size|home-agenda-panel|\.native-home\[data-agenda|no-agenda/)
})

it('caps the meeting rows in a wide pane, with the sidebar open or collapsed', () => {
  const maxWidth = Number(css.match(/--meeting-list-max-width:(\d+)px/)?.[1])
  // the width it starts at, before anyone drags its edge
  const sidebar = Number(css.match(/\.workspace-sidebar,\.workspace-sidebar-gap \{ width:var\(--sidebar-width,(\d+)px\)/)?.[1])
  const collapsed = Number(css.match(/\.sidebar-collapsed \.workspace-sidebar-gap \{ width:(\d+)px/)?.[1])
  expect([sidebar, collapsed, maxWidth]).toEqual([231, 0, 1080])
  expect(1440 - sidebar).toBeGreaterThan(maxWidth)
  expect(1440 - collapsed).toBeGreaterThan(maxWidth)
  // The row's hover background extends 8px past the heading at each edge.
  expect(css).toMatch(/\.native-meeting-row \{[^}]*margin-inline:-8px/)
  expect(css).toMatch(/:is\(\.native-home,\.native-folder\)>\.native-library>\* \{[^}]*inline-size:min\(100%,calc\(var\(--meeting-list-max-width\) - 16px\)\);margin-inline:auto;/)
})
