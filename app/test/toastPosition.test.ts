import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = ['styles.css', 'workspace.css'].map(file =>
  readFileSync(new URL(`../src/renderer/src/${file}`, import.meta.url), 'utf8')).join('\n')

it('anchors the fixed stack to the window or the bottom inline-start corner of docked Ask', () => {
  const normal = css.match(/^\.app-toast-viewport \{([^}]+)\}/m)![1]
  expect(normal).toContain('position:fixed;inset-inline-end:20px;')
  expect(normal).toContain('bottom:max(20px,12px + max(anchor(--note-footer top,0px),anchor(--ask-composer top,0px),anchor(--transcript-player top,0px)))')
  expect(css).toContain('.chat-panel[open]:not([aria-modal=true]) { anchor-name:--docked-ask; }')
  const beside = css.match(/\[data-beside-ask\] \.app-toast-viewport \{([^}]+)\}/)![1]
  expect(beside).toContain('inset-inline-end:calc(anchor(--docked-ask start) + 12px)')
  expect(beside).toContain('bottom:anchor(--docked-ask bottom)')
})

it('clears the footer, docked composer and visible player without reserving space in the page', () => {
  expect(css).toMatch(/\.note-footer\s*\{[^}]*anchor-name:--note-footer;/)
  expect(css).toMatch(/\.ask-conversation:not\(\.ask-landing\) \.ask-composer\s*\{[^}]*anchor-name:--ask-composer;/)
  expect(css).toMatch(/\.transcript-player-dock:not\(\[data-hidden=true\]\) > \.transcript-player\s*\{[^}]*anchor-name:--transcript-player;/)
  expect(css).not.toContain('--toast-clearance')
})

it('moves the stack off the open Inbox rail, below docked Ask in priority', () => {
  const beside = css.match(/^:where\(body:has\(\.workspace\[data-rail=true\]\)\) \.app-toast-viewport \{([^}]+)\}/m)![1]
  expect(beside).toContain('inset-inline-end:calc(var(--rail-gap) + 20px)')
  // the rail's column is that same measure, opened on max-width so a window resize never eases it
  expect(css).toMatch(/^\.workspace-rail-gap \{[^}]*width:var\(--rail-gap\);max-width:0;/m)
  expect(css).toMatch(/\.workspace-rail-gap\[data-open=true\] \{ max-width:367px; \}/)
  // after the window rule, before docked Ask, whose (0,2,0) beats this one's (0,1,0)
  const at = (rule: string) => css.indexOf(rule)
  expect(at(':where(body:has(.workspace[data-rail=true]))')).toBeGreaterThan(at('.app-toast-viewport {'))
  expect(at(':where(body:has(.workspace[data-rail=true]))')).toBeLessThan(at('[data-beside-ask] .app-toast-viewport {'))
})
