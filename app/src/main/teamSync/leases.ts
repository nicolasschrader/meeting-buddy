import type { TeamLease, TeamLeaseKey, TeamResult } from '../../shared/types'
import { TeamHttpError, type TeamClient } from './client'

/** the server holds a lease 30 s; this Mac renews it well inside that */
export const HEARTBEAT_MS = 15_000

/** One calendar occurrence, as the server keys it: the iCal UID and the occurrence's start in canonical ISO UTC. null: not one */
export function leaseKey(raw: { icalUid?: unknown; recurrenceStartUtc?: unknown }): TeamLeaseKey | null {
  const icalUid = typeof raw.icalUid === 'string' ? raw.icalUid.trim() : ''
  if (!icalUid || icalUid.length > 1000 || typeof raw.recurrenceStartUtc !== 'string' && typeof raw.recurrenceStartUtc !== 'number') return null
  const at = new Date(raw.recurrenceStartUtc)
  return Number.isNaN(at.getTime()) ? null : { icalUid, recurrenceStartUtc: at.toISOString() }
}
const keyOf = (k: TeamLeaseKey) => `${k.icalUid}\n${k.recurrenceStartUtc}`

export type Leases = ReturnType<typeof createLeases>

/**
 * Recording leases: one recorder per calendar occurrence across the team. acquire takes one and renews it every
 * 15 s until release (or until the server says it is gone); the team's other leases come from GET /v1/leases/active
 * and the event stream's lease.updated, so the window can say "Ana is already recording".
 */
export function createLeases(d: { client: () => TeamClient | null; holderName: () => string; onChange: (leases: TeamLease[]) => void; now?: () => number }) {
  const now = d.now ?? Date.now
  const held = new Map<string, { key: TeamLeaseKey; timer: ReturnType<typeof setInterval> }>()
  let team = new Map<string, TeamLease>()

  const active = (): TeamLease[] => {
    for (const [k, l] of team) if (Date.parse(l.expiresAt) <= now() && !held.has(k)) team.delete(k)
    return [...team.values()].sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))
  }
  const changed = () => d.onChange(active())
  const drop = (k: string) => {
    const h = held.get(k)
    if (h) clearInterval(h.timer)
    held.delete(k)
  }

  async function heartbeat(k: string) {
    const h = held.get(k), c = d.client()
    if (!h || !c) return
    try {
      const r = await c.heartbeatLease(h.key)
      if (r.ok) { team.set(k, r.lease); return }
    } catch (e) {
      // a network blip: try again next beat (the server keeps the lease 30 s). Anything else: it is gone
      if (!(e instanceof TeamHttpError) || e.status === 0 || e.status >= 500) return
    }
    drop(k)
    team.delete(k)
    changed()
  }

  return {
    active,
    async acquire(raw: TeamLeaseKey, meetingId?: string | null): Promise<TeamResult<{ held: true; lease: TeamLease } | { held: false; holder: { userId: string; name: string; meetingId: string | null; expiresAt: string } }>> {
      const key = leaseKey(raw), c = d.client()
      if (!key) return { ok: false, error: 'invalid_key' }
      if (!c) return { ok: false, error: 'not_connected' }
      try {
        const r = await c.acquireLease({ ...key, meetingId: meetingId ?? null, holderName: d.holderName().slice(0, 200) })
        if (!r.ok) return { ok: true, value: { held: false, holder: r.activeHolder } }
        const k = keyOf(key)
        drop(k)
        const timer = setInterval(() => void heartbeat(k), HEARTBEAT_MS)
        timer.unref?.()
        held.set(k, { key, timer })
        team.set(k, r.lease)
        changed()
        return { ok: true, value: { held: true, lease: r.lease } }
      } catch (e) { return { ok: false, error: e instanceof TeamHttpError ? e.code : 'failed' } }
    },
    async release(raw: TeamLeaseKey): Promise<TeamResult<true>> {
      const key = leaseKey(raw)
      if (!key) return { ok: false, error: 'invalid_key' }
      const k = keyOf(key)
      drop(k)
      team.delete(k)
      changed()
      const c = d.client()
      if (!c) return { ok: true, value: true }
      try { await c.releaseLease(key); return { ok: true, value: true } } catch (e) { return { ok: false, error: e instanceof TeamHttpError ? e.code : 'failed' } }
    },
    /** the team's leases as the server has them now (this Mac's own kept) */
    async refresh() {
      const c = d.client()
      if (!c) return
      const leases = await c.activeLeases()
      const next = new Map(leases.map((l) => [keyOf(l), l]))
      for (const [k, l] of team) if (held.has(k) && !next.has(k)) next.set(k, l)
      team = next
      changed()
    },
    /** lease.updated from the event stream */
    onEvent(data: unknown) {
      const e = data as { state?: unknown; lease?: TeamLease } | null
      const lease = e?.lease, key = lease && leaseKey(lease)
      if (!key || !lease) return
      const k = keyOf(key)
      if (e.state === 'released') { if (!held.has(k)) team.delete(k) } else team.set(k, { ...lease, ...key })
      changed()
    },
    /** stops every heartbeat; release: also gives each back to the server (signing out) */
    async stop(o: { release?: boolean } = {}) {
      const keys = [...held.values()].map((h) => h.key)
      for (const k of [...held.keys()]) drop(k)
      const c = d.client()
      if (o.release && c) await Promise.all(keys.map((k) => c.releaseLease(k).catch(() => undefined)))
      team = new Map()
      changed()
    },
  }
}
