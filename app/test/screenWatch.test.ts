import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FRESH_MS } from '../src/main/liveChat/presentation'

const native = join(__dirname, '../native/yogurt-mac')
const swift = readFileSync(join(native, 'main.swift'), 'utf8')
const between = (from: string, to: string) => swift.slice(swift.indexOf(from), swift.indexOf(to))

describe('yogurt-mac screen-watch', () => {
  it('says when it began to look, looks at the window server last, and stops asking slow apps in time for the next line', () => {
    const loop = between('func watchScreen()', 'func watchCalls(')
    const order = ['let started = Date()', 'shareWindow(until: started.addingTimeInterval(0.4))', 'CGDisplayIsInMirrorSet', 'let watched', '"t": Int(started.', 'RunLoop.current.run'].map((x) => loop.indexOf(x))
    expect(order).not.toContain(-1)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // two slowest readings (0.4 s and one last question of 0.2 s) with a pause between them
    expect(2 * 600 + 250).toBeLessThan(FRESH_MS)
  })
})

/** compiled by swiftc: a second or two each. The capture opens a small window on this screen, so only when asked for */
const helper = process.env.YOGURT_SCREEN_WATCH_BIN
describe.runIf(process.platform === 'darwin')('compiled', () => {
  let dir: string
  const build = (name: string, source: string) => { execFileSync('xcrun', ['swiftc', '-target', 'arm64-apple-macos14.4', source, '-o', join(dir, name)], { stdio: 'pipe' }); return join(dir, name) }
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'yogurt-screen-watch-')) })
  afterAll(() => { rmSync(dir, { recursive: true, force: true }) })

  it('knows the share windows of Zoom, Teams and Chromium, in English and German, and no other', () => {
    const rule = join(dir, 'rule.swift')
    writeFileSync(rule, `import Foundation\n${between('func isShareTitle', '/// The windows call apps put up')}\nfor l in CommandLine.arguments.dropFirst() { print(isShareTitle(String(l.dropFirst(2)), teams: l.hasPrefix("t"))) }\n`)
    const run = (teams: boolean, titles: string[]) => execFileSync(build('rule', rule), titles.map((x) => `${teams ? 't' : '-'}:${x}`), { encoding: 'utf8' }).trim().split('\n').map((x) => x === 'true')
    const shares = ['zoom floating video window', 'zoom share toolbar window', 'Sharing control bar | Microsoft Teams', 'meet.google.com is sharing your screen.', 'meet.google.com is sharing a window.', 'meet.google.com is sharing your screen and audio.',
      'meet.google.com hat deinen Bildschirm freigegeben.', 'meet.google.com hat ein Fenster geteilt.', 'meet.google.com teilt Bildschirm und Audio.', 'meet.google.com teilt ein Fenster und Audio.']
    const others = ['', 'Zoom Meeting', 'Bildschirm teilen – Hilfe', 'Freigabe Budget 2027 | Microsoft Teams', 'Freigabesteuerung', 'Meet – abc-defg-hij']
    expect(run(false, [...shares, ...others])).toEqual([...shares.map(() => true), ...others.map(() => false)])
    expect(run(true, ['Freigabesteuerungsleiste | Microsoft Teams', 'Freigabe Budget 2027 | Microsoft Teams'])).toEqual([true, false])
  }, 60_000)

  it.runIf(helper).each([[false], [true]])('a real capture of a window of its own is seen while it lasts, and not before or after (protected: %s)', async (kept) => {
    const capture = build('capture', join(native, 'tests/CaptureOwnWindow.swift'))
    const lines: Array<{ t: number; watched: boolean | null; got: number }> = []
    const watch = spawn(helper!, ['screen-watch'], { stdio: ['pipe', 'pipe', 'ignore'] })
    let rest = ''
    watch.stdout.on('data', (d: Buffer) => { const parts = (rest + d.toString()).split('\n'); rest = parts.pop()!; for (const p of parts) lines.push({ ...JSON.parse(p), got: Date.now() }) })
    const said = await new Promise<Array<{ t: number; at: string; blank?: boolean }>>((done, failed) => {
      let out = '', err = ''
      const c = spawn(capture, kept ? ['--protected'] : [], { stdio: ['ignore', 'pipe', 'pipe'] })
      c.stdout.on('data', (d: Buffer) => { out += d.toString() })
      c.stderr.on('data', (d: Buffer) => { err += d.toString() })
      c.on('exit', (code) => (code ? failed(new Error(`capture ${code}: ${err}`)) : done(out.trim().split('\n').map((l) => JSON.parse(l)))))
    }).finally(() => watch.stdin.end())
    const at = (x: string) => said.find((l) => l.at === x)!, frame = at('frame'), ended = at('ended')
    const seen = lines.find((l) => l.watched)!, clear = lines.find((l) => l.t > ended.t && !l.watched)!
    console.log(JSON.stringify({ protected: kept, blank: frame.blank, lines: lines.length, seenAfterFirstFrameMs: seen.got - frame.t, clearAfterEndMs: clear.got - ended.t, slowestReadingMs: Math.max(...lines.map((l) => l.got - l.t)) }))
    expect(lines.filter((l) => l.got < frame.t - 700).every((l) => l.watched === false)).toBe(true)
    expect(seen.got - frame.t).toBeLessThan(FRESH_MS)
    expect(lines.filter((l) => l.t > seen.t && l.got < ended.t).every((l) => l.watched === true)).toBe(true)
    expect(clear.got - ended.t).toBeLessThan(FRESH_MS)
    // what macOS hands out of a window that is kept out of captures
    expect(frame.blank).toBe(kept)
  }, 60_000)
})
