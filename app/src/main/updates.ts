import { execFile, spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { chmod, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { app, BrowserWindow, ipcMain, net, Notification } from 'electron'
import type { AppUpdater } from 'electron-updater'
import { t } from '../shared/i18n'
import type { DirectInstallResult, UpdateStatus } from '../shared/types'
import { autoUpdateOn, loadSettings, updateSettings } from './settings'
import { findDirectUpdate, newerVersion, prepareDirectInstall, type DirectInstallDeps, type DirectUpdate, type FetchJson } from './updateDirect'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
/** how often a running copy asks itself whether today's check is due */
const TICK_MS = 15 * 60 * 1000
/** a direct install: how long the usual quit may take before the app exits anyway (the script waits 15 s, then TERMs) */
const EXIT_AFTER_MS = 8_000

/**
 * Each copy fetches latest*.yml about once per UTC day, so the release feed's daily downloads roughly count the copies
 * in use (no telemetry). Due when it never checked, on a later UTC day (once this copy's jitter, under an hour, has
 * passed, so copies don't all ask GitHub at midnight), after more than 24 h, or when the saved time is in the future
 * (the clock went back: that time can't be trusted, and waiting for it could mean weeks without updates).
 */
export function updateCheckDue(o: { now: number; last: number | undefined; jitterMs: number; on: boolean }): boolean {
  if (!o.on) return false
  const last = o.last
  if (typeof last !== 'number' || !Number.isFinite(last) || last > o.now || o.now - last >= DAY_MS) return true
  const today = Math.floor(o.now / DAY_MS) * DAY_MS
  return last < today && o.now >= today + Math.min(Math.max(o.jitterMs, 0), HOUR_MS - 1)
}

/** The feed file electron-updater reads on each platform: latest-mac.yml, latest.yml (Windows) or latest-linux.yml. */
export function feedFile(platform: string): string {
  return platform === 'darwin' ? 'latest-mac.yml' : platform === 'win32' ? 'latest.yml' : 'latest-linux.yml'
}

/** Meeting Buddy's releases; MEETING_BUDDY_UPDATE_REPO (owner/repo) points a copy at another repository, e.g. for testing a release */
export const feedRepo = (env: string | undefined = process.env.MEETING_BUDDY_UPDATE_REPO): string =>
  env && /^[\w.-]+\/[\w.-]+$/.test(env) ? env : 'nicolasschrader/meeting-buddy'

/** The newest release's feed, as GitHub serves it: the same file, and the same download count, as the updater's own check. */
export const feedUrl = (platform: string): string => `https://github.com/${feedRepo()}/releases/latest/download/${feedFile(platform)}`

/** What Settings says when an update fails: an unsigned build and a lost connection get their own words, anything else a general line */
export function describeError(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err ?? '')
  if (/code signature|code requirement/i.test(text)) {
    return t("This copy of Meeting Buddy isn't signed with an Apple Developer ID yet, so macOS won't auto-install updates. Download the new version or sign the release.")
  }
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|net::|network|socket hang up/i.test(text)) {
    return t("Couldn't reach the update server. Check your internet connection and try again.")
  }
  return t("Couldn't check for updates.")
}

/**
 * Installed copies update themselves from GitHub Releases (latest-mac.yml, latest.yml for the Windows installer,
 * latest-linux.yml). Not while developing, testing, or on a separate profile; on Linux only the AppImage can replace itself.
 * Never in a preview build (preview.yml by hand): it was never released, so there is nothing to look for.
 */
export function updatesOn(o: { packaged: boolean; fake: boolean; profile: boolean; feed: boolean; platform?: string; appImage?: boolean; preview?: boolean }): boolean {
  return o.packaged && !o.fake && !o.profile && o.feed && !o.preview && (o.platform !== 'linux' || !!o.appImage)
}

/** preview.yml marks a build made by hand (not for a release) in the packaged package.json */
export const isPreviewBuild = (packageJson: string): boolean => {
  try { return JSON.parse(packageJson).yogurtPreview === true } catch { return false }
}

let updater: AppUpdater | undefined
let installOnQuit = false

/** After quit, installs a downloaded version and reopens if that was requested via Settings. */
export function finishQuit(): void {
  if (installOnQuit && updater) updater.quitAndInstall(true, true)
  else app.quit()
}

const run = (file: string, args: string[]) => new Promise<string>((resolve, reject) =>
  execFile(file, args, { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(String(stdout)))))

/** signed with an Apple Developer ID, so Squirrel.Mac can install updates; an ad-hoc signed copy installs them directly */
export async function signedWithDeveloperId(execPath = process.execPath): Promise<boolean> {
  const bundle = execPath.replace(/\/Contents\/MacOS\/[^/]+$/, '')
  try {
    const out = await new Promise<string>((resolve) => execFile('codesign', ['-dv', '--verbose=2', bundle], { timeout: 20_000 }, (_err, stdout, stderr) => resolve(`${stdout}${stderr}`)))
    return /Authority=Developer ID Application/.test(out)
  } catch { return false }
}

const fetchJson: FetchJson = async (url, headers = {}) => {
  const r = await net.fetch(url, { cache: 'no-store', headers: { 'user-agent': 'MeetingBuddy-Updater', ...headers } })
  if (!r.ok) return { ok: false }
  try { return { ok: true, json: await r.json() } } catch { return { ok: false } }
}

/** the real system for direct installs: Electron's network, hdiutil, PlistBuddy and a detached bash */
const systemDirect = (): DirectInstallDeps => ({
  async download(url, path, onPercent) {
    const r = await net.fetch(url, { cache: 'no-store', headers: { 'user-agent': 'MeetingBuddy-Updater' } })
    if (!r.ok || !r.body) return false
    // a file or link already at that path in /tmp is never written through: removed, then made new (wx)
    await rm(path, { force: true })
    const total = Number(r.headers.get('content-length')) || 0
    let got = 0, last = -1
    const counted = Readable.fromWeb(r.body as import('node:stream/web').ReadableStream<Uint8Array>).on('data', (c: Buffer) => {
      got += c.length
      const p = total ? Math.min(100, Math.floor((got / total) * 100)) : 0
      if (p !== last) { last = p; onPercent(p) }
    })
    await pipeline(counted, createWriteStream(path, { flags: 'wx', mode: 0o600 }))
    return true
  },
  attach: async (dmg, mount) => { await run('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, dmg]) },
  detach: async (mount) => { await run('hdiutil', ['detach', mount, '-quiet']).catch(() => run('hdiutil', ['detach', mount, '-force', '-quiet'])) },
  apps: async (mount) => (await readdir(mount)).filter((f) => f.endsWith('.app')).map((f) => `${mount}/${f}`),
  plist: (bundle, key) => run('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, `${bundle}/Contents/Info.plist`]),
  makeMount: () => mkdtemp('/tmp/mb-update-mount-'),
  async writeScript(contents) {
    const dir = await mkdtemp('/tmp/mb-update-script-'), file = `${dir}/install.sh`
    await writeFile(file, contents, { mode: 0o700 })
    await chmod(file, 0o700)
    return file
  },
  spawnDetached: (script, args) => { spawn('/bin/bash', [script, ...args], { detached: true, stdio: 'ignore' }).unref() },
  remove: (path) => rm(path, { force: true }),
  pid: process.pid,
})

/**
 * Settings → Updates: the version, what the updater is doing, the on/off switch, and Restart Yogurt once a version is ready.
 * available: false in a build that never updates (see updatesOn); Settings then shows only the version.
 * DOES NOT WORK WHILE RECORDING.
 */
export async function hookUpdates(d: { file: string; available: boolean; recording(): boolean; /** started by an AI app and not opened yet: no notification (#147) */ quiet?(): boolean; /** fake mode: a version already downloaded */ fake?: { version: string; restarted(): void }; /** tests */ now?(): number; jitterMs?: number; ping?(url: string): Promise<{ ok: boolean }>
  /** a packaged Mac copy that may install directly when it isn't signed with a Developer ID (no release feed needed: local builds have none) */
  directAvailable?: boolean
  /** the connected team server's address, asked for /v1/app/update before GitHub (null: none connected) */
  serverUrl?(): string | null
  /** tests: whether this copy is signed with a Developer ID, and the network and system a direct install uses */
  direct?: { developerId: boolean; fetchJson?: FetchJson; system?: DirectInstallDeps; exitAfterMs?: number } }): Promise<void> {
  // an ad-hoc or locally signed Mac copy: Squirrel.Mac refuses every version for it, so it finds and installs them directly
  const mac = process.platform === 'darwin'
  const directOn = mac && !d.fake && !!d.directAvailable && !(d.direct ? d.direct.developerId : await signedWithDeveloperId())
  const now = d.now ?? Date.now
  const jitterMs = d.jitterMs ?? Math.floor(Math.random() * HOUR_MS)
  let runningVersion = app.getVersion()
  let state: UpdateStatus['state'] = 'idle'
  let next: string | undefined, dismissedVersion: string | undefined
  let downloadPercent: number | undefined, errorMessage: string | undefined, phase: UpdateStatus['phase']
  /** a version found for a direct install (directOn), or Squirrel's notes and source */
  let direct: DirectUpdate | undefined, releaseNotes: string | undefined, source: UpdateStatus['source']
  const status = (): UpdateStatus => {
    const on = autoUpdateOn(loadSettings(d.file))
    return { version: runningVersion, available: d.available || !!d.fake || directOn, on, state, next, dismissed: !!next && next === dismissedVersion,
      ...(downloadPercent != null ? { downloadPercent, progress: downloadPercent } : {}), ...(phase ? { phase } : {}), ...(errorMessage ? { errorMessage } : {}),
      ...(direct ? { directDownloadUrl: direct.url } : {}), ...(releaseNotes ? { releaseNotes } : {}), ...(source ? { source } : {}) }
  }
  const broadcast = () => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('updates:status', status()) }
  // a new state starts clean: no progress or error left over from the one before
  const set = (s: UpdateStatus['state'], version?: string, o: { percent?: number; error?: string } = {}) => {
    state = s
    if (version) next = version
    downloadPercent = o.percent
    phase = undefined
    errorMessage = o.error
    broadcast()
  }

  ipcMain.handle('updates:status', status)
  ipcMain.handle('updates:set', (_e, on: unknown) => {
    if (typeof on !== 'boolean') return status()
    updateSettings(d.file, { autoUpdate: on ? undefined : false })
    // off means off: a version that already downloaded doesn't install on quit either (Restart Yogurt still can)
    if (updater) updater.autoInstallOnAppQuit = on
    if (on) check()
    return status()
  })
  ipcMain.handle('updates:check', () => { check() })
  ipcMain.handle('updates:install-direct', () => installDirect())
  ipcMain.handle('updates:later', () => {
    if (state !== 'ready' || !next) return
    dismissedVersion = next
    set(state)
  })
  ipcMain.handle('updates:restart', () => {
    if (state !== 'ready' || d.recording()) return false
    // fake mode: as if Yogurt came back on the new version
    if (d.fake) {
      d.fake.restarted()
      runningVersion = d.fake.version
      next = undefined
      set('latest')
      return true
    }
    installOnQuit = true
    app.quit()
    return true
  })
  // the team server's build first, else GitHub's newest release: found here, installed only by installDirect
  let looking = false
  const lookDirect = async () => {
    if (looking) return
    looking = true
    try {
      set('checking')
      const found = await findDirectUpdate({ current: runningVersion, serverUrl: d.serverUrl?.() ?? null, github: true, repo: feedRepo(), arch: process.arch, fetchJson: d.direct?.fetchJson ?? fetchJson })
      checked()
      direct = found; releaseNotes = found?.notes; source = found?.source
      if (found) set('idle', found.version)
      else { next = undefined; set('latest') }
    } catch (e) {
      console.warn('checking for a direct update failed', e instanceof Error ? e.message : e)
      set('error', undefined, { error: describeError(e) })
    } finally { looking = false }
  }
  // right away: at start (when due), Check for updates, and turning updates back on
  const check = () => {
    if (d.fake || !autoUpdateOn(loadSettings(d.file)) || state === 'ready' || state === 'downloading') return
    if (directOn) void lookDirect()
    else updater?.checkForUpdates().catch(() => {})
  }
  async function installDirect(): Promise<DirectInstallResult> {
    if (!directOn) return { ok: false, error: 'unsupported' }
    if (d.recording()) return { ok: false, error: 'recording' }
    const u = direct
    if (!u || !newerVersion(u.version, runningVersion) || state === 'downloading') return { ok: false, error: 'nothing-new' }
    set('downloading', u.version, { percent: 0 })
    phase = 'downloading'
    broadcast()
    // every ~2 % or 150 ms at most, and always 100: the windows see the download move without hearing every chunk
    let sentAt = 0
    // a recording started during the download: nothing installs (the app would quit under it)
    const r = await prepareDirectInstall(u, { ...(d.direct?.system ?? systemDirect()), ready: () => !d.recording() }, (raw) => {
      const percent = Math.max(0, Math.min(100, Math.round(raw)))
      if (state !== 'downloading' || phase !== 'downloading' || percent === downloadPercent) return
      if (percent < 100 && percent - (downloadPercent ?? 0) < 2 && now() - sentAt < 150) return
      sentAt = now()
      downloadPercent = percent
      broadcast()
    }, (p) => { phase = p; downloadPercent = 100; broadcast() }) // past the download: the bar stays full
    if (!r.ok && r.error === 'recording') { set('idle', u.version); return { ok: false, error: 'recording' } }
    if (!r.ok) {
      // a checksum or bundle that doesn't match: never installed, said in the words a damaged model download uses
      const message = r.error === 'checksum' || r.error === 'bundle' ? t('The downloaded file is damaged.')
        : r.error === 'download-failed' ? t('Download interrupted. Check your connection and try again.') : t("Couldn't check for updates.")
      set('error', undefined, { error: message })
      return { ok: false, error: r.error, message }
    }
    // the script waits for this copy to quit, puts the new one in /Applications and opens it. After this reply is sent:
    // the usual quit first (drafts saved, servers stopped), then app.exit, so nothing in before-quit can keep it open
    installOnQuit = false
    setImmediate(() => {
      app.quit()
      setTimeout(() => app.exit(0), d.direct?.exitAfterMs ?? EXIT_AFTER_MS).unref?.()
    })
    return { ok: true }
  }
  // any feed that arrived counts as the day's check, a click on Check for updates too; a failed one is tried again next tick
  const checked = () => updateSettings(d.file, { lastUpdateCheck: now() })
  // A copy with a version downloaded and waiting for a restart doesn't ask the updater again, so it would drop out of the
  // daily count until it quits. It fetches the same feed file instead, once a day, and nothing changes in the app:
  // no download, no notification, Settings still says Restart Yogurt. Nothing else is sent.
  const ping = d.ping ?? ((url: string) => net.fetch(url, { cache: 'no-store' }))
  let pinging = false
  const pingFeed = () => {
    if (pinging) return
    pinging = true
    ping(feedUrl(process.platform)).then((r) => { if (r.ok) checked() }).catch(() => {}).finally(() => { pinging = false })
  }
  const checkIfDue = () => {
    const s = loadSettings(d.file)
    if (state === 'checking' || !updateCheckDue({ now: now(), last: s.lastUpdateCheck, jitterMs, on: autoUpdateOn(s) })) return
    if (state === 'ready') pingFeed()
    else check()
  }
  if (d.fake) { set('ready', d.fake.version); return }
  if (directOn) {
    setTimeout(checkIfDue, 30_000)
    setInterval(checkIfDue, TICK_MS)
    return
  }
  if (!d.available) return

  // loaded here: it reads Electron's app as it loads, which tests don't have
  updater = (await import('electron-updater')).default.autoUpdater
  updater.autoDownload = true
  updater.autoInstallOnAppQuit = autoUpdateOn(loadSettings(d.file))
  updater.logger = null
  // the feed baked in at build time (app-update.yml) unless the environment names another repository
  if (process.env.MEETING_BUDDY_UPDATE_REPO) {
    const [owner, repo] = feedRepo().split('/')
    updater.setFeedURL({ provider: 'github', owner, repo })
  }
  updater.on('checking-for-update', () => set('checking'))
  updater.on('update-not-available', () => { checked(); set('latest') })
  updater.on('update-available', (info) => {
    checked()
    source = 'squirrel'
    const notes = typeof info.releaseNotes === 'string' ? info.releaseNotes : Array.isArray(info.releaseNotes) ? info.releaseNotes.map((n) => n.note ?? '').join('\n\n') : ''
    releaseNotes = notes.trim() ? notes.trim().slice(0, 20_000) : releaseNotes
    set('downloading', info.version, { percent: 0 })
  })
  // whole percents only, so the windows hear about it at most a hundred times
  updater.on('download-progress', (p) => {
    const percent = Math.max(0, Math.min(100, Math.floor(p.percent)))
    if (state !== 'downloading' || percent === downloadPercent) return
    downloadPercent = percent
    broadcast()
  })
  updater.on('update-downloaded', (info) => {
    set('ready', info.version)
    if (!Notification.isSupported() || d.quiet?.()) return
    new Notification({ title: t('Yogurt {version} is ready', { version: info.version }), body: t('It installs the next time you quit Yogurt.') }).show()
  })
  updater.on('error', (err) => {
    console.warn('checking for a new version failed', err.message)
    set('error', undefined, { error: describeError(err) })
  })
  setTimeout(checkIfDue, 30_000)
  setInterval(checkIfDue, TICK_MS)
}
