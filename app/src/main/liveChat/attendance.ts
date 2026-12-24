import { kindFor, watchIds, type Watch, type WatchLine } from '../callNames'
import { norm } from '../callNames/attribute'
import { readCall } from '../callNames/parse'

type Member = { id: string; name: string; email?: string | null }
/** the call window has been gone this long before it counts as having left: a dropped call gets the same minute to come back */
export const LEFT_MS = 60_000

/**
 * Members the call app itself lists as in the call (names from the call, main/callNames), never the calendar. A name two
 * members share, or one of a single word, says nothing. Missing from the list says nothing either: apps show only some.
 */
export function membersInCall(names: string[], members: Member[], me: string | null): string[] {
  const byName = new Map<string, string[]>()
  for (const m of members) { const k = norm(m.name); byName.set(k, [...byName.get(k) ?? [], m.id]) }
  return [...new Set(names.flatMap((n) => {
    const k = norm(n), ids = k.includes(' ') ? byName.get(k) : undefined
    return ids?.length === 1 && ids[0] !== me ? ids : []
  }))]
}

/** Members among a calendar event's guests, by email, compared here: the emails themselves never leave this Mac */
export function membersInvited(attendees: Array<{ email: string | null }>, members: Member[], me: string | null): string[] {
  const emails = new Set(attendees.flatMap((a) => (a.email ? [a.email.trim().toLowerCase()] : [])))
  return members.filter((m) => m.id !== me && !!m.email && emails.has(m.email.trim().toLowerCase())).map((m) => m.id)
}

/**
 * A participant who isn't recording: whether this Mac left the host's own Zoom or Teams call. It has to have been seen
 * in the call together with the host first; in a room, on the phone, in a browser or without the Accessibility
 * permission that never happens, and only Leave, the host or the end of the recording ends the chat.
 */
export function createOwnAttendance(d: { watch: Watch; myNames(): string[]; left(): void; now?: () => number }) {
  const now = d.now ?? Date.now
  let running: { stop(): void } | null = null, generation = 0
  const stop = () => { generation++; running?.stop(); running = null }
  return {
    stop,
    start(hostName: string) {
      stop()
      const mine = generation, host = norm(hostName)
      let app: string | null = null, goneSince: number | null = null
      const onLine = (l: WatchLine) => {
        if (mine !== generation) return
        if (l.windows && l.app && !l.error) {
          const kind = kindFor(l.app, l.windows, null)
          if (kind !== 'zoom' && kind !== 'teams') return
          const r = readCall(kind, l.windows, { myNames: d.myNames() })
          if (r.participants.length) goneSince = null
          if (r.me && r.participants.some((p) => norm(p) === host)) app = l.app
          return
        }
        const gone = !!l.error && (l.error.startsWith('no-call-window') || l.error === 'not-running') && !l.hidden && !l.error.includes('page shows only a popup')
        if (!app || !gone) { goneSince = null; return }
        goneSince ??= now()
        if (now() - goneSince < LEFT_MS) return
        stop()
        d.left()
      }
      try { running = d.watch(watchIds(null), onLine) } catch { running = null }
    },
  }
}
