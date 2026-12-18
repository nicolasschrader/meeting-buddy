import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BUNDLE_ID, INSTALL_SCRIPT, allowedDownload, checksumMatches, dmgPath, findDirectUpdate, newerVersion, parseGithubRelease, parseServerManifest,
  prepareDirectInstall, type DirectInstallDeps, type FetchJson,
} from '../src/main/updateDirect'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); rmSync('/tmp/mb-update-0.3.130.dmg', { force: true }) })
const SERVER = 'http://192.168.1.20:8787'
const SHA = createHash('sha256').update('the dmg').digest('hex')

describe('versions', () => {
  it('only a newer version counts; a pre-release is older than its release', () => {
    expect(newerVersion('0.3.116', '0.3.115')).toBe(true)
    expect(newerVersion('0.4.0', '0.3.999')).toBe(true)
    expect(newerVersion('0.3.115', '0.3.115')).toBe(false)
    expect(newerVersion('0.3.114', '0.3.115')).toBe(false)
    expect(newerVersion('0.3.116-beta.1', '0.3.116')).toBe(false)
    expect(newerVersion('0.3.116', '0.3.116-beta.1')).toBe(true)
    expect(newerVersion('0.3.116-beta.10', '0.3.116-beta.9')).toBe(true)
    expect(newerVersion('latest', '0.3.115')).toBe(false)
  })
  it('the .dmg path takes only a real version, so nothing can leave /tmp', () => {
    expect(dmgPath('0.3.116')).toBe('/tmp/mb-update-0.3.116.dmg')
    for (const bad of ['../../etc/x', '0.3', '0.3.1 ; rm', '0.3.1/..']) expect(() => dmgPath(bad)).toThrow()
  })
})

describe('manifests', () => {
  it('the team server: relative or same-origin .dmg, optional SHA-256 and notes, per architecture too', () => {
    expect(parseServerManifest({ version: 'v0.3.120', url: '/downloads/MB.dmg', sha256: `sha256:${SHA.toUpperCase()}`, notes: '- Faster' }, SERVER, 'arm64'))
      .toEqual({ version: '0.3.120', url: `${SERVER}/downloads/MB.dmg`, sha256: SHA, notes: '- Faster', source: 'server' })
    expect(parseServerManifest({ version: '0.3.120', assets: { arm64: { url: `${SERVER}/a.dmg`, sha256: SHA }, x64: { url: `${SERVER}/x.dmg` } } }, SERVER, 'x64'))
      .toEqual({ version: '0.3.120', url: `${SERVER}/x.dmg`, source: 'server' })
    // the shape server/src/routes/updates.ts answers; its public address read at the connected (LAN) one
    expect(parseServerManifest({ available: true, version: '0.3.121', dmgUrl: 'https://team.example.com/v1/app/update/MB-0.3.121.dmg', sha256: SHA, releaseNotes: 'Fixes', publishedAt: 'x' }, SERVER, 'arm64'))
      .toEqual({ version: '0.3.121', url: `${SERVER}/v1/app/update/MB-0.3.121.dmg`, sha256: SHA, notes: 'Fixes', source: 'server' })
    expect(parseServerManifest({ available: false }, SERVER, 'arm64')).toBeUndefined()
    // another host, not a .dmg, a bad version, a bad checksum (dropped, not trusted)
    expect(parseServerManifest({ version: '0.3.120', url: 'https://evil.example/MB.dmg' }, SERVER, 'arm64')).toBeUndefined()
    expect(parseServerManifest({ version: '0.3.120', url: '/MB.zip' }, SERVER, 'arm64')).toBeUndefined()
    expect(parseServerManifest({ version: 'next', url: '/MB.dmg' }, SERVER, 'arm64')).toBeUndefined()
    expect(parseServerManifest({ version: '0.3.120', url: '/MB.dmg', sha256: 'abc' }, SERVER, 'arm64')?.sha256).toBeUndefined()
  })
  it('GitHub: this Mac\'s .dmg from the latest release, with the digest GitHub lists', () => {
    const release = { tag_name: 'v0.3.121', body: 'Notes', draft: false, prerelease: false, assets: [
      { name: 'Meeting-Buddy-mac-x64.dmg', browser_download_url: 'https://github.com/nicolasschrader/meeting-buddy/releases/download/v0.3.121/Meeting-Buddy-mac-x64.dmg' },
      { name: 'Meeting-Buddy-mac-arm64.dmg', browser_download_url: 'https://github.com/nicolasschrader/meeting-buddy/releases/download/v0.3.121/Meeting-Buddy-mac-arm64.dmg', digest: `sha256:${SHA}` },
      { name: 'latest-mac.yml', browser_download_url: 'https://github.com/x/y/latest-mac.yml' }] }
    expect(parseGithubRelease(release, 'arm64')).toEqual({ version: '0.3.121', url: release.assets[1].browser_download_url, sha256: SHA, notes: 'Notes', source: 'github' })
    expect(parseGithubRelease({ ...release, prerelease: true }, 'arm64')).toBeUndefined()
    expect(parseGithubRelease({ ...release, assets: [{ name: 'Meeting-Buddy-mac-arm64.dmg', browser_download_url: 'https://evil.example/a.dmg' }] }, 'arm64')).toBeUndefined()
  })
  it('downloads come from GitHub over https or the connected server\'s own origin, never elsewhere', () => {
    expect(allowedDownload('https://objects.githubusercontent.com/x.dmg')).toBe(true)
    expect(allowedDownload('http://github.com/x.dmg')).toBe(false)
    expect(allowedDownload(`${SERVER}/x.dmg`, SERVER)).toBe(true)
    expect(allowedDownload('http://192.168.1.21:8787/x.dmg', SERVER)).toBe(false)
    expect(allowedDownload('https://user:pw@github.com/x.dmg')).toBe(false)
  })
})

describe('finding a direct update', () => {
  const calls: string[] = []
  const fetcher = (answers: Record<string, unknown>): FetchJson => async (url) => {
    calls.push(url)
    const hit = Object.entries(answers).find(([k]) => url.startsWith(k))
    return hit ? { ok: true, json: hit[1] } : { ok: false }
  }
  const gh = { tag_name: 'v0.3.130', assets: [{ name: 'Meeting-Buddy-mac-arm64.dmg', browser_download_url: 'https://github.com/o/r/releases/download/v0.3.130/Meeting-Buddy-mac-arm64.dmg' }] }
  it('asks the connected server first; GitHub only when the server has no answer and Squirrel can\'t', async () => {
    calls.length = 0
    const server = await findDirectUpdate({ current: '0.3.115', serverUrl: `${SERVER}/`, github: true, repo: 'o/r', arch: 'arm64',
      fetchJson: fetcher({ [`${SERVER}/v1/app/update`]: { version: '0.3.125', url: '/MB.dmg' }, 'https://api.github.com/': gh }) })
    expect(server).toMatchObject({ version: '0.3.125', source: 'server' })
    expect(calls).toEqual([`${SERVER}/v1/app/update?platform=darwin&arch=arm64&current=0.3.115`])
    // a server without the route (404): GitHub
    expect(await findDirectUpdate({ current: '0.3.115', serverUrl: SERVER, github: true, repo: 'o/r', arch: 'arm64', fetchJson: fetcher({ 'https://api.github.com/repos/o/r/releases/latest': gh }) }))
      .toMatchObject({ version: '0.3.130', source: 'github' })
    expect(await findDirectUpdate({ current: '0.3.115', serverUrl: null, github: false, repo: 'o/r', arch: 'arm64', fetchJson: fetcher({ 'https://api.github.com/': gh }) })).toBeUndefined()
    // nothing newer
    expect(await findDirectUpdate({ current: '0.3.130', serverUrl: null, github: true, repo: 'o/r', arch: 'arm64', fetchJson: fetcher({ 'https://api.github.com/': gh }) })).toBeUndefined()
  })
})

describe('installing directly', () => {
  function system(o: { dmg?: string; bundleId?: string; version?: string; apps?: string[] } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'mb-direct-'))
    dirs.push(dir)
    const log: string[] = []
    let spawned: { script: string; args: string[] } | undefined
    const deps: DirectInstallDeps = {
      async download(_url, path, onPercent) { writeFileSync(path, o.dmg ?? 'the dmg'); onPercent(100); log.push('download'); return true },
      attach: async (dmg, mount) => { log.push(`attach ${dmg} ${mount}`) },
      detach: async (mount) => { log.push(`detach ${mount}`) },
      apps: async (mount) => o.apps ?? [`${mount}/Meeting Buddy.app`],
      plist: async (_app, key) => (key === 'CFBundleIdentifier' ? o.bundleId ?? BUNDLE_ID : o.version ?? '0.3.130'),
      makeMount: async () => join(dir, 'mount'),
      writeScript: async (contents) => { const f = join(dir, 'install.sh'); writeFileSync(f, contents); return f },
      spawnDetached: (script, args) => { spawned = { script, args } },
      remove: async (path) => { log.push(`remove ${path}`); rmSync(path, { force: true }) },
      pid: 4242, target: join(dir, 'Applications', 'Meeting Buddy.app'),
    }
    return { deps, log, dir, spawned: () => spawned }
  }
  const update = { version: '0.3.130', url: 'https://github.com/o/r/a.dmg', sha256: SHA, source: 'github' as const }

  it('a checked download hands the installer script its paths as arguments, never inside the script', async () => {
    const s = system()
    const phases: string[] = [], percents: number[] = []
    expect(await prepareDirectInstall(update, s.deps, (p) => percents.push(p), (p) => phases.push(p))).toEqual({ ok: true })
    expect(percents).toEqual([100])
    expect(phases).toEqual(['verifying', 'installing', 'restarting'])
    // the checked image is detached before the script starts: the script mounts the .dmg itself once this copy is gone
    expect(s.log.at(-1)).toBe(`detach ${join(s.dir, 'mount')}`)
    expect(s.spawned()).toEqual({ script: join(s.dir, 'install.sh'), args: ['4242', '/tmp/mb-update-0.3.130.dmg', s.deps.target, join(s.dir, 'mount'), 'Meeting Buddy.app'] })
    for (const step of ['kill -0 "$PID"', 'kill -TERM "$PID"', 'hdiutil attach', 'ditto "$SRC" "$STAGE"', 'rm -rf "$DEST"', 'mv "$STAGE" "$DEST"', 'xattr -cr "$DEST"',
      'codesign --force --deep --sign - "$DEST"', 'hdiutil detach "$MNT"', 'rm -f "$DMG"', 'open -n "$DEST"']) expect(INSTALL_SCRIPT).toContain(step)
    // the old app goes only after the new one was copied out of the image
    expect(INSTALL_SCRIPT.indexOf('ditto "$SRC" "$STAGE"')).toBeLessThan(INSTALL_SCRIPT.indexOf('rm -rf "$DEST"'))
    expect(INSTALL_SCRIPT).not.toMatch(/0\.3\.130|Meeting Buddy\.app/)
  })
  it('a checksum, bundle id or version that doesn\'t match installs nothing and cleans up', async () => {
    const wrongSum = system({ dmg: 'tampered' })
    expect(await prepareDirectInstall(update, wrongSum.deps)).toEqual({ ok: false, error: 'checksum' })
    expect(wrongSum.spawned()).toBeUndefined()
    expect(wrongSum.log).toContain('remove /tmp/mb-update-0.3.130.dmg')
    const otherApp = system({ bundleId: 'com.evil.app' })
    expect(await prepareDirectInstall(update, otherApp.deps)).toEqual({ ok: false, error: 'bundle' })
    expect(otherApp.log).toContain(`detach ${join(otherApp.dir, 'mount')}`)
    expect(await prepareDirectInstall(update, system({ version: '0.3.129' }).deps)).toEqual({ ok: false, error: 'bundle' })
    expect(await prepareDirectInstall(update, system({ apps: [] }).deps)).toEqual({ ok: false, error: 'bundle' })
  })
  it('SHA-256 is checked when given', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mb-sha-'))
    dirs.push(dir)
    const f = join(dir, 'x.dmg')
    writeFileSync(f, 'the dmg')
    expect(await checksumMatches(f, SHA)).toBe(true)
    expect(await checksumMatches(f, SHA.toUpperCase())).toBe(true)
    expect(await checksumMatches(f, '0'.repeat(64))).toBe(false)
    expect(await checksumMatches(f, undefined)).toBe(true)
  })
})
