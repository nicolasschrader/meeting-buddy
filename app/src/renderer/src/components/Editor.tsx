import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import { Extension, Mark } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import Placeholder from '@tiptap/extension-placeholder'
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { docToMd, mdToDoc, newAnchor } from '../../../shared/markdown'
import { onNoteEdit, onNoteTick } from '../openNoteTasks'
import { citationTargetIndex } from '../../../shared/citations'
import { EditorToolbar } from './EditorToolbar'
import { inkKey, StreamingInk } from '../streamingInk'
import { useReducedMotion } from '../motion'
import { MentionMenu, mentionPlugin, type MentionQuery } from './MentionMenu'
import { SlashMenu, matchBlocks, slashPlugin, type SlashQuery } from './SlashMenu'
import { BlockBar } from './BlockBar'
import { BAR, block, blocksHere, mentionContent, noteNodes, type Block } from '../blocks'
import { usePeek } from '../peek'
import { cardTitle } from '../screens/Notes'
import { t } from '../../../shared/i18n'
import { appUrl, parseAppUrl, type LinkTarget } from '../../../shared/links'
import type { LinkSuggestion } from '../../../shared/types'

/** The person's own words inside the enhanced notes: shown darker. Typing next to them is not theirs-marked. */
const Mine = Mark.create({
  name: 'mine',
  inclusive: false,
  parseHTML: () => [{ tag: 'span[data-mine]' }],
  renderHTML: () => ['span', { 'data-mine': '', class: 'mine' }, 0],
})

/**
 * A task line's hidden anchor (shared/markdown.ts), kept on its item and never shown. Typing gives each checklist item
 * one, and a copy gets its own; loading text or a draft streaming in never adds any (that would read as an edit).
 */
const TaskAnchors = Extension.create({
  name: 'taskAnchors',
  addGlobalAttributes: () => [{ types: ['taskItem', 'listItem'], attributes: { anchor: { default: null, keepOnSplit: false,
    parseHTML: (el: HTMLElement) => el.getAttribute('data-anchor'), renderHTML: (a: Record<string, unknown>) => (a.anchor ? { 'data-anchor': a.anchor } : {}) } } }],
  addProseMirrorPlugins: () => [new Plugin({ key: new PluginKey('taskAnchors'), appendTransaction(trs, _old, state) {
    if (!trs.some((tr) => tr.docChanged) || trs.some((tr) => tr.getMeta('preventUpdate') || tr.getMeta('taskAnchors'))) return null
    const seen = new Set<string>()
    let tr: typeof state.tr | null = null
    state.doc.descendants((node, pos) => {
      if (node.type.name !== 'taskItem') return
      const anchor = node.attrs.anchor as string | null
      if (anchor && !seen.has(anchor)) { seen.add(anchor); return }
      let next = newAnchor()
      while (seen.has(next)) next = newAnchor()
      seen.add(next)
      tr ??= state.tr
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, anchor: next })
    })
    return tr ? (tr as typeof state.tr).setMeta('taskAnchors', true).setMeta('addToHistory', false) : null
  } })],
})

/** what a mention of this is called; undefined: nothing by that address (it stays plain text) */
const mentionTitle = (target: LinkTarget): Promise<string | undefined> =>
  (target.kind === 'person' ? window.yogurt.people.get(target.id).then((v) => v?.name.trim() || undefined)
    : window.yogurt.meetings.get(target.id).then((m) => m && !m.trashedAt ? m.title.trim() || t('Untitled') : undefined)).catch(() => undefined)

/**
 * A small rich-text editor with Markdown in and out: headings, bullets, checklists, bold, italic, strikethrough, code,
 * quotes, rules, links, tables (and <mine> spans).
 * The Markdown given is shown; what the person types comes back through onChange. Streamed text (a draft still
 * being written) is shown as it grows, with a half-written mark or tag at its end tidied away.
 */
export function Editor(p: {
  focus?: { match?: string; seq: number }
  markdown: string
  label: string
  onChange?: (md: string) => void
  onBlur?: () => void
  editable?: boolean
  streaming?: boolean
  placeholder?: string
  testId: string
  className?: string
  /** the note shown (a meeting or day id): a task ticked or reworded elsewhere changes its line here */
  taskScope?: string
  /** it shows the note's My notes: Markdown from outside (an AI app, Buddy) is added at its end, or replaces them, here */
  appendable?: boolean
  /** "@" links a person, meeting or note (My notes, notes, a day); "/", the block bar, ⌥⌘1…⌥⌘7 and ⌘/ add blocks */
  mentions?: boolean
}) {
  const inkId = useId()
  const reduced = useReducedMotion()
  const onChange = useRef(p.onChange)
  const onBlur = useRef(p.onBlur)
  onChange.current = p.onChange
  onBlur.current = p.onBlur
  /** the Markdown last shown or reported: the editor tidying its own document (a trailing paragraph) is not a change */
  const last = useRef(p.markdown)
  const peekNow = usePeek()
  const peek = useRef(peekNow)
  peek.current = peekNow
  const [mention, setMention] = useState<MentionQuery | null>(null)
  const mentionKeys = useRef<((e: KeyboardEvent) => boolean) | null>(null)
  const mentionDismissed = useRef<number | null>(null)
  // a meeting or note link from the block bar asks the mention menu for that kind only
  const [mentionKind, setMentionKind] = useState<{ kind: 'meeting' | 'note'; at: number }>()
  const [slash, setSlash] = useState<SlashQuery | null>(null)
  // More blocks (⌘/, the bar's ⋯): the menu where the caret or the button is
  const [more, setMore] = useState<SlashQuery['line'] | null>(null)
  const blockKeys = useRef<((e: KeyboardEvent) => boolean) | null>(null)
  const slashDismissed = useRef<number | null>(null)
  const blockActions = useRef<{ run(b: Block): void; more(): void }>({ run: () => {}, more: () => {} })
  const editor = useEditor({
    extensions: [
      ...noteNodes(),
      Placeholder.configure({ placeholder: p.placeholder ?? '' }),
      Mine,
      StreamingInk,
      TaskAnchors,
      ...(p.mentions ? [Extension.create({ name: 'mentions', addProseMirrorPlugins: () => [mentionPlugin(setMention, mentionKeys, mentionDismissed)] })] : []),
      // above the heading's own ⌥⌘1…⌥⌘3, so the keys follow the bar (shared/shortcuts.ts)
      ...(p.mentions ? [Extension.create({ name: 'blocks', priority: 1000,
        addProseMirrorPlugins: () => [slashPlugin(setSlash, blockKeys, slashDismissed)],
        addKeyboardShortcuts: () => ({
          ...Object.fromEntries(BAR.map((id, i) => [`Mod-Alt-${i + 1}`, () => { blockActions.current.run(block(id)); return true }])),
          'Mod-/': () => { blockActions.current.more(); return true },
        }) })] : []),
    ],
    content: mdToDoc(p.markdown, { streaming: p.streaming, tables: true, rich: true }),
    editable: p.editable ?? true,
    shouldRerenderOnTransaction: false,
    editorProps: { attributes: {
      // notes are in the meeting's language, not the interface's: English notes read left to right in Arabic Yogurt
      dir: 'auto', 'data-testid': p.testId, ...(p.mentions ? { 'data-blocks': '' } : {}), class: `note-prose outline-none ${p.className ?? ''}`, spellcheck: 'true',
      role: 'textbox', 'aria-label': p.label, 'aria-multiline': 'true', 'aria-readonly': String(p.editable === false),
    },
    // a mention opens what it names beside the page, also where the text can't be edited (a link would navigate the window)
    handleDOMEvents: { click: (_view, event) => {
      const a = (event.target as HTMLElement | null)?.closest?.('a[href^="meetingbuddy:"]')
      const target = a && parseAppUrl(a.getAttribute('href'))
      if (!a) return false
      event.preventDefault()
      if (target) peek.current(target)
      return true
    } },
    // a pasted Markdown table (from a doc, a chat, an assistant) goes in as a table, not rows of | characters
    handlePaste: (view, event) => {
      const text = event.clipboardData?.getData('text/plain') ?? ''
      // a real table copied from a page or a doc comes as HTML, which the editor already reads; code editors send
      // HTML too, but with the Markdown as text in it
      if (/<table[\s>]/i.test(event.clipboardData?.getData('text/html') ?? '')) return false
      // a copied app address goes in as a mention, by its title like one picked from the menu
      const target = p.mentions ? parseAppUrl(text.trim()) : null
      if (target) {
        event.preventDefault()
        void mentionTitle(target).then((title) => {
          if (view.isDestroyed) return
          const { schema } = view.state
          const nodes = title ? [schema.text(title, [schema.marks.link.create({ href: appUrl(target) })]), schema.text(' ')] : [schema.text(text.trim())]
          view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.from(nodes), 0, 0)).scrollIntoView())
        })
        return true
      }
      const json = mdToDoc(text, { tables: true, rich: true })
      if (!json.content!.some(b => b.type === 'table')) return false
      const doc = view.state.schema.nodeFromJSON(json)
      view.dispatch(view.state.tr.replaceSelection(new Slice(doc.content, 0, 0)).scrollIntoView())
      return true
    } },
    onUpdate: ({ editor }) => {
      const md = docToMd(editor.getJSON() as Parameters<typeof docToMd>[0])
      if (md === last.current) return
      last.current = md
      onChange.current?.(md)
    },
    onBlur: () => onBlur.current?.(),
  })

  // Commit external text before paint so a saved Summary never shows the previous draft for a frame.
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return
    last.current = p.markdown
    const update = editor.chain().setMeta(inkKey, { live: !!p.streaming, reduced })
    if (docToMd(editor.getJSON() as Parameters<typeof docToMd>[0]) !== p.markdown || p.streaming) {
      update.setContent(mdToDoc(p.markdown, { streaming: p.streaming, tables: true, rich: true }), { emitUpdate: false })
    }
    update.run()
  }, [editor, p.markdown, p.streaming, reduced])

  useEffect(() => {
    if (!editor || editor.isDestroyed || !p.focus?.match) return
    let highlight: Highlight | undefined, timer = 0
    const frame = requestAnimationFrame(() => {
      if (editor.isDestroyed) return
      const blocks = Array.from(editor.view.dom.querySelectorAll<HTMLElement>('p,h1,h2,h3'))
      const target = blocks[citationTargetIndex(blocks.map(block => block.textContent ?? ''), p.focus!.match!)]
      if (!target) return
      target.scrollIntoView({ block: 'center' })
      const range = document.createRange()
      range.selectNodeContents(target)
      highlight = new Highlight(range)
      CSS.highlights.set('citation-target', highlight)
      timer = window.setTimeout(() => CSS.highlights.delete('citation-target'), 2400)
    })
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); if (CSS.highlights.get('citation-target') === highlight) CSS.highlights.delete('citation-target') }
  }, [editor, p.focus?.seq])

  useEffect(() => { if (editor && !editor.isDestroyed) editor.setEditable(p.editable ?? true, false) }, [editor, p.editable])

  // ticked in the Inbox, Today or the timeline while this note is open: its line here, then the normal autosave
  useEffect(() => {
    if (!editor || !p.taskScope) return
    return onNoteTick(p.taskScope, (anchor, done) => {
      if (editor.isDestroyed || !editor.isEditable) return false
      let found = false
      const tr = editor.state.tr
      editor.state.doc.descendants((node, pos) => {
        if (found || node.type.name !== 'taskItem' || node.attrs.anchor !== anchor) return
        found = true
        if (node.attrs.checked !== done) tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: done })
      })
      if (found && tr.docChanged) editor.view.dispatch(tr)
      return found
    })
  }, [editor, p.taskScope])
  // an edit from outside as a transaction, like a tick: the caret and what is being typed stay
  useEffect(() => {
    if (!editor || !p.taskScope) return
    return onNoteEdit(p.taskScope, (edit) => {
      if (editor.isDestroyed || !editor.isEditable) return false
      const { schema, doc } = editor.state
      if (edit.kind !== 'line') {
        if (!p.appendable) return false
        const added = schema.nodeFromJSON(mdToDoc(edit.markdown, { tables: true, rich: true }))
        // an empty note's lone paragraph gives way to what is added
        const empty = doc.childCount === 1 && doc.firstChild!.isTextblock && doc.firstChild!.content.size === 0
        editor.view.dispatch(editor.state.tr.replaceWith(empty || edit.kind === 'replace' ? 0 : doc.content.size, doc.content.size, added.content))
        return true
      }
      let at = -1
      const anchor = edit.anchor
      doc.descendants((node, pos) => {
        if (at !== -1) return false
        if (node.type.name === 'taskItem' && node.attrs.anchor === anchor) { at = pos; return false }
      })
      const item = at === -1 ? null : doc.nodeAt(at), para = item?.firstChild
      if (!item || !para?.isTextblock) return false
      let words: ProseMirrorNode | undefined
      schema.nodeFromJSON(mdToDoc(`- [ ] ${edit.markdown}`, { tables: true, rich: true })).descendants((node) => { if (!words && node.isTextblock) words = node; return !words })
      if (!words) return false
      editor.view.dispatch(editor.state.tr.replaceWith(at + 2, at + 2 + para.content.size, words.content))
      return true
    })
  }, [editor, p.taskScope, p.appendable])

  const pickMention = (s: LinkSuggestion) => {
    if (!editor || !mention) return
    // the words link to it; a plain space after, so typing on is not part of the link
    editor.chain().focus().insertContentAt({ from: mention.from, to: mention.to }, mentionContent(s, cardTitle(s).trim() || t('Untitled'))).run()
    setMention(null); setMentionKind(undefined)
  }
  /** a block where the caret is, if Markdown can keep it there; from "/": the typed "/…" goes */
  const runBlock = (b: Block, typed?: { from: number; to: number }) => {
    if (!editor || !editor.isEditable) return
    if (typed) editor.chain().focus().deleteRange(typed).run()
    if (!blocksHere(editor).some((x) => x.id === b.id)) return
    b.run(editor)
    // the menu this "@" opens lists only that kind; a later "@" lists everything
    setMentionKind(b.id === 'meeting' || b.id === 'note' ? { kind: b.id, at: editor.state.selection.from - 1 } : undefined)
    setSlash(null); setMore(null)
  }
  const caretLine = () => {
    if (!editor) return null
    const c = editor.view.coordsAtPos(editor.state.selection.from)
    return { left: c.left, top: c.top, bottom: c.bottom }
  }
  blockActions.current = { run: (b) => runBlock(b), more: () => setMore((open) => open ? null : caretLine()) }
  useEffect(() => {
    if (!editor || !more) return
    const shut = () => setMore(null)
    editor.on('blur', shut); editor.on('update', shut)
    return () => { editor.off('blur', shut); editor.off('update', shut) }
  }, [editor, more])

  return <><div className="summary-surface" data-streaming={!!p.streaming}>
    <svg className="summary-ink-layer" aria-hidden="true">
      <defs><filter id={inkId} x="-30%" y="-80%" width="160%" height="260%" colorInterpolationFilters="sRGB">
        <feGaussianBlur stdDeviation=".9" /><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 18 -8.5" />
      </filter></defs>
      <g className="summary-wash" />
    </svg>
    <EditorContent editor={editor} />
    <i className="summary-heading-bar" aria-hidden="true" hidden />
    {editor && p.mentions && p.editable !== false && !p.streaming && <BlockBar editor={editor} run={(b) => runBlock(b)}
      more={(button) => { const r = button.getBoundingClientRect(); setMore((open) => open ? null : { left: r.left, top: r.top, bottom: r.bottom }) }} />}
  </div>
    {editor && p.editable !== false && !p.streaming && <EditorToolbar editor={editor} />}
    {editor && mention && <MentionMenu query={mention} kind={mentionKind?.at === mention.from ? mentionKind.kind : undefined} keys={mentionKeys} pick={pickMention} owner={editor.view.dom} close={() => { mentionDismissed.current = mention.from; setMention(null); setMentionKind(undefined) }} />}
    {editor && (slash || more) && !mention && <SlashMenu label={slash ? t('Blocks') : t('More blocks')} line={slash?.line ?? more!} keys={blockKeys} owner={editor.view.dom}
      blocks={matchBlocks(blocksHere(editor), slash?.query ?? '')}
      pick={(b) => runBlock(b, slash ?? undefined)} close={() => { if (slash) { slashDismissed.current = slash.from; setSlash(null) } else setMore(null); editor.view.focus() }} />}
  </>
}
