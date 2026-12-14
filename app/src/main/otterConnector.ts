import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { OtterStatus } from '../shared/types'

/**
 * Otter, the mail app, when it is on this Mac: follow-up drafts open in it (it handles mailto: links), else in the
 * default mail app. A checkout of its source is reported too, for development, but can't open drafts by itself.
 */

export function otterStatus(o: { home?: string; exists?: (p: string) => boolean } = {}): OtterStatus {
  const has = o.exists ?? existsSync
  const home = o.home ?? homedir()
  const appPath = ['/Applications/Otter.app', join(home, 'Applications', 'Otter.app')].find(has) ?? null
  const devRepo = [join(home, 'Projects', 'otter')].find(has) ?? null
  return { installed: !!appPath, appPath, devRepo }
}

export const mailtoOf = (d: { to?: string; subject: string; body: string }) =>
  `mailto:${d.to ? encodeURIComponent(d.to) : ''}?subject=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(d.body)}`

/** open -a Otter <mailto>, without a shell; otherwise the system's mail app through openExternal */
export async function openDraft(d: { to?: string; subject: string; body: string }, o: { openExternal(url: string): Promise<void>; status?: OtterStatus; platform?: string }): Promise<{ ok: boolean; via: 'otter' | 'mailto'; error?: string }> {
  const url = mailtoOf(d)
  const status = o.status ?? otterStatus()
  if (status.appPath && (o.platform ?? process.platform) === 'darwin') {
    const opened = await new Promise<boolean>((resolve) => execFile('/usr/bin/open', ['-a', status.appPath!, url], { timeout: 10_000 }, (err) => resolve(!err)))
    if (opened) return { ok: true, via: 'otter' }
  }
  try { await o.openExternal(url); return { ok: true, via: 'mailto' } } catch (e) { return { ok: false, via: 'mailto', error: e instanceof Error ? e.message : String(e) } }
}
