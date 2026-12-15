import { useEffect, useId, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'
import { createPortal } from 'react-dom'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { LineContacts, LineNotes, MeetingFile } from './Icons'
import { mentionPosition } from '../mentionPlacement'
import { noteDateLabel } from '../dates'
import { cardTitle } from '../screens/Notes'
import { t } from '../../../shared/i18n'
import type { LinkSuggestion } from '../../../shared/types'

/** "@" and what follows it, up to three words, typed at the start of a line or after a space */
export type MentionQuery = { from: number; to: number; query: string; line: { left: number; top: number; bottom: number } }
// a letter right after "@" opens it: "@ 12" stays plain text
const QUERY = /(?:^|[\s(])@([^\s@]+(?: [^\s@]+){0,2} ?)$/

/** the words typed after "@" at the end of `before`, or null when nothing there asks for a mention */
export function mentionQuery(before: string): string | null {
  const m = QUERY.exec(before)
  return !m || m[1].endsWith('  ') ? null : m[1]
}

/** where "@…" is being typed, if it is; never inside code or a link */
export function mentionAt(state: EditorState): Omit<MentionQuery, 'line'> | null {
  const sel = state.selection
  if (!sel.empty) return null
  const $from = sel.$from
  if ($from.parent.type.spec.code || $from.marks().some((m) => m.type.name === 'code' || m.type.name === 'link')) return null
  const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 80), $from.parentOffset, undefined, '￼')
  const query = mentionQuery(before)
  if (query == null) return null
  return { from: $from.pos - query.length - 1, to: $from.pos, query }
}

/**
 * Watches the editor for "@…" and hands it to the menu; the keys the open menu takes (arrows, Return, Tab, Escape) go to it
 * first. Escape closes it for that "@" until the person types another.
 */
export function mentionPlugin(report: (q: MentionQuery | null) => void, keys: MutableRefObject<((e: KeyboardEvent) => boolean) | null>, dismissed: MutableRefObject<number | null>) {
  let last = ''
  const send = (q: MentionQuery | null) => { const key = JSON.stringify(q); if (key !== last) { last = key; report(q) } }
  return new Plugin({
    key: new PluginKey('mentions'),
    view: () => ({
      update(view: EditorView) {
        const at = view.editable && view.hasFocus() ? mentionAt(view.state) : null
        if (!at) { dismissed.current = null; send(null); return }
        if (dismissed.current === at.from) { send(null); return }
        const c = view.coordsAtPos(at.from)
        send({ ...at, line: { left: c.left, top: c.top, bottom: c.bottom } })
      },
      destroy() { send(null) },
    }),
    props: {
      handleKeyDown: (_view, event) => keys.current?.(event) ?? false,
      handleDOMEvents: { blur: () => { send(null); return false } },
    },
  })
}

const ICON = { person: LineContacts, note: LineNotes, meeting: MeetingFile }

/** While a menu is open the editor says so, and which row is chosen: the caret stays in the text, so a screen reader hears it there. */
export function useMenuOwner(owner: HTMLElement, list: string, active: string | undefined) {
  useLayoutEffect(() => {
    owner.setAttribute('aria-expanded', 'true'); owner.setAttribute('aria-controls', list)
    if (active) owner.setAttribute('aria-activedescendant', active); else owner.removeAttribute('aria-activedescendant')
  }, [owner, list, active])
  useLayoutEffect(() => () => { for (const a of ['aria-expanded', 'aria-controls', 'aria-activedescendant']) owner.removeAttribute(a) }, [owner])
}

/** What "@" can link to: people, meetings and notes, for the words typed after it. */
export function MentionMenu({ query, kind, keys, pick, close, owner }: { query: MentionQuery; kind?: LinkSuggestion['kind']; keys: MutableRefObject<((e: KeyboardEvent) => boolean) | null>; pick: (s: LinkSuggestion) => void; close: () => void; owner: HTMLElement }) {
  const id = useId()
  const [items, setItems] = useState<LinkSuggestion[]>()
  const [active, setActive] = useState(0)
  const menu = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 300, height: 0 })
  useEffect(() => {
    let current = true
    const timer = setTimeout(() => void window.yogurt.links.search(query.query.trim()).then((next) => { if (current) { setItems(kind ? next.filter((s) => s.kind === kind) : next); setActive(0) } }, () => { if (current) setItems([]) }), 60)
    return () => { current = false; clearTimeout(timer) }
  }, [query.query, kind])
  useLayoutEffect(() => { if (menu.current) setSize({ width: menu.current.offsetWidth, height: menu.current.scrollHeight }) }, [items])
  useMenuOwner(owner, id, items?.length ? `${id}-${active}` : undefined)
  keys.current = (e) => {
    // the input method's Escape ends its composition, not the menu
    if (e.isComposing) return false
    if (e.key === 'Escape') { e.preventDefault(); close(); return true }
    if (!items?.length) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length); return true }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(items[active]); return true }
    return false
  }
  useEffect(() => () => { keys.current = null }, [keys])
  if (!items) return null
  const place = mentionPosition(query.line, size, { width: window.innerWidth, height: window.innerHeight })
  return createPortal(<div ref={menu} className="mention-menu" data-testid="mention-menu" style={{ left: place.left, top: place.top, maxHeight: place.maxHeight || undefined }}
    onMouseDown={(e) => e.preventDefault()}>
    {!items.length ? <p className="mention-empty" data-testid="mention-empty">{t('Nothing to link for “{query}”', { query: query.query.trim() })}</p>
      : <ul role="listbox" id={id} aria-label={t('Link to')}>
        {items.map((s, i) => {
          const Icon = ICON[s.kind]
          return <li key={`${s.kind}:${s.id}`} role="option" id={`${id}-${i}`} aria-selected={i === active} data-testid="mention-option" data-kind={s.kind}
            onMouseEnter={() => setActive(i)} onClick={() => pick(s)}>
            <Icon size={15} aria-hidden="true" />
            <span className="mention-title">{cardTitle(s)}</span>
            <span className="mention-detail">{s.kind === 'person' ? s.detail : s.at ? noteDateLabel(s.at) : ''}</span>
          </li>
        })}
      </ul>}
  </div>, document.body)
}
