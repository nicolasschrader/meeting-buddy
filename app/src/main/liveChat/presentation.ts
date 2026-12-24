import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { LiveChatShield, LiveChatShieldReason } from '../../shared/liveChat'

/** one line of yogurt-mac screen-watch, about four a second; t: before its first reading. null: that check couldn't tell */
export type ScreenLine = { t: number; watched: boolean | null; mirrored: boolean | null; sharing: boolean | null; trusted: boolean }
export type ScreenWatch = (onLine: (l: ScreenLine) => void, onEnd: () => void) => { stop(): void }
export type Shield = { shield: LiveChatShield; reason: LiveChatShieldReason | null }
/** the helper's slowest two readings in a row still fit (main.swift: 0.6 s each, 0.25 s apart) */
export const FRESH_MS = 1500

/**
 * Whether chat content may be on this screen: only while the helper keeps saying, freshly, that the window server sees
 * no capture (private API), no call app has a share window up (Accessibility, public) and no display is mirrored. One
 * yes is enough to hide everything; a missing, old or "don't know" answer hides it too. Content protection of the window
 * is asked for on top (engine.ts), and proves nothing by itself: some captures are said to ignore it on newer macOS.
 */
export function createPresentation(d: { watch: ScreenWatch | null; changed(): void; now?: () => number }) {
  const now = d.now ?? Date.now
  let last: ScreenLine | null = null, running: { stop(): void } | null = null, tick: ReturnType<typeof setInterval> | null = null, old: ReturnType<typeof setTimeout> | null = null
  let shown = '', generation = 0
  const state = (): Shield => {
    if (!d.watch) return { shield: 'uncertain', reason: 'unsupported' }
    if (!running || !last) return { shield: 'uncertain', reason: 'checking' }
    if (last.watched || last.sharing) return { shield: 'presenting', reason: 'capture' }
    if (last.mirrored) return { shield: 'presenting', reason: 'mirrored' }
    if (Math.abs(now() - last.t) >= FRESH_MS) return { shield: 'uncertain', reason: 'checking' }
    if (last.watched === false && last.sharing === false && last.mirrored === false) return { shield: 'clear', reason: null }
    return { shield: 'uncertain', reason: last.watched === false && last.mirrored === false && !last.trusted ? 'accessibility' : 'checking' }
  }
  const check = () => { const s = state(), next = `${s.shield} ${s.reason}`; if (next !== shown) { shown = next; d.changed() } }
  /** noticed the moment the last line is too old, not at the next tick */
  const age = () => {
    if (old) clearTimeout(old)
    old = last && setTimeout(check, Math.max(0, last.t + FRESH_MS - now()))
    old?.unref?.()
  }
  const begin = () => {
    if (!d.watch) return
    const mine = ++generation
    last = null
    try {
      running = d.watch((l) => { if (mine === generation) { last = l; age(); check() } }, () => { if (mine === generation) { running = null; last = null; age(); check() } })
    } catch { running = null }
  }
  return {
    state,
    start() {
      if (tick || !d.watch) return
      begin()
      // a helper that went away is started again
      tick = setInterval(() => { if (!running) begin(); check() }, 1000)
      tick.unref?.()
    },
    stop() {
      if (tick) clearInterval(tick)
      tick = null
      if (old) clearTimeout(old)
      old = null
      generation++
      running?.stop(); running = null; last = null
      shown = ''
    },
  }
}

export const helperScreenWatch = (binary: () => string): ScreenWatch => (onLine, onEnd) => {
  const child = spawn(binary(), ['screen-watch'], { stdio: ['pipe', 'pipe', 'ignore'] })
  const flag = (v: unknown) => (typeof v === 'boolean' ? v : null)
  createInterface({ input: child.stdout }).on('line', (l) => {
    try {
      const v = JSON.parse(l) as Record<string, unknown>
      onLine({ t: Number(v.t), watched: flag(v.watched), mirrored: flag(v.mirrored), sharing: flag(v.sharing), trusted: v.trusted === true })
    } catch { /* a cut line: the next comes at once */ }
  })
  child.stdin.on('error', () => {})
  child.on('error', onEnd)
  child.on('exit', onEnd)
  return { stop() { child.stdin.end(); setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL') }, 2000).unref() } }
}
