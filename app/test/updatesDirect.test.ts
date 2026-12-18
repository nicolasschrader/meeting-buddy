import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { DirectInstallDeps, FetchJson } from '../src/main/updateDirect'
import type { DirectInstallResult, UpdateStatus } from '../src/shared/types'

afterEach(() => rmSync('/tmp/mb-update-0.3.130.dmg', { force: true }))
const handlers = new Map<string, (...a: unknown[]) => unknown>()
const quit = vi.fn(), exit = vi.fn()
vi.mock('electron', () => ({
  app: { getVersion: () => '0.3.115', quit: () => quit(), exit: (code: number) => exit(code) },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
  Notification: { isSupported: () => false },
  net: { fetch: async () => ({ ok: true }) },
}))
const updater = Object.assign(new EventEmitter(), { autoDownload: false, autoInstallOnAppQuit: false, logger: undefined, checkForUpdates: vi.fn(async () => {}) })
vi.mock('electron-updater', () => ({ default: { autoUpdater: updater } }))

const release = (version: string): FetchJson => async (url) => url.startsWith('https://api.github.com/')
  ? { ok: true, json: { tag_name: `v${version}`, body: 'Notes', assets: [{ name: `Meeting-Buddy-mac-${process.arch}.dmg`, browser_download_url: `https://github.com/o/r/releases/download/v${version}/a.dmg` }] } }
  : { ok: false }
function system(o: { recordingAfterDownload?: () => void; bundleId?: string } = {}) {
  const spawned: string[][] = []
  const deps: DirectInstallDeps = {
    async download(_url, path) { writeFileSync(path, 'dmg'); o.recordingAfterDownload?.(); return true },
    attach: async () => {}, detach: async () => {}, apps: async (mount) => [`${mount}/Meeting Buddy.app`],
    plist: async (_a, key) => (key === 'CFBundleIdentifier' ? o.bundleId ?? 'com.meetingbuddy.app' : '0.3.130'),
    makeMount: async () => '/tmp/mb-test-mount', writeScript: async () => '/tmp/mb-test-install.sh',
    spawnDetached: (_s, args) => { spawned.push(args) }, remove: async () => {}, pid: 1,
  }
  return { deps, spawned }
}
const settings = () => join(mkdtempSync(join(tmpdir(), 'yogurt-direct-')), 'settings.json')
const status = () => handlers.get('updates:status')!() as UpdateStatus
const install = () => handlers.get('updates:install-direct')!() as Promise<DirectInstallResult>
const settle = () => new Promise((r) => setTimeout(r, 0))

it.runIf(process.platform === 'darwin')('a Mac copy without a Developer ID finds a newer release and installs it directly, never through Squirrel', async () => {
  const { hookUpdates } = await import('../src/main/updates')
  let recording = false
  const s = system()
  await hookUpdates({ file: settings(), available: false, directAvailable: true, recording: () => recording, direct: { developerId: false, fetchJson: release('0.3.130'), system: s.deps, exitAfterMs: 0 } })
  expect(status()).toMatchObject({ available: true, state: 'idle' })
  expect(await install()).toEqual({ ok: false, error: 'nothing-new' })
  handlers.get('updates:check')!()
  await settle()
  expect(status()).toMatchObject({ state: 'idle', next: '0.3.130', source: 'github', releaseNotes: 'Notes', directDownloadUrl: 'https://github.com/o/r/releases/download/v0.3.130/a.dmg' })
  expect(updater.checkForUpdates).not.toHaveBeenCalled()
  recording = true
  expect(await install()).toEqual({ ok: false, error: 'recording' })
  recording = false
  expect(await install()).toEqual({ ok: true })
  expect(s.spawned).toHaveLength(1)
  // the reply goes out first; then the usual quit, and app.exit(0) after it so nothing in before-quit keeps this copy open
  expect(status()).toMatchObject({ state: 'downloading', phase: 'restarting', progress: 100 })
  expect(quit).not.toHaveBeenCalled()
  await settle()
  expect(quit).toHaveBeenCalledTimes(1)
  await settle()
  expect(exit).toHaveBeenCalledWith(0)
})

it.runIf(process.platform === 'darwin')('a recording started during the download, or a wrong bundle, installs nothing; nothing newer clears what was found', async () => {
  const { hookUpdates } = await import('../src/main/updates')
  quit.mockClear(); exit.mockClear()
  let recording = false
  let fetchJson = release('0.3.130')
  const busy = system({ recordingAfterDownload: () => { recording = true } })
  await hookUpdates({ file: settings(), available: false, directAvailable: true, recording: () => recording, direct: { developerId: false, fetchJson: (u, h) => fetchJson(u, h), system: busy.deps } })
  handlers.get('updates:check')!()
  await settle()
  expect(await install()).toEqual({ ok: false, error: 'recording' })
  expect(busy.spawned).toEqual([])
  expect(status()).toMatchObject({ state: 'idle', next: '0.3.130' })
  recording = false
  const other = system({ bundleId: 'com.other.app' })
  await hookUpdates({ file: settings(), available: false, directAvailable: true, recording: () => false, direct: { developerId: false, fetchJson: (u, h) => fetchJson(u, h), system: other.deps } })
  handlers.get('updates:check')!()
  await settle()
  expect(await install()).toMatchObject({ ok: false, error: 'bundle' })
  expect(status()).toMatchObject({ state: 'error', errorMessage: expect.any(String) })
  fetchJson = release('0.3.115')
  handlers.get('updates:check')!()
  await settle()
  const now = status()
  expect(now.state).toBe('latest')
  expect(now.next).toBeUndefined()
  expect(now.directDownloadUrl).toBeUndefined()
  await settle()
  expect(quit).not.toHaveBeenCalled()
  expect(exit).not.toHaveBeenCalled()
})

it('a copy signed with a Developer ID keeps Squirrel and never installs directly', async () => {
  const { hookUpdates } = await import('../src/main/updates')
  updater.checkForUpdates.mockClear()
  await hookUpdates({ file: settings(), available: true, directAvailable: true, recording: () => false, direct: { developerId: true, fetchJson: release('0.3.130') } })
  handlers.get('updates:check')!()
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
  expect(await install()).toEqual({ ok: false, error: 'unsupported' })
})
