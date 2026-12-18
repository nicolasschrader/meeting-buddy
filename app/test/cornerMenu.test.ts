import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isValidElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Menu } from '@base-ui/react/menu'
import { CornerMenu } from '../src/renderer/src/components/CornerMenu'
import { cornerRows, newerRelease, restartState } from '../src/renderer/src/components/cornerMenuModel'
import type { UpdateStatus } from '../src/shared/types'

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: vi.fn(), useRef: vi.fn(), useEffect: vi.fn() }))
const ready: UpdateStatus = { version: '0.3.9', next: '0.3.10', state: 'ready', available: true, on: true }
const check = vi.fn(), installDirect = vi.fn()
const off = vi.fn(), restart = vi.fn(), go = vi.fn(), shortcuts = vi.fn()
let notify: (s: UpdateStatus) => void, initial: (s: UpdateStatus) => void
let values: unknown[], cursor: number, tree: ReactNode
function nodes(node: ReactNode): ReactElement<Record<string, any>>[] {
  if (Array.isArray(node)) return node.flatMap(nodes)
  if (!isValidElement<Record<string, any>>(node)) return []
  return [node, ...nodes(node.props.children)]
}
function render(recording = false, visible = true, section = '/settings') {
  cursor = 0
  tree = CornerMenu({ visible, section, recording, go, shortcuts })
}
const props = (id: string) => nodes(tree).find(n => n.props['data-testid'] === id)?.props
const root = () => nodes(tree).find(n => n.type === Menu.Root)!.props
function mount() { render(); return vi.mocked(useEffect).mock.lastCall![0]() }
beforeEach(() => {
  vi.clearAllMocks(); values = []; cursor = 0
  vi.mocked(useState).mockImplementation(((initial: unknown) => {
    const i = cursor++
    if (!(i in values)) values[i] = typeof initial === 'function' ? initial() : initial
    return [values[i], (v: unknown) => { values[i] = v }]
  }) as typeof useState)
  vi.mocked(useRef).mockImplementation(((initial: unknown) => {
    const i = cursor++
    return values[i] ??= { current: initial }
  }) as typeof useRef)
  restart.mockResolvedValue(true)
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) })
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn(), yogurt: { updates: {
    status: () => new Promise<UpdateStatus>(resolve => { initial = resolve }),
    onStatus: (fn: typeof notify) => { notify = fn; return off }, restart, check, installDirect,
  } } })
})
afterEach(() => vi.unstubAllGlobals())

it('uses the three in-app rows and appends the downloaded version nearest the corner button', () => {
  mount(); notify(ready); render()
  expect(cornerRows).toEqual(['shortcuts','settings','trash'])
  const items = nodes(tree).filter(n => n.type === Menu.Item || n.type === Menu.LinkItem)
  expect(items.slice(0,-1).map(n => n.props.label)).toEqual(['Keyboard shortcuts','Settings','Trash'])
  expect(items.at(-1)?.props['data-testid']).toBe('update-restart')
  expect(JSON.stringify(tree)).toContain('Update to v0.3.10 & Restart')
  expect(items.some(n => n.type === Menu.LinkItem)).toBe(false)
  expect(nodes(tree).filter(n => n.type === 'kbd').map(n => n.props.children)).toEqual(['⌘/', '⌘,', '⌘8'])
  expect(props('settings-open')!['aria-current']).toBe('page')
  const focus = vi.fn()
  props('corner-menu-button')!.ref.current = { focus }
  for (const [i, item] of ['settings-open', 'nav-trash', 'corner-shortcuts'].entries()) {
    root().onOpenChange(true); render()
    props(item)!.onClick(); render()
    expect(root().open).toBe(false)
    expect(props('corner-menu')!.finalFocus).toBe(false)
    root().onOpenChangeComplete(true)
    expect(focus).toHaveBeenCalledTimes(i)
    root().onOpenChangeComplete(false)
    root().onOpenChangeComplete(false)
    expect(focus).toHaveBeenCalledTimes(i + 1)
  }
  expect(go.mock.calls).toEqual([['/trash']]); expect(shortcuts).toHaveBeenCalledOnce()
  render(false, true, '/trash')
  props('settings-open')!.onClick()
  root().onOpenChangeComplete(false)
  expect(go.mock.calls).toEqual([['/trash'], ['/settings']])
})

it('closes the menu with its sidebar and keeps a ready update on the corner trigger', () => {
  mount(); notify(ready); root().onOpenChange(true); render()
  expect(root().open).toBe(true)
  render(false, false)
  expect(root().open).toBe(false)
  vi.mocked(useEffect).mock.calls.find(([, deps]) => deps?.[0] === false)![0]()
  render()
  expect(root().open).toBe(false)
  expect(nodes(props('corner-menu-button')!.children).some(n => n.props['data-testid'] === 'corner-notice-dot')).toBe(true)
})

it('only offers restart after a download, including after Later, and ignores stale reads', async () => {
  const cleanup = mount()
  for (const state of ['checking','idle','latest','error','downloading'] as const) {
    notify({ ...ready, state }); render()
    expect(props('update-restart')).toBeUndefined()
  }
  root().onOpenChange(true); render(); root().onOpenChange(false); render()
  expect(props('update-restart')).toBeUndefined()
  notify(ready); initial({ ...ready, state: 'idle' }); await Promise.resolve(); render()
  expect(props('corner-notice-dot')).toBeDefined()
  notify({ ...ready, dismissed: true }); render(); expect(props('corner-notice-dot')).toBeDefined()
  expect(props('update-restart')).toBeDefined()
  cleanup?.(); notify({ ...ready, state: 'error' }); render()
  expect(props('update-restart')).toBeDefined(); expect(off).toHaveBeenCalledOnce()
})

it('ignores an initial status that arrives after unmount', async () => {
  mount()?.(); initial(ready); await Promise.resolve(); render()
  expect(props('update-restart')).toBeUndefined()
})

it('preserves the recording lockout and never installs just because the menu closed or recording ended', () => {
  mount(); notify(ready); root().onOpenChange(true); render(true)
  expect(restartState(ready,true)).toBe('after-recording'); expect(props('update-restart')!.disabled).toBe(true)
  expect(JSON.stringify(tree)).toContain('You can restart after recording')
  props('update-restart')!.onClick(); root().onOpenChange(false); render(false)
  expect(props('update-restart')!.disabled).toBe(false); expect(restart).not.toHaveBeenCalled()
})

it.each(['false','reject'])('keeps a failed restart visible and retryable (%s)', async result => {
  mount(); notify(ready); root().onOpenChange(true); render()
  if (result === 'false') restart.mockResolvedValueOnce(false)
  else restart.mockRejectedValueOnce(new Error('unavailable'))
  props('update-restart')!.onClick(); props('update-restart')!.onClick(); render()
  expect(props('update-restart')!.disabled).toBe(true); expect(restart).toHaveBeenCalledOnce()
  await vi.waitFor(() => { render(); expect(JSON.stringify(tree)).toContain("Meeting Buddy couldn't restart. Try again.") })
  expect(root().open).toBe(true)
  props('update-restart')!.onClick()
  await vi.waitFor(() => { render(); expect(root().open).toBe(false) })
  expect(restart).toHaveBeenCalledTimes(2)
})

it('replaces actions with live progress and preserves restart across remounts', () => {
  mount()
  for (const phase of ['downloading','verifying','installing','restarting'] as const) {
    notify({ ...ready, phase, progress: 42 }); render()
    expect(nodes(tree).find(n => n.props.status?.phase === phase)?.props.status.progress).toBe(42)
    expect(props('update-restart')).toBeUndefined()
    expect(props('update-check')).toBeUndefined()
  }
  values = []; mount()
  notify({ ...ready, next: undefined, state: 'latest' }); render()
  expect(props('update-restart')!.disabled).toBe(true)
  notify({ ...ready, version: ready.next!, next: undefined, state: 'latest' }); render()
  expect(props('corner-notice-dot')).toBeUndefined()
  expect(newerRelease('1.0.0-preview.1')).toBe(false)
})

it('enables pointer highlighting on movement or entry completion', () => {
  mount()
  for (const moved of [true, false]) {
    root().onOpenChange(true); render()
    props('corner-menu')!.onPointerMove({ movementX: 0, movementY: 0 }); render()
    expect(root().highlightItemOnHover).toBe(false)
    expect(props('corner-menu')!['data-suppress-hover']).toBe(true)
    if (moved) props('corner-menu')!.onPointerMove({ movementX: 1, movementY: 0 })
    else root().onOpenChangeComplete(true)
    render()
    expect(root().highlightItemOnHover).toBe(true)
    expect(props('corner-menu')!['data-suppress-hover']).toBeUndefined()
    root().onOpenChange(false); render()
  }
})

it('checks on demand and installs an idle direct update with retry feedback', async () => {
  mount()
  notify({ ...ready, state: 'idle', next: undefined }); render()
  props('update-check')!.onClick()
  expect(check).toHaveBeenCalledOnce()
  await Promise.resolve()
  notify({ ...ready, state: 'idle', directDownloadUrl: 'https://example.org/release.dmg' }); render()
  expect(props('corner-notice-dot')).toBeDefined()
  installDirect.mockResolvedValueOnce({ ok: false, error: 'failed', message: 'Download interrupted' })
  props('update-restart')!.onClick()
  expect(installDirect).toHaveBeenCalledOnce()
  expect(restart).not.toHaveBeenCalled()
  await Promise.resolve(); render()
  expect(JSON.stringify(tree)).toContain('Download interrupted')
  expect(props('update-restart')!.disabled).toBe(false)
})
