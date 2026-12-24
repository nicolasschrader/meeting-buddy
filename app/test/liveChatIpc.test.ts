import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hookLiveChat } from '../src/main/liveChat/ipc'
import type { LiveChat } from '../src/main/liveChat/engine'

const handlers = new Map<string, (...a: unknown[]) => unknown>()
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, h: (...a: unknown[]) => unknown) => handlers.set(channel, h) } }))

const frame = {}, main = { mainFrame: frame }, stranger = { mainFrame: frame }
const from = (sender: object, senderFrame: unknown = frame) => ({ sender, senderFrame })
let called: Array<[string, ...unknown[]]> = [], shown = true
const chat = new Proxy({}, { get: (_t, name: string) => (...a: unknown[]) => { called.push([name, ...a]); return name === 'shown' ? shown : name === 'state' ? { enabled: true } : { ok: true, value: name } } }) as LiveChat
const call = (name: string, e: object, ...a: unknown[]) => handlers.get(`liveChat:${name}`)!(e, ...a)

beforeEach(() => { handlers.clear(); called = []; shown = true; hookLiveChat({ chat, surface: (s) => (s === main ? 'main' : null), pick: async () => [], save: async () => true }) })

describe('live chat IPC', () => {
  it('answers no other window and no frame inside one', async () => {
    expect(handlers.size).toBeGreaterThan(30)
    for (const name of handlers.keys()) for (const e of [from(stranger), from(main, {}), from(main, null)]) await handlers.get(name)!(e, 'x', true)
    expect(called).toEqual([])
  })
  it('refuses arguments that are not what they should be', async () => {
    const bad = { ok: false, error: 'invalid_arguments' }, e = from(main)
    for (const [name, ...a] of [['join', {}], ['join', { roomId: '../x' }], ['invite', []], ['invite', ['a b']], ['send', { text: 5 }], ['send', { text: 'x', files: 'y' }], ['send', { text: 'x'.repeat(4001) }], ['react', 'id', ''], ['add-file', { name: 'a', mime: 'text/plain', bytes: 'x' }],
      ['rename', ' '], ['pin', 'id', 1], ['add-task', { text: 'x', dueAt: Infinity }], ['update-saved', 'id', { text: '' }], ...[0, 1.5, '1', null, NaN, 2 ** 60].map((baseVersion): [string, ...unknown[]] => ['update-saved', 'id', { text: 'x', baseVersion }]), ['saved-for', '../..'], ['image', null], ['transfer-host', {}]] as Array<[string, ...unknown[]]>) expect(await call(name, e, ...a)).toEqual(bad)
    expect(called).toEqual([])
  })
  it('passes on the version an edit began with, and none when the page gave none', async () => {
    await call('update-saved', from(main), 's1', { baseVersion: 3, text: 'neu', extra: 1 })
    await call('update-saved', from(main), 's1', { dueAt: null })
    expect(called).toEqual([['updateSaved', 's1', { baseVersion: 3, text: 'neu' }], ['updateSaved', 's1', { dueAt: null }]])
  })
  it('hands content out only to a page that may show it', async () => {
    shown = false
    for (const name of ['image', 'save-file', 'show-code']) expect(await call(name, from(main), 'f1')).toEqual({ ok: false, error: 'shielded' })
    expect(called.map((c) => c[0])).not.toContain('image')
  })
  it('opens the main window’s chat as the person’s own doing only when the page says exactly that', async () => {
    for (const byPerson of [undefined, 1, 'true', true]) await call('set-sidebar-open', from(main), true, byPerson)
    expect(called).toEqual([['setSidebarOpen', true, false], ['setSidebarOpen', true, false], ['setSidebarOpen', true, false], ['setSidebarOpen', true, true]])
  })
  it('never lets a page name a path', async () => {
    await call('add-file', from(main), { name: '../../etc/passwd', mime: 'bad', bytes: new Uint8Array(2), path: '/etc/passwd' })
    expect(called).toEqual([['addDraft', { name: '.._.._etc_passwd', mime: 'application/octet-stream', size: 2, bytes: new Uint8Array(2) }]])
  })
})
