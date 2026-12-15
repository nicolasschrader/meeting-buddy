import { useEffect, useId, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'
import { createPortal } from 'react-dom'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { mentionPosition } from '../mentionPlacement'
import { useMenuOwner } from './MentionMenu'
import { t } from '../../../shared/i18n'
import type { Block } from '../blocks'

/** "/" and the letters after it, typed at the start of a line or after a space; line: where to show the menu */
export type SlashQuery = { from: number; to: number; query: string; line: { left: number; top: number; bottom: number } }
const QUERY = /(?:^|\s)\/([\p{L}\p{N}]*)$/u

/** the letters typed after "/" at the end of `before`, or null when nothing there asks for blocks */
export function slashQuery(before: string): string | null {
  return QUERY.exec(before)?.[1] ?? null
}

/** where "/…" is being typed, if it is; never inside code or a link */
export function slashAt(state: EditorState): Omit<SlashQuery, 'line'> | null {
  const sel = state.selection
  if (!sel.empty) return null
  const $from = sel.$from
  if ($from.parent.type.spec.code || $from.marks().some((m) => m.type.name === 'code' || m.type.name === 'link')) return null
  const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 40), $from.parentOffset, undefined, '￼')
  const query = slashQuery(before)
  if (query == null) return null
  return { from: $from.pos - query.length - 1, to: $from.pos, query }
}

/** Watches for "/…" as mentionPlugin watches for "@"; the open menu takes the arrows, Return, Tab and Escape first. */
export function slashPlugin(report: (q: SlashQuery | null) => void, keys: MutableRefObject<((e: KeyboardEvent) => boolean) | null>, dismissed: MutableRefObject<number | null>) {
  let last = ''
  const send = (q: SlashQuery | null) => { const key = JSON.stringify(q); if (key !== last) { last = key; report(q) } }
  return new Plugin({
    key: new PluginKey('slash'),
    view: () => ({
      update(view: EditorView) {
        const at = view.editable && view.hasFocus() ? slashAt(view.state) : null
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

/** blocks whose name starts with, or has a word starting with, what was typed */
export const matchBlocks = (blocks: Block[], query: string) => {
  const q = query.trim().toLocaleLowerCase()
  return q ? blocks.filter((b) => b.title().toLocaleLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || b.title().toLocaleLowerCase().startsWith(q)) : blocks
}

/** The blocks as a dark menu: an icon tile, the block's name and what it becomes; "/" and More blocks (⌘/) both open it. */
export function SlashMenu({ blocks, line, keys, pick, close, label, owner }: {
  blocks: Block[]; line: SlashQuery['line']; keys: MutableRefObject<((e: KeyboardEvent) => boolean) | null>
  pick: (b: Block) => void; close: () => void; label: string; owner: HTMLElement
}) {
  const id = useId()
  const [active, setActive] = useState(0)
  const menu = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 244, height: 373 })
  const ids = blocks.map((b) => b.id).join()
  useEffect(() => setActive(0), [ids])
  useLayoutEffect(() => {
    const measure = () => {
      const el = menu.current
      if (el) setSize({ width: el.offsetWidth, height: Math.min(373, el.scrollHeight + el.offsetHeight - el.clientHeight) })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [ids])
  useLayoutEffect(() => { menu.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [active])
  useMenuOwner(owner, id, blocks.length ? `${id}-${Math.min(active, blocks.length - 1)}` : undefined)
  keys.current = (e) => {
    // the input method's Escape ends its composition, not the menu
    if (e.isComposing) return false
    if (e.key === 'Escape') { e.preventDefault(); close(); return true }
    if (!blocks.length) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : blocks.length - 1)) % blocks.length); return true }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(blocks[Math.min(active, blocks.length - 1)]); return true }
    return false
  }
  useEffect(() => () => { keys.current = null }, [keys])
  const place = mentionPosition(line, size, { width: window.innerWidth, height: window.innerHeight })
  return createPortal(<div ref={menu} className="block-menu overlay-dark" data-testid="block-menu" style={{ left: place.left, top: place.top, maxHeight: place.maxHeight }}
    onMouseDown={(e) => e.preventDefault()}>
    <p className="block-menu-label" aria-hidden="true">{label}</p>
    {!blocks.length ? <p className="block-menu-empty" data-testid="block-menu-empty">{t('No blocks match')}</p>
      : <ul role="listbox" id={id} aria-label={label}>
        {blocks.map((b, i) => <li key={b.id} role="option" id={`${id}-${i}`} aria-selected={i === active} data-testid="block-option" data-block={b.id}
          onMouseMove={() => setActive(i)} onClick={() => pick(b)}>
          <span className="block-menu-tile" aria-hidden="true"><b.Icon size={16} /></span>
          <span className="block-menu-copy"><span className="block-menu-title">{b.title()}</span><span className="block-menu-subtitle">{b.subtitle()}</span></span>
        </li>)}
      </ul>}
  </div>, document.body)
}
