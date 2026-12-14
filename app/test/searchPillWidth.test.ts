import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SIDEBAR_WIDTH } from '../src/renderer/src/sidebarWidth'

const src = (p: string) => readFileSync(join(__dirname, '../src/renderer/src', p), 'utf8')

it('keeps the full search pill at the default 1100px window with the rail open, and lets the rail go before the pill', () => {
  const css = src('workspace.css')
  // the bar spans the window, so the pill folds to an icon by the window's width
  const folds = Number(/@media \(max-width:([\d.]+)px\) \{\s*\.workspace-search-pill \{ flex:none;/.exec(css)![1])
  const pill = Number(/\.workspace-search-pill \{[^}]*flex:0 100000 (\d+)px/.exec(css)![1])
  const railMinWindow = Number(/const RAIL_MIN_WIDTH = (\d+)/.exec(src('components/Workspace.tsx'))![1])
  const shell = /\.workspace\[data-shell=card\] \{([^}]+)\}/.exec(css)![1]
  const px = (name: string) => Number(new RegExp(`--${name}:(\\d+)px`).exec(shell)![1])
  // what the bar keeps for itself: the sidebar's button, Back and Forward at the start, the three circles at the end, a gap either side of the pill
  const start = px('bar-start') + 3 * (px('bar-button') + px('bar-gap')), end = px('chrome-circles')
  expect(pill).toBe(460)
  expect(1100).toBeGreaterThan(folds)
  expect(1100 - 2 * Math.max(start, end) - 2 * 12).toBeGreaterThanOrEqual(pill)
  // the rail goes at railMinWindow; the pill is still whole just below it
  expect(railMinWindow - 1).toBeGreaterThan(folds)
  expect(SIDEBAR_WIDTH.initial).toBe(231)
})
