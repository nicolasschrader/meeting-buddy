import { execFile } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'

let resolved: Promise<void> | undefined

/**
 * Packaged macOS/Linux Electron apps start with a minimal PATH that omits
 * `~/.local/bin`, `/opt/homebrew/bin`, etc. Merge the user's login shell PATH
 * and common CLI install directories once per launch so `claude` and `codex`
 * are found without requiring full paths.
 */
export function ensureShellPath(): Promise<void> {
  if (resolved) return resolved
  resolved = (async () => {
    if (process.platform === 'win32') return
    const home = os.homedir()
    const extras = [
      path.join(home, '.local', 'bin'),
      '/opt/homebrew/bin',
      '/opt/homebrew/sbin',
      '/usr/local/bin',
      path.join(home, '.npm-global', 'bin'),
    ]
    const shell = process.env.SHELL || '/bin/zsh'
    const fromShell = await new Promise<string[]>((resolve) => {
      execFile(
        shell,
        ['-ilc', 'printf %s "$PATH"'],
        { timeout: 3000, env: { ...process.env, HOME: home } },
        (err, stdout) => {
          if (err || !stdout) return resolve([])
          resolve(stdout.trim().split(':').filter(Boolean))
        },
      )
    })
    const current = (process.env.PATH ?? '').split(':').filter(Boolean)
    const seen = new Set<string>()
    const merged: string[] = []
    for (const dir of [...fromShell, ...current, ...extras]) {
      if (dir && !seen.has(dir)) {
        seen.add(dir)
        merged.push(dir)
      }
    }
    process.env.PATH = merged.join(':')
  })()
  return resolved
}

export function expandHome(p: string): string {
  return p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p
}
