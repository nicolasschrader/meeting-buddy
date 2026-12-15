import { describe, expect, it } from 'vitest'
import { SHORTCUTS, accelerator, appShortcutOf, matchesShortcut, shortcutKeys, shortcutsFor } from '../src/shared/shortcuts'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beginShortcutsHint, loadSettings, profileInUse } from '../src/main/settings'

const press = (code: string, held: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) =>
  ({ code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...held })

describe.each(['darwin', 'win32', 'linux'])('on %s', (os) => {
  const mine = shortcutsFor(os)
  const written = (list: typeof mine) => list.map((s) => shortcutKeys(s.id, os))
  const dupes = (keys: string[]) => keys.filter((k, i) => keys.indexOf(k) !== i)

  it('binds no keys twice in the app', () => expect(dupes(written(mine.filter((s) => !s.editor)))).toEqual([]))
  it('binds no keys twice in the editor', () => expect(dupes(written(mine.filter((s) => s.editor)))).toEqual([]))
  it('lets the editor take only ⌘/ from the app (More blocks there, the shortcut list elsewhere)', () => {
    const app = written(mine.filter((s) => !s.editor))
    expect(mine.filter((s) => s.editor && app.includes(shortcutKeys(s.id, os))).map((s) => s.id)).toEqual(['more-blocks'])
  })
  it('names every shortcut once', () => expect(dupes(mine.map((s) => s.id))).toEqual([]))
})

it('opens the pages by the table: ⌘1 Today … ⌘6 Notes, ⌘7 Analytics, ⌘8 Trash, ⌘9 People, ⌘0 left to zoom', () => {
  const page = (n: number) => SHORTCUTS.find((s) => s.keys === `⌘${n}`)
  expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => page(n)?.route)).toEqual(['/today', '/upcoming', '/calendar', '', '/timeline', '/notes', '/settings/analytics', '/trash', '/people'])
  expect(page(0)?.id).toBe('zoom-reset')
  expect(['⇧⌘A', '⌘J', '⌘N', '⌃⌘T', '⌥⌘N', '⌃⌘R', '⌘/'].map((k) => SHORTCUTS.filter((s) => s.keys === k).map((s) => s.id)))
    .toEqual([['ask'], ['ask-toggle'], ['new-item'], ['new-task'], ['new-note'], ['record'], ['shortcuts', 'more-blocks']])
  expect(SHORTCUTS.filter((s) => s.group === 'blocks').map((s) => s.keys)).toEqual(['⌥⌘1', '⌥⌘2', '⌥⌘3', '⌥⌘4', '⌥⌘5', '⌥⌘6', '⌥⌘7', '⌘/'])
})

it('matches the keys held exactly, so ⌥⌘1 (a block) is never ⌘1 (Today)', () => {
  expect(appShortcutOf(press('Digit1', { metaKey: true }), 'darwin')?.id).toBe('today')
  expect(appShortcutOf(press('Digit1', { metaKey: true, altKey: true }), 'darwin')).toBeUndefined()
  expect(appShortcutOf(press('Digit1', { metaKey: true, shiftKey: true }), 'darwin')).toBeUndefined()
  expect(appShortcutOf(press('KeyA', { metaKey: true, shiftKey: true }), 'darwin')?.id).toBe('ask')
  expect(appShortcutOf(press('KeyA', { metaKey: true, ctrlKey: true }), 'darwin')?.id).toBe('agenda')
  expect(appShortcutOf(press('KeyT', { metaKey: true, ctrlKey: true }), 'darwin')?.id).toBe('new-task')
  expect(appShortcutOf(press('KeyN', { metaKey: true, altKey: true }), 'darwin')?.id).toBe('new-note')
  expect(appShortcutOf(press('Slash', { metaKey: true }), 'darwin')?.id).toBe('shortcuts')
  expect(matchesShortcut(SHORTCUTS.find((s) => s.id === 'block-task')!, press('Digit1', { metaKey: true, altKey: true }), 'darwin')).toBe(true)
})

it('uses Ctrl off a Mac, with ⌃⌘ as Ctrl+Shift, and leaves the Mac-only keys alone there', () => {
  expect(appShortcutOf(press('Digit1', { ctrlKey: true }), 'win32')?.id).toBe('today')
  expect(appShortcutOf(press('Digit1', { metaKey: true }), 'win32')).toBeUndefined()
  expect(appShortcutOf(press('KeyS', { ctrlKey: true, shiftKey: true }), 'linux')?.id).toBe('sidebar')
  // Ctrl+Shift+A stays the agenda, Ctrl+Shift+R a reload
  expect(appShortcutOf(press('KeyA', { ctrlKey: true, shiftKey: true }), 'win32')?.id).toBe('agenda')
  expect(appShortcutOf(press('KeyR', { ctrlKey: true, shiftKey: true }), 'win32')).toBeUndefined()
  // AltGr+N types ń on a Polish layout; Ctrl+Alt+N is a new note
  expect(appShortcutOf(press('KeyN', { ctrlKey: true, altKey: true }), 'win32')?.id).toBe('new-note')
  expect(appShortcutOf({ ...press('KeyN', { ctrlKey: true, altKey: true }), getModifierState: (k: string) => k === 'AltGraph' }, 'win32')).toBeUndefined()
  expect(shortcutKeys('new-task', 'win32')).toBe('Ctrl+Shift+T')
  expect(shortcutKeys('new-note', 'linux')).toBe('Ctrl+Alt+N')
})

it('names the app Meeting Buddy in the list', () => {
  const label = (id: string) => SHORTCUTS.find((s) => s.id === id)!.label()
  expect([label('hide'), label('quit')]).toEqual(['Hide Meeting Buddy', 'Quit Meeting Buddy'])
})

it('gives the menu its accelerators', () => {
  expect(accelerator('sidebar')).toBe('Control+Command+S')
  expect(accelerator('new-item')).toBe('Command+N')
  expect(accelerator('quit')).toBe('Command+Q')
})

describe('the one-time hint that shortcuts changed', () => {
  const launch = (seed?: object) => {
    const file = join(mkdtempSync(join(tmpdir(), 'hint-')), 'settings.json')
    if (seed) writeFileSync(file, JSON.stringify(seed))
    beginShortcutsHint(file, profileInUse(file))
    return file
  }
  it('is due on a profile in use before the update, and stays decided on later launches', () => {
    const file = launch({ theme: 'dark' })
    expect(loadSettings(file).shortcutsHint).toBe('due')
    beginShortcutsHint(file, true)
    expect(loadSettings(file)).toMatchObject({ theme: 'dark', shortcutsHint: 'due' })
  })
  it('is never due on a new profile, nor on its later launches', () => {
    const file = launch()
    expect(loadSettings(file).shortcutsHint).toBe('seen')
    beginShortcutsHint(file, profileInUse(file))
    expect(loadSettings(file).shortcutsHint).toBe('seen')
  })
})
