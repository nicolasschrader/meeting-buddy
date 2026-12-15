// Bonjour for the companion: the phone finds this computer as _yogurt._tcp on the local network.
import { Bonjour, type Service } from 'bonjour-service'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import type { Writable } from 'node:stream'

export type Advert = { name: string; port: number; txt: Record<string, string> }
export type Advertiser = {
  publish: (a: Advert) => void; stop: () => void; /** says goodbye on the network, then lets go */ destroy?: () => Promise<void>
  /** set by the companion: the network refused the advert (macOS Local Network permission, a firewall), so no phone can find it */
  onFailure?: () => void
  onRecovery?: () => void
}

/** macOS registers through its own mDNSResponder, Windows and Linux through bonjour-service */
export function platformAdvertiser(log: (...parts: unknown[]) => void): Advertiser {
  return process.platform === 'darwin' ? darwinAdvertiser(log) : bonjourAdvertiser(log)
}

/**
 * Runs in place of dns-sd and execs it, so the child's pid is dns-sd's own and stop() signals it directly. The background
 * reader holds fd 3, a pipe from this process: if the app dies, even by SIGKILL, the pipe closes without a line and the
 * reader ends dns-sd, which would otherwise keep advertising stale TXT data until logout.
 */
const DNS_SD = '/usr/bin/dns-sd'
const WATCHDOG = '(read _ <&3 || kill -TERM $$) >/dev/null 2>&1 & exec "$@" 3<&-'

/**
 * macOS: dns-sd hands the advert to the system's mDNSResponder. bonjour-service answering on port 5353 itself claimed the
 * Mac's own .local hostname a second time, and macOS renamed the Mac ("... is already in use on this network").
 */
export function darwinAdvertiser(log: (...parts: unknown[]) => void): Advertiser {
  let child: ChildProcess | null = null
  let current = ''
  let failed = false
  let retry: NodeJS.Timeout | undefined
  /** only when dns-sd is missing */
  let fallback: Advertiser | null = null
  // the current child died or never started: report once, try again shortly (mDNSResponder may have restarted)
  const fail = (p: ChildProcess, a: Advert, why: unknown) => {
    if (child !== p) return
    child = null
    current = ''
    log('COMPANION', 'dns-sd failed', why)
    if (!failed) { failed = true; adv.onFailure?.() }
    retry = setTimeout(() => adv.publish(a), 5000)
    retry.unref?.()
  }
  const end = () => {
    clearTimeout(retry)
    const p = child
    child = null
    current = ''
    // SIGTERM lets dns-sd deregister, so mDNSResponder sends the goodbye at once
    if (p?.pid !== undefined && p.exitCode === null && p.signalCode === null) p.kill('SIGTERM')
  }
  const stop = () => {
    if (fallback) return fallback.stop()
    end()
    failed = false
  }
  const adv: Advertiser = {
    publish(a) {
      if (!fallback && !existsSync(DNS_SD)) {
        log('COMPANION', 'dns-sd missing, advertising through bonjour-service')
        fallback = bonjourAdvertiser(log)
        fallback.onFailure = () => adv.onFailure?.()
        fallback.onRecovery = () => adv.onRecovery?.()
      }
      if (fallback) return fallback.publish(a)
      const key = JSON.stringify(a)
      if (key === current) return
      // a retry or a changed advert keeps `failed`, so a block that persists is reported once
      end()
      current = key
      const txt = Object.entries(a.txt).map(([k, v]) => `${k}=${v}`)
      const p = child = spawn('/bin/sh', ['-c', WATCHDOG, 'dns-sd', DNS_SD, '-R', a.name, '_yogurt._tcp', 'local', String(a.port), ...txt], { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] })
      const lifeline = p.stdio[3] as Writable | null | undefined
      lifeline?.on('error', () => {})
      let partial = ''
      p.stdout?.on('data', (d: Buffer) => {
        const lines = (partial + d.toString()).split('\n')
        partial = lines.pop() ?? ''
        for (const line of lines) {
          if (child !== p || !line.includes('Got a reply for service')) continue
          // any other reply ("Error -65563", "Name registration removed") means the advert is not on the network
          if (!line.includes('Name now registered and active')) { p.kill('SIGTERM'); fail(p, a, line.trim().slice(0, 200)); continue }
          if (failed) log('COMPANION', 'advert recovered')
          failed = false
          adv.onRecovery?.()
        }
      })
      p.stderr?.on('data', (d: Buffer) => { if (child === p) log('COMPANION', 'dns-sd', d.toString().trim().slice(0, 200)) })
      p.on('error', (err: NodeJS.ErrnoException) => fail(p, a, err.code ?? err.name))
      p.on('exit', (code, signal) => {
        // a line tells the watchdog dns-sd ended on its own, so it quits without signalling a pid that may be reused
        lifeline?.end('\n')
        // any exit we did not ask for (stop() lets go of the child before it signals it)
        fail(p, a, code ?? signal)
      })
      log('COMPANION', 'advertising', `pairing=${a.txt.pairing}`)
    },
    stop,
    async destroy() {
      if (fallback) return fallback.destroy?.()
      const p = child
      const alive = p?.pid !== undefined && p.exitCode === null && p.signalCode === null
      stop()
      if (!p || !alive) return
      // wait for dns-sd to deregister; a child that hangs gets SIGKILL
      await new Promise<void>((r) => {
        const t = setTimeout(() => { p.kill('SIGKILL'); r() }, 1000)
        t.unref?.()
        p.once('close', () => { clearTimeout(t); r() })
      })
    },
  }
  return adv
}

/** mDNS through bonjour-service (plain JavaScript, so the same on Mac, Windows and Linux) */
export function bonjourAdvertiser(log: (...parts: unknown[]) => void): Advertiser {
  let bonjour: Bonjour | null = null
  let service: Service | null = null
  let current = ''
  let network = ''
  let watch: NodeJS.Timeout | undefined
  let failed = false
  // Bonjour caches address records; its multicast membership polling does not rebuild them.
  const networkKey = () => JSON.stringify(Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
    (addresses ?? []).filter(a => !a.internal).map(a => `${name}/${a.family}/${a.address}/${a.netmask}/${a.mac}/${'scopeid' in a ? a.scopeid : ''}`)).sort())
  const failure = (err: NodeJS.ErrnoException, where: string) => {
    log('COMPANION', where, err.code ?? err.name)
    if (!current || failed || !['EHOSTUNREACH', 'EPERM', 'EACCES'].includes(err.code ?? '')) return
    // No route while offline is not evidence of a permission block.
    if (err.code === 'EHOSTUNREACH' && !Object.values(networkInterfaces()).flat().some((i) => i?.family === 'IPv4' && !i.internal)) return
    failed = true
    adv.onFailure?.()
  }
  const stop = () => {
    clearInterval(watch)
    watch = undefined
    const s = service
    service = null
    current = ''
    failed = false
    try { s?.stop?.() } catch (err) { log('COMPANION', 'advert stop failed', (err as Error).name) }
  }
  const adv: Advertiser = {
    publish(a) {
      // the same advert again: nothing to do (re-announcing churns the network)
      const key = JSON.stringify(a)
      const nextNetwork = networkKey()
      if (key === current && network === nextNetwork) { if (failed) adv.onFailure?.(); return }
      stop()
      current = key
      watch = setInterval(() => {
        if (!current || networkKey() !== network) adv.publish(a)
      }, 2000)
      watch.unref?.()
      try {
        if (network !== nextNetwork) {
          const old = bonjour
          bonjour = null
          network = nextNetwork
          old?.destroy()
          if (old) log('COMPANION', 'network changed, refreshing advert')
        }
        // Keep watching while offline, but do not announce an unreachable service.
        if (network === '[]') return
        if (!bonjour) {
          const b = new Bonjour(undefined, (err: NodeJS.ErrnoException) => { if (bonjour === b) failure(err, 'mdns error') })
          bonjour = b
        }
        const s = service = bonjour.publish({ name: a.name, type: 'yogurt', protocol: 'tcp', port: a.port, txt: a.txt })
        // The dependency patch forwards send errors and emits up only after a successful announcement.
        s.on('error', (err: NodeJS.ErrnoException) => { if (service === s) failure(err, 'advert error') })
        s.on('up', () => {
          if (service !== s) return
          if (failed) log('COMPANION', 'advert recovered')
          failed = false
          adv.onRecovery?.()
        })
        log('COMPANION', 'advertising', `pairing=${a.txt.pairing}`)
      } catch (err) { failure(err as NodeJS.ErrnoException, 'advert failed'); current = '' }
    },
    stop,
    async destroy() {
      clearInterval(watch)
      watch = undefined
      const b = bonjour
      bonjour = null
      if (!b) return
      service = null
      current = ''
      failed = false
      // unpublishAll sends the goodbye packets; destroy closes the socket only after
      await new Promise<void>((r) => { try { b.unpublishAll(() => r()) } catch { r() } })
      await new Promise<void>((r) => { try { b.destroy(() => r()) } catch { r() } })
    },
  }
  return adv
}
