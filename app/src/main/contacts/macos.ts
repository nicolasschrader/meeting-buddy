import { osascript, type ScriptRunner } from '../tasks'
import type { ContactRecord } from '../people'

/**
 * The Mac's Contacts through JavaScript for Automation, read only. The script is a constant and takes no input. Each
 * property is read for all people at once (one Apple event each), so a big address book stays quick.
 */
export const CONTACTS_SCRIPT = `const app = Application('Contacts')
const ps = app.people
const ids = ps.id(), names = ps.name(), orgs = ps.organization(), titles = ps.jobTitle(), emails = ps.emails.value(), phones = ps.phones.value()
JSON.stringify(ids.map((id, i) => ({ id: id, name: names[i] || '', company: orgs[i] || null, role: titles[i] || null, emails: emails[i] || [], phone: (phones[i] || [])[0] || null })))`

export const MAX_CONTACTS = 20_000
export type MacContactsResult = { ok: true; contacts: ContactRecord[]; skipped: number } | { ok: false; error: string; permissionDenied?: true }

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 300) : null)
const isEmail = (v: unknown): v is string => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) && v.length <= 320

/** every contact with an email address, one record per address; never throws (no permission: permissionDenied) */
export async function readMacContacts(o: { runner?: ScriptRunner; platform?: string } = {}): Promise<MacContactsResult> {
  if ((o.platform ?? process.platform) !== 'darwin') return { ok: false, error: 'Contacts needs macOS.' }
  let out: string
  try { out = await (o.runner ?? osascript)(['-l', 'JavaScript', '-e', CONTACTS_SCRIPT], {}) } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return /not allowed|-1743|not authorized|not permitted|access.*denied/i.test(msg)
      ? { ok: false, permissionDenied: true, error: 'Meeting Buddy is not allowed to read Contacts. Allow it in System Settings → Privacy & Security → Contacts and Automation.' }
      : { ok: false, error: msg.slice(0, 300) || 'Contacts did not answer.' }
  }
  let raw: unknown
  try { raw = JSON.parse(out) } catch { return { ok: false, error: 'Contacts gave an answer Meeting Buddy could not read.' } }
  if (!Array.isArray(raw)) return { ok: false, error: 'Contacts gave an answer Meeting Buddy could not read.' }
  const contacts: ContactRecord[] = []
  let skipped = 0
  for (const r of raw.slice(0, MAX_CONTACTS)) {
    if (!r || typeof r !== 'object') { skipped++; continue }
    const c = r as Record<string, unknown>
    const emails = (Array.isArray(c.emails) ? c.emails : []).filter(isEmail)
    if (!emails.length) { skipped++; continue }
    for (const email of emails) contacts.push({ email: email.trim(), name: str(c.name) ?? '', company: str(c.company), role: str(c.role), phone: str(c.phone), externalId: str(c.id), externalUrl: null })
  }
  return { ok: true, contacts, skipped }
}
