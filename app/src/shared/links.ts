import { isAppRoute } from './routes'
import type { AgendaEvent } from './types'

/**
 * The app's own addresses: meetingbuddy://meeting/<id>, …/note/<id>, …/person/<email>. In notes they are plain Markdown
 * links ("[Design review](meetingbuddy://meeting/<id>)"), so a mention needs no syntax of its own.
 */
export const APP_SCHEME = 'meetingbuddy'
export type LinkKind = 'meeting' | 'note' | 'person'
export type LinkTarget = { kind: LinkKind; id: string }
/** what the side panel can show: anything linkable, a task, and a calendar event (as read, since the calendar has no lookup by id) */
export type PeekTarget = LinkTarget | { kind: 'task'; id: string } | { kind: 'event'; id: string; event: AgendaEvent }

// encodeURIComponent keeps ( ) ' ! *: a ")" would end the Markdown link early
const encode = (id: string) => encodeURIComponent(id).replace(/[()'!*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
export const appUrl = (t: LinkTarget) => `${APP_SCHEME}://${t.kind}/${encode(t.id)}`

const URL_RE = /^meetingbuddy:\/\/(meeting|note|person)\/([^/?#\s]+)\/?(?:[?#][^\s]*)?$/i
const EMAIL = /^[^\s@/]{1,200}@[^\s@/]{1,200}$/
/** a person's address as both the window and app addresses read it: trimmed, lower case; null for anything else */
export const personAddress = (x: unknown): string | null => typeof x === 'string' && EMAIL.test(x.trim()) ? x.trim().toLowerCase() : null
/** the target of an app address, or null for anything else (another scheme, an unknown kind, an id that can't be one) */
export function parseAppUrl(url: unknown): LinkTarget | null {
  if (typeof url !== 'string') return null
  const m = URL_RE.exec(url.trim())
  if (!m) return null
  let id: string
  try { id = decodeURIComponent(m[2]) } catch { return null }
  const kind = m[1].toLowerCase() as LinkKind
  if (kind === 'person') { const email = personAddress(id); return email ? { kind, id: email } : null }
  return /^[\w-]{1,64}$/.test(id) ? { kind, id } : null
}

/** the page a target opens as */
export const routeOf = (t: LinkTarget) => t.kind === 'person' ? `/person/${encode(t.id)}` : `/note/${t.id}`
/** a person's email from their page's route */
export function personOfRoute(route: string): string | null {
  if (!route.startsWith('/person/')) return null
  try { return decodeURIComponent(route.slice('/person/'.length)) } catch { return null }
}

/** An address from outside (a terminal, another app): the route it opens, only one the window may go to */
export function deepLinkRoute(url: unknown): string | null {
  const target = parseAppUrl(url)
  const route = target && routeOf(target)
  return route && isAppRoute(route) ? route : null
}

// a label of one line, at most 300 characters: a note full of "[" stays fast
const MENTION = /\[((?:\\.|[^\]\\\n]){1,300})\]\((meetingbuddy:\/\/[^)\s]*)\)/g
/** Index rows: a meeting and a note are both meetings in the store; a person is their email */
export function linksIn(md: string): Array<{ toKind: 'meeting' | 'person'; toId: string }> {
  const seen = new Map<string, { toKind: 'meeting' | 'person'; toId: string }>()
  for (const m of (md ?? '').matchAll(MENTION)) {
    const t = parseAppUrl(m[2])
    if (!t) continue
    const row = { toKind: t.kind === 'person' ? 'person' as const : 'meeting' as const, toId: t.id }
    seen.set(`${row.toKind}:${row.toId}`, row)
  }
  return [...seen.values()]
}

/** Markdown leaving the app one way (exports, share, prompts, AI apps, the API, search): a mention reads as its words; one whose words are an address (pasted, autolinked) as nothing */
export const plainMentions = (md: string) => md.replace(MENTION, (_m, label: string) => /^meetingbuddy:\/\//i.test(label.replace(/\\(.)/g, '$1')) ? '' : label)

/** where words are never linked again: code, links and images, autolinks, addresses and emails */
const KEEP = /(```[\s\S]*?(?:```|$)|`[^`\n]*`|!?\[(?:\\.|[^\]\\\n]){1,300}\]\([^)\s]*\)|<[a-z][\w+.-]*:[^>\s]*>|\b[a-z][\w+.-]*:\/\/[^\s<>]*|\S+@\S+)/i

/**
 * Markdown that went out as words and comes back edited (an AI app's set_my_notes, the local API): where the words of
 * the notes' mentions come back as often as they were mentioned, the k-th time links to the k-th mention's target.
 */
export function restoreMentions(previous: string, next: string): string {
  const targets = new Map<string, string[]>()
  for (const m of previous.matchAll(MENTION)) if (parseAppUrl(m[2]) && !parseAppUrl(m[1])) targets.set(m[1], [...targets.get(m[1]) ?? [], m[2]])
  if (!targets.size) return next
  // longest first, so "Ann Lee" links before "Ann"
  const words = [...targets.keys()].sort((a, b) => b.length - a.length).map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const find = new RegExp(`(?<![\\p{L}\\p{N}\\]\\\\@/])(${words.join('|')})(?![\\p{L}\\p{N}@])`, 'gu')
  const parts = next.split(KEEP)
  const count = new Map<string, number>(), seen = new Map<string, number>()
  parts.forEach((part, i) => { if (!(i % 2)) for (const [w] of part.matchAll(find)) count.set(w, (count.get(w) ?? 0) + 1) })
  return parts.map((part, i) => i % 2 ? part : part.replace(find, (w) => {
    const hrefs = targets.get(w)!
    if (count.get(w) !== hrefs.length) return w
    const k = seen.get(w) ?? 0
    seen.set(w, k + 1)
    return `[${w}](${hrefs[k]})`
  })).join('')
}
