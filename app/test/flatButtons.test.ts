import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const styles = ['styles', 'workspace', 'setup'].map(name =>
  readFileSync(new URL(`../src/renderer/src/${name}.css`, import.meta.url), 'utf8'),
).join('\n')

it('keeps a flat face on bordered controls, including selected, paused and processing states', () => {
  const controls = [
    '.workspace-button', '.note-recording-group', '.note-record-action',
    '.note-resume-action', '.citation-tabs button', '.modal-button', '.ob-button',
    '.settings-select', '.settings-toggle',
    // the recording pill's mark and wave: no glow in either theme
    '.widget-details',
  ]
  const rules = [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  for (const control of controls) {
    const matches = rules.filter(([, selector]) => selector.includes(control) && !selector.includes('.primary') && !selector.includes('.settings-toggle[aria-checked=true]'))
    expect(matches.length, control).toBeGreaterThan(0)
    for (const [, selector, declarations] of matches) {
      expect(declarations, selector).not.toMatch(/box-shadow\s*:(?!\s*none\b)|gradient\(|drop-shadow\(/)
    }
  }
})

it('fills controls with the theme\'s accent under white ink, as Otter does', () => {
  const values = (token: string) => [...styles.matchAll(new RegExp('(?:^|[;{\\s])' + token + ':\\s*([^;]+);', 'g'))].map(match => match[1])
  // the recorder keeps Otter's blues; the application's own palette sets the shell's coral for both themes
  expect(values('--primary')).toEqual(['#105FD9', '#3A81F6', '#E2483D'])
  expect(values('--primary-ink')).toEqual(['#FFFFFF'])
  expect(values('--accent')).toEqual(['#105FD9', '#3A81F6', '#E2483D'])
  // The recording pill is dark in both themes, so its accent never follows the light theme's deep blue.
  expect(values('--pill-accent')).toEqual(['#51A2FF'])
})

it('keeps the recording primary a flat fill, with its divider', () => {
  const primary = [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => selector.includes('.workspace-button.primary'))
  expect(primary.length).toBeGreaterThan(0)
  for (const [, selector, declarations] of primary) expect(declarations, selector).not.toMatch(/box-shadow\s*:(?!\s*none\b)|gradient\(/)
  expect(styles).toMatch(/\.workspace-button\.primary \{[^}]*background-color:var\(--primary\);border-color:transparent;/)
  // one pill: the chevron's divider is the primary's own ink, faded
  expect(styles).toMatch(/\.primary\.recording-chevron \{[^}]*border-inline-start:1px solid color-mix\(in srgb,var\(--primary-ink\) 32%,transparent\);/)
  expect(styles).toMatch(/\.recording-split \.workspace-button\.primary \{[^}]*border-radius:var\(--radius-pill\);/)
})

it('sizes the note header and its loading placeholders from the standard button height', () => {
  expect(styles).toContain('--button-height: 30px')
  for (const selector of ['.ghost-btn,.workspace-button', '.note-chip, .note-record-action', '.note-recording-group[data-recording=true]', '.note-finishing', '.loading-note-chip']) {
    const rule = styles.split(`\n${selector} {`)[1]?.split('}')[0]
    expect(rule, selector).toContain('height:var(--button-height)')
  }
  expect(styles).toMatch(/\.note-folder-name \{[^}]*height:100%/)
  expect(styles).toMatch(/\.note-recording-group\[data-recording=true\] \.note-record-action \{[^}]*height:100%/)
})
