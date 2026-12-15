import { EventEmitter } from 'node:events'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { darwinAdvertiser, type Advertiser } from '../src/main/companion/advertise'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))
vi.mock('node:fs', async (original) => ({ ...await original<typeof import('node:fs')>(), existsSync: vi.fn(() => true) }))
const fallback = vi.hoisted(() => ({ publish: vi.fn(), stop: vi.fn(), destroy: vi.fn(async () => {}) }))
vi.mock('bonjour-service', () => ({ Bonjour: vi.fn(function () { return { publish: () => ({ on: vi.fn(), stop: fallback.stop }), unpublishAll: (cb: () => void) => cb(), destroy: (cb: () => void) => { fallback.destroy(); cb() } } }) }))

class Child extends EventEmitter {
  pid: number | undefined = 4242
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  /** the watchdog's pipe */
  lifeline = Object.assign(new EventEmitter(), { end: vi.fn() })
  stdio = [null, this.stdout, this.stderr, this.lifeline]
  kill = vi.fn((signal: NodeJS.Signals) => { this.signalCode = signal; return true })
  /** what the real process does after a signal: exit, then close */
  die(code: number | null = null, signal: NodeJS.Signals | null = this.signalCode) {
    this.exitCode = code
    this.emit('exit', code, signal)
    this.emit('close', code, signal)
  }
}

let children: Child[]
let adv: Advertiser
const advert = { name: 'Yogurt 1234abcd', port: 50500, txt: { v: '1', id: 'abc', pairing: '1' } }
const registered = (c: Child) => c.stdout.emit('data', Buffer.from('16:29:43.986  Got a reply for service Yogurt 1234abcd._yogurt._tcp.local.: Name now registered and active\n'))
beforeEach(() => {
  vi.useFakeTimers()
  children = []
  vi.mocked(spawn).mockImplementation(() => {
    const c = new Child()
    children.push(c)
    return c as never
  })
  adv = darwinAdvertiser(vi.fn())
  adv.onFailure = vi.fn()
  adv.onRecovery = vi.fn()
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

it('registers through dns-sd with the service type and TXT pairs, once per advert', () => {
  adv.publish(advert)
  adv.publish({ ...advert, txt: { ...advert.txt } })
  expect(spawn).toHaveBeenCalledOnce()
  expect(spawn).toHaveBeenCalledWith('/bin/sh', ['-c', expect.any(String), 'dns-sd', '/usr/bin/dns-sd', '-R', 'Yogurt 1234abcd', '_yogurt._tcp', 'local', '50500', 'v=1', 'id=abc', 'pairing=1'], { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] })
})

it('replaces the registration when the advert changes, and ignores the old child afterwards', () => {
  adv.publish(advert)
  adv.publish({ ...advert, txt: { ...advert.txt, pairing: '0' } })
  expect(children[0].kill).toHaveBeenCalledWith('SIGTERM')
  expect(vi.mocked(spawn).mock.calls[1][1]).toContain('pairing=0')
  children[0].die()
  registered(children[0])
  expect(adv.onFailure).not.toHaveBeenCalled()
  expect(adv.onRecovery).not.toHaveBeenCalled()
  registered(children[1])
  expect(adv.onRecovery).toHaveBeenCalledOnce()
})

it('treats a dns-sd error reply as a failure: ends that child, reports once, and retries', async () => {
  adv.publish(advert)
  children[0].stdout.emit('data', Buffer.from('Got a reply for service Yogurt._yogurt._tcp.local.: Error -65563\n'))
  expect(adv.onRecovery).not.toHaveBeenCalled()
  expect(adv.onFailure).toHaveBeenCalledOnce()
  expect(children[0].kill).toHaveBeenCalledWith('SIGTERM')
  children[0].die()
  expect(adv.onFailure).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(5000)
  registered(children[1])
  expect(adv.onRecovery).toHaveBeenCalledOnce()
})

it('reads dns-sd output by line, so a reply split across chunks counts once and is not mistaken for an error', () => {
  adv.publish(advert)
  children[0].stdout.emit('data', Buffer.from('16:29:43.986  Got a reply for service Yogurt 1234abcd._yogurt._tcp.local.: Name now reg'))
  children[0].stdout.emit('data', Buffer.from('istered and active\n'))
  expect(adv.onFailure).not.toHaveBeenCalled()
  expect(adv.onRecovery).toHaveBeenCalledOnce()
})

it('releases the watchdog with a line when dns-sd exits, so it does not signal a pid that may be reused', () => {
  adv.publish(advert)
  children[0].die(1, null)
  expect(children[0].lifeline.end).toHaveBeenCalledWith('\n')
})

it('reports an unexpected exit once, retries, and recovers', async () => {
  adv.publish(advert)
  children[0].die(1, null)
  expect(adv.onFailure).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(5000)
  expect(children).toHaveLength(2)
  children[1].die(null, 'SIGKILL')
  expect(adv.onFailure).toHaveBeenCalledOnce()
  // the same advert after a failure starts a new child at once instead of counting as already published
  adv.publish(advert)
  expect(children).toHaveLength(3)
  registered(children[2])
  expect(adv.onRecovery).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(children).toHaveLength(3)
})

it.each(['EPERM', 'EACCES'])('reports a spawn refused with %s', (code) => {
  adv.publish(advert)
  children[0].pid = undefined
  children[0].emit('error', Object.assign(new Error('spawn'), { code }))
  expect(adv.onFailure).toHaveBeenCalledOnce()
})

it('falls back to bonjour-service when dns-sd is missing, and hands stop and destroy to it', async () => {
  vi.mocked(existsSync).mockReturnValueOnce(false)
  adv.publish(advert)
  expect(adv.onFailure).not.toHaveBeenCalled()
  adv.publish({ ...advert, txt: { ...advert.txt, pairing: '0' } })
  expect(spawn).not.toHaveBeenCalled()
  adv.stop()
  expect(fallback.stop).toHaveBeenCalled()
  await adv.destroy?.()
  expect(fallback.destroy).toHaveBeenCalledOnce()
  expect(spawn).not.toHaveBeenCalled()
})

it('stop ends the child with SIGTERM, cancels a pending retry, and is safe twice', async () => {
  adv.publish(advert)
  adv.stop()
  adv.stop()
  expect(children[0].kill).toHaveBeenCalledOnce()
  expect(children[0].kill).toHaveBeenCalledWith('SIGTERM')
  children[0].die()
  expect(adv.onFailure).not.toHaveBeenCalled()
  adv.publish(advert)
  children[1].die(1, null)
  adv.stop()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(children).toHaveLength(2)
})

it('destroy waits for dns-sd to close, and kills one that hangs', async () => {
  adv.publish(advert)
  let done = false
  const first = adv.destroy!().then(() => { done = true })
  await vi.advanceTimersByTimeAsync(10)
  expect(done).toBe(false)
  children[0].die()
  await first
  expect(children[0].kill).toHaveBeenCalledTimes(1)

  adv.publish(advert)
  const second = adv.destroy!()
  await vi.advanceTimersByTimeAsync(1000)
  await second
  expect(children[1].kill.mock.calls).toEqual([['SIGTERM'], ['SIGKILL']])
  // nothing left to end: destroy and stop return at once
  await adv.destroy!()
  adv.stop()
})

// The real thing: an app killed with SIGKILL runs no quit handler, and dns-sd must still not outlive it.
it.runIf(process.platform === 'darwin')('dns-sd ends when the app is killed with SIGKILL', async () => {
  vi.useRealTimers()
  const real = await vi.importActual<typeof import('node:child_process')>('node:child_process')
  const name = `YogurtOrphanTest${process.pid}`
  const running = () => real.spawnSync('/usr/bin/pgrep', ['-f', `dns-sd -R ${name} `], { encoding: 'utf8' }).stdout.trim()
  const wait = async (ok: () => boolean) => {
    for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (ok()) return true
    return ok()
  }
  const src = pathToFileURL(new URL('../src/main/companion/advertise.ts', import.meta.url).pathname).href
  const app = real.spawn(process.execPath, ['--input-type=module', '-e',
    `const { darwinAdvertiser } = await import(${JSON.stringify(src)}); const a = darwinAdvertiser(() => {}); a.onRecovery = () => console.log('registered'); a.publish({ name: ${JSON.stringify(name)}, port: 50999, txt: { v: '0' } }); setInterval(() => {}, 1000)`],
  { stdio: ['ignore', 'pipe', 'ignore'] })
  let out = ''
  app.stdout?.on('data', (d: Buffer) => { out += d.toString() })
  try {
    // after registration dns-sd writes nothing more, so a dead pipe no longer ends it by SIGPIPE: only the watchdog can
    expect(await wait(() => out.includes('registered'))).toBe(true)
    expect(running()).not.toBe('')
    app.kill('SIGKILL')
    expect(await wait(() => running() === '')).toBe(true)
  } finally {
    app.kill('SIGKILL')
    const left = running()
    if (left) real.spawnSync('/bin/kill', left.split('\n'))
  }
}, 15_000)
