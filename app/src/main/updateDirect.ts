import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'

/**
 * Direct updates for macOS builds Squirrel.Mac can't update (ad-hoc signed, so it refuses the new version): the
 * newest version is found on the connected team server (GET <server>/v1/app/update) or on GitHub Releases, its .dmg
 * downloaded and checked (SHA-256 when given, the app's bundle id and version), and a detached script swaps it into
 * /Applications once this copy has quit. No Electron here: updates.ts wires it, tests run every piece of it.
 */

/** the newest version found, and where to download it */
export type DirectUpdate = { version: string; url: string; sha256?: string; notes?: string; source: 'server' | 'github' }

export const BUNDLE_ID = 'com.meetingbuddy.app'
export const APP_TARGET = '/Applications/Meeting Buddy.app'
/** strict: a version also names the downloaded file, so nothing else may get into that path */
const SEMVER = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-([0-9A-Za-z.-]{1,40}))?$/
const SHA256 = /^[0-9a-f]{64}$/

export const isVersion = (v: unknown): v is string => typeof v === 'string' && SEMVER.test(v)
const cleanVersion = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined
  const s = v.trim().replace(/^v/i, '')
  return isVersion(s) ? s : undefined
}

/** a is newer than b (semver; a pre-release is older than its release) */
export function newerVersion(a: string, b: string): boolean {
  const pa = SEMVER.exec(a), pb = SEMVER.exec(b)
  if (!pa || !pb) return false
  for (let i = 1; i <= 3; i++) if (Number(pa[i]) !== Number(pb[i])) return Number(pa[i]) > Number(pb[i])
  if (!pa[4] || !pb[4]) return !pa[4] && !!pb[4]
  return pa[4].localeCompare(pb[4], 'en', { numeric: true }) > 0
}

const cleanSha = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined
  const s = v.trim().toLowerCase().replace(/^sha256:/, '')
  return SHA256.test(s) ? s : undefined
}
const cleanNotes = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 20_000) : undefined)

/** GitHub's own download hosts (a release asset redirects from github.com to one of these) */
const GITHUB_HOSTS = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'])

/**
 * Where a .dmg may come from: GitHub over https, or the connected team server itself (its own origin, over http too:
 * a server on the LAN), never anywhere else a manifest might point.
 */
export function allowedDownload(url: string, serverUrl?: string | null): boolean {
  let u: URL
  try { u = new URL(url) } catch { return false }
  if (u.username || u.password) return false
  if (u.protocol === 'https:' && GITHUB_HOSTS.has(u.hostname)) return true
  if (!serverUrl) return false
  try { return new URL(serverUrl).origin === u.origin && (u.protocol === 'https:' || u.protocol === 'http:') } catch { return false }
}

/**
 * The team server's answer to GET /v1/app/update (server/src/routes/updates.ts):
 * { available: true, version: "0.3.120", dmgUrl: "<publicUrl>/v1/app/update/<file>.dmg", sha256: hex, releaseNotes?: Markdown }
 * (url and notes are read too; a relative url is the server's). available false: nothing to offer. The file is always
 * fetched from the server this copy is connected to: a dmgUrl naming the server's public address by another origin
 * (one LAN address, one public) is read at the connected one, when it is the server's own /v1/app/update/ path.
 * Per architecture: { version, assets: { arm64: { url, sha256 }, x64: { url, sha256 } } } works too.
 */
export function parseServerManifest(raw: unknown, serverUrl: string, arch: string): DirectUpdate | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  if (o.available === false) return undefined
  const version = cleanVersion(o.version)
  const asset = o.assets && typeof o.assets === 'object' ? (o.assets as Record<string, unknown>)[arch] as Record<string, unknown> | undefined : undefined
  const rawUrl = asset?.url ?? o.dmgUrl ?? o.url
  if (!version || typeof rawUrl !== 'string') return undefined
  const base = serverUrl.endsWith('/') ? serverUrl : `${serverUrl}/`
  let u: URL
  try { u = new URL(rawUrl, base) } catch { return undefined }
  if (!allowedDownload(u.toString(), serverUrl) && /^\/v1\/app\/update\/[\w.-]+$/.test(u.pathname)) u = new URL(u.pathname, base)
  const url = u.toString()
  if (!allowedDownload(url, serverUrl) || !/\.dmg$/i.test(u.pathname)) return undefined
  const sha256 = cleanSha(asset?.sha256 ?? o.sha256), notes = cleanNotes(o.releaseNotes ?? o.notes)
  return { version, url, source: 'server', ...(sha256 ? { sha256 } : {}), ...(notes ? { notes } : {}) }
}

/**
 * GitHub's latest release (GET api.github.com/repos/<repo>/releases/latest): its tag, notes and this Mac's .dmg
 * (Meeting-Buddy-mac-<arch>.dmg, else the only .dmg), with the SHA-256 GitHub lists for the asset when it has one.
 */
export function parseGithubRelease(raw: unknown, arch: string): DirectUpdate | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  if (o.draft === true || o.prerelease === true) return undefined
  const version = cleanVersion(o.tag_name)
  const assets = (Array.isArray(o.assets) ? o.assets : []).filter((a): a is Record<string, unknown> =>
    !!a && typeof a === 'object' && typeof (a as Record<string, unknown>).name === 'string' && /\.dmg$/i.test(String((a as Record<string, unknown>).name)))
  const asset = assets.find((a) => String(a.name).toLowerCase().includes(`mac-${arch}`)) ?? (assets.length === 1 ? assets[0] : undefined)
  const url = typeof asset?.browser_download_url === 'string' ? asset.browser_download_url : undefined
  if (!version || !url || !allowedDownload(url)) return undefined
  const sha256 = cleanSha(asset?.digest), notes = cleanNotes(o.body)
  return { version, url, source: 'github', ...(sha256 ? { sha256 } : {}), ...(notes ? { notes } : {}) }
}

/** how a check reads JSON: ok false for anything but a 2xx with JSON (a server without the route is just "no answer") */
export type FetchJson = (url: string, headers?: Record<string, string>) => Promise<{ ok: boolean; json?: unknown }>

/**
 * The newest version this copy could install directly: the team server's first when one is connected, else (github on)
 * the latest GitHub release. undefined: nothing newer than current, or nobody answered.
 */
export async function findDirectUpdate(o: { current: string; serverUrl?: string | null; github: boolean; repo: string; arch: string; fetchJson: FetchJson }): Promise<DirectUpdate | undefined> {
  if (o.serverUrl) {
    try {
      const base = o.serverUrl.replace(/\/+$/, '')
      const r = await o.fetchJson(`${base}/v1/app/update?platform=darwin&arch=${encodeURIComponent(o.arch)}&current=${encodeURIComponent(o.current)}`)
      const m = r.ok ? parseServerManifest(r.json, o.serverUrl, o.arch) : undefined
      if (m) return newerVersion(m.version, o.current) ? m : undefined
    } catch { /* the server can't say: GitHub next */ }
  }
  if (!o.github) return undefined
  const r = await o.fetchJson(`https://api.github.com/repos/${o.repo}/releases/latest`, { accept: 'application/vnd.github+json' })
  const m = r.ok ? parseGithubRelease(r.json, o.arch) : undefined
  return m && newerVersion(m.version, o.current) ? m : undefined
}

/** where the .dmg goes: the version is checked, so it can't leave /tmp */
export function dmgPath(version: string): string {
  if (!isVersion(version)) throw new Error('Invalid version')
  return `/tmp/mb-update-${version}.dmg`
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** the file is the one the manifest named: true when no checksum was given, else only on an exact match */
export async function checksumMatches(path: string, sha256: string | undefined): Promise<boolean> {
  return !sha256 || (await sha256File(path)) === sha256.toLowerCase()
}

/** where the detached script writes what it did (MB_UPDATE_LOG overrides it, for tests) */
export const INSTALL_LOG = '/tmp/mb-direct-update.log'

/**
 * The script that puts the new version in place, run detached once this copy quits. Everything arrives as arguments
 * ($1 pid, $2 the .dmg, $3 the target, $4 the mount point, $5 the bundle's name in the image), never written into the
 * script. It waits up to 15 s for the pid (then TERM), mounts the checked .dmg, copies the app to a staging bundle,
 * and only then deletes the old app completely and moves the new one in, so a failed copy never leaves no app.
 * The .dmg, the mount point and the script itself are removed, and the app is opened again either way, in front
 * (open -a ... --show-window; MB_LSREGISTER overrides the LaunchServices tool, for tests).
 */
export const INSTALL_SCRIPT = `#!/bin/bash
PID="$1"; DMG="$2"; DEST="$3"; MNT="$4"; NAME="$5"
LOG="\${MB_UPDATE_LOG:-${INSTALL_LOG}}"
# a link planted at the log's path is never written through
if [ -L "$LOG" ]; then LOG="$(mktemp /tmp/mb-direct-update.XXXXXX)"; fi
exec >>"$LOG" 2>&1
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
cleanup() { rm -f "$DMG"; rmdir "$MNT" 2>/dev/null; rm -f "$0"; rmdir "$(dirname "$0")" 2>/dev/null; }
log "update: waiting for $PID to quit"
for _ in $(seq 1 75); do kill -0 "$PID" 2>/dev/null || break; sleep 0.2; done
if kill -0 "$PID" 2>/dev/null; then
  log "still running after 15 s: TERM"
  kill -TERM "$PID"
  for _ in $(seq 1 25); do kill -0 "$PID" 2>/dev/null || break; sleep 0.2; done
fi
if kill -0 "$PID" 2>/dev/null; then log "still running: nothing installed"; cleanup; exit 1; fi
mkdir -p "$MNT"
if ! hdiutil attach -nobrowse -noautoopen -readonly -quiet -mountpoint "$MNT" "$DMG"; then
  log "attach failed: nothing installed"; cleanup; open -a "$DEST" --args --show-window; exit 1
fi
SRC="$MNT/$NAME"; STAGE="$DEST.mb-update-new"
rm -rf "$STAGE"
if [ -d "$SRC" ] && ditto "$SRC" "$STAGE"; then
  log "copied; replacing $DEST"
  rm -rf "$DEST"
  if mv "$STAGE" "$DEST"; then
    xattr -cr "$DEST"
    # a Developer ID copy keeps its own signature; so does any other valid certificate signature (Yogurt Local), whose
    # designated requirement macOS privacy grants (Calendar, Reminders) are tied to; else a stable identity on this Mac, else ad-hoc
    SIG="$(codesign -dv --verbose=2 "$DEST" 2>&1)"
    AUTHORITY="$(printf '%s\\n' "$SIG" | grep -m 1 '^Authority=' | cut -d= -f2-)"
    if printf '%s\\n' "$SIG" | grep -q '^Authority=Developer ID Application'; then log "keeping its Developer ID signature"
    elif [ -n "$AUTHORITY" ] && codesign --verify --deep --strict "$DEST"; then log "keeping its signature by $AUTHORITY"
    else
      IDENTITY="$(security find-identity -v -p codesigning 2>/dev/null | grep -E '"(Developer ID Application|Meeting Buddy|Yogurt Local)' | head -n 1 | awk '{print $2}')"
      if [ -n "$IDENTITY" ] && codesign --force --deep --sign "$IDENTITY" "$DEST"; then log "signed with $IDENTITY"
      else codesign --force --deep --sign - "$DEST" || log "ad-hoc signing failed"; fi
    fi
    log "installed"
  else log "move failed"; fi
else log "no app in the image or the copy failed: nothing installed"; fi
rm -rf "$STAGE"
hdiutil detach "$MNT" -force -quiet || log "detach failed"
cleanup
# LaunchServices learns the new bundle, and the old copy's lock and sockets are gone, before it opens in front
"\${MB_LSREGISTER:-/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister}" -f "$DEST" >/dev/null 2>&1 || true
sleep 1
log "opening $DEST"
open -a "$DEST" --args --show-window
`

export const installArgs = (o: { pid: number; dmg: string; target: string; mount: string; app: string }): string[] =>
  [String(o.pid), o.dmg, o.target, o.mount, o.app.slice(o.app.lastIndexOf('/') + 1)]

/** what installDirect needs of the system, so tests run it without one */
export type DirectInstallDeps = {
  /** downloads url to path, reporting whole percents; false: it failed */
  download(url: string, path: string, onPercent: (p: number) => void): Promise<boolean>
  /** mounts the .dmg read-only at mount */
  attach(dmg: string, mount: string): Promise<void>
  detach(mount: string): Promise<void>
  /** the .app bundles at the top of the mounted image */
  apps(mount: string): Promise<string[]>
  /** an Info.plist key of a bundle */
  plist(app: string, key: string): Promise<string>
  makeMount(): Promise<string>
  writeScript(contents: string): Promise<string>
  /** runs the script detached, outliving this copy */
  spawnDetached(script: string, args: string[]): void
  remove(path: string): Promise<void>
  pid: number
  target?: string
  /** asked again right before the script starts (nothing recording); false: nothing installs */
  ready?(): boolean
}

export type DirectInstallError = 'download-failed' | 'checksum' | 'bundle' | 'recording' | 'failed'
/** after the download: the checks, the script written, and right before it starts (this copy quits next) */
export type DirectInstallPhase = 'verifying' | 'installing' | 'restarting'

/**
 * Downloads and checks the new version, then starts the script that installs it once this copy quits. ok: quit now.
 * Nothing changes on any failure: the .dmg is deleted and the image detached. The image is detached before the
 * script starts: the script mounts the checked .dmg itself, once this copy is gone.
 */
export async function prepareDirectInstall(u: DirectUpdate, d: DirectInstallDeps, onPercent: (p: number) => void = () => {},
  onPhase: (p: DirectInstallPhase) => void = () => {}): Promise<{ ok: true } | { ok: false; error: DirectInstallError }> {
  const dmg = dmgPath(u.version)
  let mount: string | undefined
  const fail = async (error: DirectInstallError) => {
    if (mount) await d.detach(mount).catch(() => {})
    await d.remove(dmg).catch(() => {})
    return { ok: false as const, error }
  }
  try {
    if (!(await d.download(u.url, dmg, onPercent))) return fail('download-failed')
    onPhase('verifying')
    if (!(await checksumMatches(dmg, u.sha256))) return fail('checksum')
    mount = await d.makeMount()
    await d.attach(dmg, mount)
    const apps = await d.apps(mount)
    const app = apps.find((a) => /\/Meeting Buddy\.app$/.test(a)) ?? (apps.length === 1 ? apps[0] : undefined)
    if (!app) return fail('bundle')
    const [id, version] = await Promise.all([d.plist(app, 'CFBundleIdentifier'), d.plist(app, 'CFBundleShortVersionString')])
    if (id.trim() !== BUNDLE_ID || version.trim() !== u.version) return fail('bundle')
    if (d.ready && !d.ready()) return fail('recording')
    onPhase('installing')
    await d.detach(mount)
    const script = await d.writeScript(INSTALL_SCRIPT)
    onPhase('restarting')
    d.spawnDetached(script, installArgs({ pid: d.pid, dmg, target: d.target ?? APP_TARGET, mount, app }))
    return { ok: true }
  } catch (e) {
    console.warn('direct update failed', e instanceof Error ? e.message : e)
    return fail('failed')
  }
}
