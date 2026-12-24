import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { LiveChatError } from '../../shared/liveChat'
import { isId } from '../ipcArgs'
import type { LiveChat, LiveChatSurface } from './engine'

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
/** an id the server or this module made */
const isRef = (x: unknown): x is string => typeof x === 'string' && /^[\w.:-]{1,200}$/.test(x)
const refs = (x: unknown, max: number): x is string[] => Array.isArray(x) && x.length <= max && x.every(isRef)
const words = (x: unknown, max = 4000): x is string => typeof x === 'string' && !!x.trim() && x.length <= max
const time = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 8.64e15
const MIME = /^[\w.+-]{1,60}\/[\w.+-]{1,100}$/
const no = (error: LiveChatError) => ({ ok: false as const, error })
const bad = no('invalid_arguments')

/**
 * window.yogurt.liveChat: only the app's own two pages that show the chat are answered, in their main frame, and every
 * argument is checked. A page never gives or gets a file path.
 */
export function hookLiveChat(p: {
  chat: LiveChat
  /** the page asking: the main window, the chat window, or null for anything else */
  surface(sender: unknown): LiveChatSurface | null
  /** the open dialog's files, with their size and type */
  pick(surface: LiveChatSurface): Promise<Array<{ path: string; name: string; size: number; mime: string }>>
  /** the save dialog, then the file; false when cancelled */
  save(surface: LiveChatSurface, name: string, bytes: () => Promise<Uint8Array | null>): Promise<boolean | null>
}) {
  const c = p.chat
  const on = (name: string, fn: (surface: LiveChatSurface, ...a: unknown[]) => unknown, refusedAs: unknown = bad) =>
    ipcMain.handle(`liveChat:${name}`, (e: IpcMainInvokeEvent, ...a: unknown[]) => {
      const surface = e.senderFrame && e.senderFrame === e.sender.mainFrame ? p.surface(e.sender) : null
      return surface ? fn(surface, ...a) : refusedAs
    })
  /** answers that carry content go only to a page that may show it */
  const shown = (surface: LiveChatSurface, fn: () => unknown) => (c.shown(surface) ? fn() : no(c.state(surface).enabled ? 'shielded' : 'disabled'))

  on('state', (s) => c.state(s), null)
  on('set-enabled', async (s, v) => { if (typeof v === 'boolean') await c.setEnabled(v); return c.state(s) }, null)
  on('join', (_s, raw) => { const o = obj(raw); return isRef(o.roomId) ? c.join({ roomId: o.roomId }) : words(o.code, 2000) ? c.join({ code: o.code }) : bad })
  on('leave', () => c.leave())
  on('dismiss-closed', () => c.dismissClosed(), undefined)
  on('team-members', () => c.teamMembers())
  on('invite', (_s, ids) => (refs(ids, 100) && ids.length ? c.invite(ids) : bad))
  on('show-code', async (s) => { const r = await c.showCode(); return !r.ok || c.shown(s) ? r : no('shielded') })
  on('remove-participant', (_s, id) => (isRef(id) ? c.removeParticipant(id) : bad))
  on('rename', (_s, title) => (words(title, 1000) ? c.rename(title) : bad))
  on('accept-takeover', () => c.acceptTakeover())
  on('decline-takeover', () => c.declineTakeover())
  on('request-host', () => c.requestHost())
  on('transfer-host', (_s, id) => (isRef(id) ? c.transferHost(id) : bad))
  on('dismiss-host-request', () => c.dismissHostRequest(), undefined)

  on('send', (_s, raw) => {
    const o = obj(raw)
    if (typeof o.text !== 'string' || o.text.length > 4000 || (o.replyTo !== undefined && !isRef(o.replyTo)) || (o.mentions !== undefined && !refs(o.mentions, 100)) || (o.files !== undefined && !refs(o.files, 20))) return bad
    return c.send({ text: o.text, ...(o.replyTo ? { replyTo: o.replyTo as string } : {}), ...(o.mentions ? { mentions: o.mentions as string[] } : {}), ...(o.files ? { files: o.files as string[] } : {}) })
  })
  on('retry', (_s, id) => (isRef(id) ? c.retry(id) : bad))
  on('discard', (_s, id) => (isRef(id) ? c.discard(id) : bad))
  on('delete-message', (_s, id) => (isRef(id) ? c.deleteMessage(id) : bad))
  on('load-older', () => c.loadOlder())
  on('react', (_s, id, emoji) => (isRef(id) && words(emoji, 40) ? c.react(id, emoji) : bad))
  on('pick-files', async (s) => {
    const may = c.canAddFiles()
    if (!may.ok) return may
    const added = []
    for (const f of await p.pick(s)) { const r = c.addDraft(f); if (!r.ok) { for (const x of added) await c.dropFile(x.token); return r } added.push(r.value) }
    return { ok: true, value: added }
  })
  on('add-file', (_s, raw) => {
    const o = obj(raw)
    if (!words(o.name, 255) || typeof o.mime !== 'string' || !(o.bytes instanceof Uint8Array)) return bad
    return c.addDraft({ name: o.name.replace(/[/\\\0]/g, '_'), mime: MIME.test(o.mime) ? o.mime : 'application/octet-stream', size: o.bytes.length, bytes: o.bytes })
  })
  on('drop-file', (_s, token) => (isRef(token) ? c.dropFile(token) : undefined), undefined)
  on('image', (s, id) => (isRef(id) ? shown(s, () => c.image(id)) : bad))
  on('save-file', (s, id) => (isRef(id) ? shown(s, async () => {
    const name = c.fileName(id)
    if (!name) return no('not_found')
    let failed: LiveChatError = 'failed'
    const saved = await p.save(s, name, async () => { const r = await c.download(id); if (!r.ok) { failed = r.error; return null } return r.value.bytes })
    return saved === null ? no(failed) : { ok: true, value: saved }
  }) : bad))

  on('pin', (_s, id, v) => (isRef(id) && typeof v === 'boolean' ? c.pin(id, v) : bad))
  on('add-note', (_s, raw) => { const o = obj(raw); return words(o.text) && (o.messageId === undefined || isRef(o.messageId)) ? c.addNote({ text: o.text, ...(o.messageId ? { messageId: o.messageId as string } : {}) }) : bad })
  on('add-task', (_s, raw) => {
    const o = obj(raw)
    if (!words(o.text) || (o.messageId !== undefined && !isRef(o.messageId)) || (o.assigneeId !== undefined && !isRef(o.assigneeId)) || (o.dueAt !== undefined && !time(o.dueAt))) return bad
    return c.addTask({ text: o.text, ...(o.messageId ? { messageId: o.messageId as string } : {}), ...(o.assigneeId ? { assigneeId: o.assigneeId as string } : {}), ...(o.dueAt !== undefined ? { dueAt: o.dueAt as number } : {}) })
  })
  on('set-task-done', (_s, id, done) => (isRef(id) && typeof done === 'boolean' ? c.updateSaved(id, { done }) : bad))
  on('update-saved', (_s, id, raw) => {
    const o = obj(raw)
    if (!isRef(id) || (o.baseVersion !== undefined && !(Number.isSafeInteger(o.baseVersion) && Number(o.baseVersion) > 0)) || (o.text !== undefined && !words(o.text)) || (o.assigneeId != null && !isRef(o.assigneeId)) || (o.dueAt != null && !time(o.dueAt))) return bad
    return c.updateSaved(id, { ...(o.baseVersion !== undefined ? { baseVersion: o.baseVersion as number } : {}), ...(o.text !== undefined ? { text: o.text as string } : {}), ...(o.assigneeId !== undefined ? { assigneeId: o.assigneeId as string | null } : {}), ...(o.dueAt !== undefined ? { dueAt: o.dueAt as number | null } : {}) })
  })
  on('remove-saved', (_s, id) => (isRef(id) ? c.removeSaved(id) : bad))
  on('saved-for', (s, id) => (isId(id) && s === 'main' ? c.savedFor(id) : bad))
  on('saved-meetings', (s) => (s === 'main' ? c.savedMeetings() : bad))

  on('set-sidebar-open', (s, v, byPerson) => (s === 'main' && typeof v === 'boolean' ? c.setSidebarOpen(v, byPerson === true) : undefined), undefined)
  on('set-saved-open', (s, v) => (s === 'main' && typeof v === 'boolean' ? c.setSavedOpen(v) : undefined), undefined)
  on('detach', () => c.detach())
  on('attach', () => c.attach())
}
