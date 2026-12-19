import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BUNDLE_ID, INSTALL_SCRIPT, allowedDownload, installArgs, checksumMatches, dmgPath, findDirectUpdate, newerVersion, parseGithubRelease, parseServerManifest,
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
      'codesign --force --deep --sign - "$DEST"', 'hdiutil detach "$MNT"', 'rm -f "$DMG"', 'open -a "$DEST" --args --show-window']) expect(INSTALL_SCRIPT).toContain(step)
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

/**
 * INSTALL_SCRIPT run for real: a throwaway old app, a real .dmg holding the new one (hdiutil), and open, security,
 * codesign and lsregister stubbed in PATH, so nothing opens, signs or registers anything on this Mac.
 */
describe.skipIf(process.platform !== 'darwin')('the install script, run', () => {
  const stub = (dir: string, name: string, body: string) => { writeFileSync(join(dir, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 }) }
  const bundle = (root: string, version: string) => {
    mkdirSync(join(root, 'Meeting Buddy.app/Contents/Resources'), { recursive: true })
    // a throwaway id: never com.meetingbuddy.app, no URL schemes
    writeFileSync(join(root, 'Meeting Buddy.app/Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.example.mb-install-test</string><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`)
    writeFileSync(join(root, 'Meeting Buddy.app/Contents/Resources/version.txt'), version)
  }
  function run(o: { identity?: string; identityName?: string; developerId?: boolean; authority?: string; verifyFails?: boolean } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'mb-install-run-'))
    dirs.push(dir)
    const bin = join(dir, 'bin'), calls = join(dir, 'calls.log')
    mkdirSync(bin)
    stub(bin, 'open', `echo "open $*" >> "${calls}"`)
    stub(bin, 'security', o.identity ? `echo '  1) ${o.identity} "${o.identityName ?? 'Meeting Buddy Local'}"'; echo '     1 valid identities found'` : `echo '     0 valid identities found'`)
    // codesign -dv --verbose=2 answers on stderr, as the real one does; an ad-hoc signature names no Authority
    const authority = o.developerId ? 'Developer ID Application: Someone (ABCDE12345)' : o.authority
    stub(bin, 'codesign', `echo "codesign $*" >> "${calls}"${authority ? `; [ "$1" = -dv ] && echo 'Authority=${authority}' >&2` : ''}${o.verifyFails ? '; [ "$1" = --verify ] && exit 1' : ''}; exit 0`)
    stub(bin, 'lsregister', `echo "lsregister $*" >> "${calls}"`)
    const apps = join(dir, 'apps'), src = join(dir, 'src')
    bundle(apps, '0.3.120')
    bundle(src, '0.3.121')
    const dmg = join(dir, 'update.dmg')
    const made = spawnSync('hdiutil', ['create', '-quiet', '-fs', 'HFS+', '-format', 'UDZO', '-volname', 'MBInstallTest', '-srcfolder', src, dmg], { encoding: 'utf8' })
    expect(made.status, made.stderr).toBe(0)
    const scriptDir = join(dir, 'script'), script = join(scriptDir, 'install.sh')
    mkdirSync(scriptDir)
    writeFileSync(script, INSTALL_SCRIPT, { mode: 0o700 })
    const dead = spawnSync('true').pid!
    const dest = join(apps, 'Meeting Buddy.app'), mount = join(dir, 'mount'), log = join(dir, 'install.log')
    const r = spawnSync('/bin/bash', [script, ...installArgs({ pid: dead, dmg, target: dest, mount, app: '/Volumes/x/Meeting Buddy.app' })], {
      encoding: 'utf8', timeout: 50_000, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MB_UPDATE_LOG: log, MB_LSREGISTER: join(bin, 'lsregister') } })
    return { r, dir, dest, dmg, mount, script, scriptDir, calls: readFileSync(calls, 'utf8'), log: readFileSync(log, 'utf8') }
  }

  it('replaces the old app with the image\'s, cleans up, signs ad-hoc without an identity and opens it in front', () => {
    const s = run()
    expect(s.r.status, s.log).toBe(0)
    expect(readFileSync(join(s.dest, 'Contents/Resources/version.txt'), 'utf8')).toBe('0.3.121')
    expect(existsSync(`${s.dest}.mb-update-new`)).toBe(false)
    for (const gone of [s.dmg, s.mount, s.script, s.scriptDir]) expect(existsSync(gone), gone).toBe(false)
    expect(s.log).toContain('installed')
    expect(s.calls.split('\n').filter(Boolean)).toEqual([
      `codesign -dv --verbose=2 ${s.dest}`,
      `codesign --force --deep --sign - ${s.dest}`,
      `lsregister -f ${s.dest}`,
      `open -a ${s.dest} --args --show-window`,
    ])
  }, 60_000)

  it('signs with a stable identity on this Mac when there is one', () => {
    const s = run({ identity: 'ABCDEF0123456789ABCDEF0123456789ABCDEF01' })
    expect(s.r.status, s.log).toBe(0)
    expect(s.calls).toContain(`codesign --force --deep --sign ABCDEF0123456789ABCDEF0123456789ABCDEF01 ${s.dest}`)
    expect(s.calls).not.toContain('--sign -')
    expect(s.calls.trim().split('\n').at(-1)).toBe(`open -a ${s.dest} --args --show-window`)
  }, 60_000)

  it('keeps a Developer ID signature the new version came with', () => {
    const s = run({ developerId: true, identity: 'ABCDEF0123456789ABCDEF0123456789ABCDEF01' })
    expect(s.r.status, s.log).toBe(0)
    expect(s.log).toContain('keeping its Developer ID signature')
    expect(s.calls).not.toContain('--force')
    expect(s.calls.trim().split('\n').at(-1)).toBe(`open -a ${s.dest} --args --show-window`)
  }, 60_000)

  // macOS keeps Calendar and Reminders grants for a certificate's designated requirement, not for an ad-hoc cdhash
  it('keeps a valid certificate signature the new version came with, so privacy grants carry over', () => {
    const s = run({ authority: 'Yogurt Local', identity: 'ABCDEF0123456789ABCDEF0123456789ABCDEF01' })
    expect(s.r.status, s.log).toBe(0)
    expect(s.calls).toContain(`codesign --verify --deep --strict ${s.dest}`)
    expect(s.log).toContain('keeping its signature by Yogurt Local')
    expect(s.calls).not.toContain('--force')
    expect(s.calls.trim().split('\n').at(-1)).toBe(`open -a ${s.dest} --args --show-window`)
  }, 60_000)

  it('signs again when the certificate signature it came with doesn\'t verify', () => {
    const s = run({ authority: 'Yogurt Local', verifyFails: true })
    expect(s.r.status, s.log).toBe(0)
    expect(s.log).not.toContain('keeping its signature')
    expect(s.calls).toContain(`codesign --force --deep --sign - ${s.dest}`)
  }, 60_000)

  it('signs with a Yogurt Local identity on this Mac', () => {
    const s = run({ identity: 'ABCDEF0123456789ABCDEF0123456789ABCDEF01', identityName: 'Yogurt Local' })
    expect(s.r.status, s.log).toBe(0)
    expect(s.calls).toContain(`codesign --force --deep --sign ABCDEF0123456789ABCDEF0123456789ABCDEF01 ${s.dest}`)
    expect(s.calls).not.toContain('--sign -')
  }, 60_000)
})
