import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GranolaFeedback, GranolaMethodPicker, ImportSettings } from '../src/renderer/src/components/GranolaImport'
import { GranolaArt } from '../src/renderer/src/components/OnboardingArt'
import { sectionFor } from '../src/renderer/src/settingsSections'
import type { GranolaStatus } from '../src/shared/granola'

const base: GranolaStatus = { source: 'connect', connected: true, hasKey: false, phase: 'importing', notice: null, cancelled: false, retryAt: null, available: null, result: null, recent: [], error: null }
const render = (status?: GranolaStatus) => renderToStaticMarkup(createElement(GranolaArt, { status }))

describe('the import meetings card', () => {
  it('shows the same card before any meetings arrive', () => {
    expect(render()).toContain('Imported meetings will appear here.')
    expect(render()).toContain('Your meetings')
  })
  it('counts processed meetings including duplicates and failures', () => {
    const html = render({ ...base, result: { total: 25, added: 11, skipped: 2, failures: [{ title: 'Example', reason: 'Unavailable' }] }, recent: [{ id: 'sample', title: 'Planning' }] })
    expect(html).toContain('14 of 25')
    expect(html).not.toContain('Added 11')
    expect(html).toContain('Planning')
  })
  it('reports only meetings actually added after the import finishes', () => {
    const html = render({ ...base, phase: 'idle', result: { total: 3, added: 1, skipped: 2, failures: [] } })
    expect(html).toContain('Added 1 meeting</span>')
    expect(html).not.toContain('3 of 3')
  })
  it('opens the import deep link in Connections', () => {
    expect(sectionFor('import')).toBe('connections')
  })
})

const feedback = (status: GranolaStatus) => renderToStaticMarkup(createElement(GranolaFeedback, { status, error: '' }))
it('shows progress, pause, completion and cancellation without losing partial results', () => {
  const status = { ...base, result: { total: 25, added: 11, skipped: 2, failures: [{ title: 'Example', reason: 'Unavailable' }] } }
  expect(feedback(status)).toContain('aria-valuenow="14"')
  expect(feedback(status)).toContain('14 of 25')
  expect(feedback({ ...status, phase: 'waiting', retryAt: 1_800_000_000_000 })).toContain('Granola paused the import.')
  const done = feedback({ ...status, phase: 'idle', stopped: true })
  expect(done).toContain('Import cancelled.')
  expect(done).toContain('Added 11 meetings')
  expect(done).not.toContain('progressbar')
  expect(done).toContain('Unavailable')
})
it('shares the same method order and checked radio in both entry points', () => {
  const html = renderToStaticMarkup(createElement(GranolaMethodPicker, { method: 'csv', onChange() {} }))
  expect(html).toMatch(/Connect.*checked="".*CSV.*API key/)
  expect(html.match(/type="radio"/g)).toHaveLength(3)
})
it('renders every supplied row count without empty placeholders', () => {
  for (const count of [1, 3, 5]) {
    const html = render({ ...base, recent: Array.from({ length: count }, (_, i) => ({ id: String(i), title: `Meeting ${i}` })) })
    expect(html.match(/class="ob-import-row"/g)).toHaveLength(count)
    expect(html).not.toContain('ob-import-empty')
  }
})

it('indexes CSV and API key on the Granola disclosure that search can reopen', () => {
  const html = renderToStaticMarkup(createElement(ImportSettings, { reveal: false }))
  const header = html.match(/<button[^>]+aria-controls="granola-methods"[^>]*>/)?.[0]
  expect(header).toContain('settings-label')
  expect(header).toContain('data-settings-keywords="Import CSV API key"')
  expect(header).toContain('aria-expanded="false"')
})
