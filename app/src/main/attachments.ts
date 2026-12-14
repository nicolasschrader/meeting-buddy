import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { MeetingAttachment } from '../shared/types'

/**
 * Files attached to a meeting: their text (an excerpt) is read once when attached and kept in the store, so summaries
 * and Ask read it without the file. The file itself stays where it is. No Electron here; the file dialog is in buddyIpc.
 */

export const ATTACHMENT_EXTS = ['md', 'txt', 'pdf', 'json', 'csv'] as const
/** the most text kept per attachment */
export const EXCERPT_MAX = 20_000
/** larger files are refused rather than read into memory */
export const FILE_MAX = 10 * 1024 * 1024

export type ReadAttachment = { name: string; kind: MeetingAttachment['kind']; textExcerpt: string }

export const cleanExcerpt = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim().slice(0, EXCERPT_MAX)

/**
 * A file's name, kind and text. PDF text is not read yet (no PDF parser is bundled): it is attached with an empty
 * excerpt, so it is listed but adds nothing to prompts.
 */
export async function readAttachment(path: string): Promise<ReadAttachment> {
  const ext = extname(path).slice(1).toLowerCase()
  if (!(ATTACHMENT_EXTS as readonly string[]).includes(ext)) throw new Error(`Only ${ATTACHMENT_EXTS.map((e) => '.' + e).join(', ')} files can be attached.`)
  const kind = ext as MeetingAttachment['kind']
  const info = await stat(path)
  if (!info.isFile()) throw new Error('That is not a file.')
  if (info.size > FILE_MAX) throw new Error('The file is larger than 10 MB.')
  if (kind === 'pdf') return { name: basename(path), kind, textExcerpt: '' }
  let text = await readFile(path, 'utf8')
  if (kind === 'json') { try { text = JSON.stringify(JSON.parse(text), null, 2) } catch { /* kept as written */ } }
  return { name: basename(path), kind, textExcerpt: cleanExcerpt(text) }
}

/** Typed or pasted text attached under a name */
export function textAttachment(name: string, text: string): ReadAttachment | undefined {
  const n = name.replace(/\s+/g, ' ').trim().slice(0, 200), t = cleanExcerpt(text)
  return t ? { name: n || 'Pasted text', kind: 'text', textExcerpt: t } : undefined
}
