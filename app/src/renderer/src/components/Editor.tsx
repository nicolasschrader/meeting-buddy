import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import { Extension, Mark } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { TableKit } from '@tiptap/extension-table'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { Fragment, Slice } from '@tiptap/pm/model'
import { docToMd, mdToDoc, newAnchor } from '../../../shared/markdown'
import { onNoteTick } from '../openNoteTasks'
import { citationTargetIndex } from '../../../shared/citations'
import { EditorToolbar } from './EditorToolbar'
import { inkKey, StreamingInk } from '../streamingInk'
import { tableNumbers } from '../tableNumbers'
import { useReducedMotion } from '../motion'
import { MentionMenu, mentionPlugin, type MentionQuery } from './MentionMenu'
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
  /** the note shown (a meeting or day id): a task ticked elsewhere ticks its line here */
  taskScope?: string
  /** "@" links a person, meeting or note (My notes, notes, a day) */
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
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        // underline has no Markdown; the rest round-trip through shared/markdown.ts (rich)
        underline: false, codeBlock: { HTMLAttributes: { class: 'note-code-block' } },
        // an empty paragraph added after a final list would read as an edit (a blank line in the Markdown)
        trailingNode: false,
        link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['meetingbuddy'] },
      }),
      Placeholder.configure({ placeholder: p.placeholder ?? '' }),
      // tables written into notes (an assistant's briefing, a pasted table) show as tables; no UI makes one yet
      TableKit.extend({ addProseMirrorPlugins: () => [tableNumbers] }).configure({ table: { resizable: false } }),
      TaskList.configure({ HTMLAttributes: { class: 'note-task-list' } }),
      TaskItem.configure({ nested: true, HTMLAttributes: { class: 'note-task-item' } }),
      Mine,
      StreamingInk,
      TaskAnchors,
      ...(p.mentions ? [Extension.create({ name: 'mentions', addProseMirrorPlugins: () => [mentionPlugin(setMention, mentionKeys, mentionDismissed)] })] : []),
    ],
    content: mdToDoc(p.markdown, { streaming: p.streaming, tables: true, rich: true }),
    editable: p.editable ?? true,
    shouldRerenderOnTransaction: false,
    editorProps: { attributes: {
      // notes are in the meeting's language, not the interface's: English notes read left to right in Arabic Yogurt
      dir: 'auto', 'data-testid': p.testId, class: `note-prose outline-none ${p.className ?? ''}`, spellcheck: 'true',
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

  const pickMention = (s: LinkSuggestion) => {
    if (!editor || !mention) return
    // the words link to it; a plain space after, so typing on is not part of the link
    editor.chain().focus().insertContentAt({ from: mention.from, to: mention.to }, [
      { type: 'text', text: cardTitle(s).trim() || t('Untitled'), marks: [{ type: 'link', attrs: { href: appUrl({ kind: s.kind, id: s.id }) } }] }, { type: 'text', text: ' ' }]).run()
    setMention(null)
  }

  return <><div className="summary-surface" data-streaming={!!p.streaming}>
    <svg className="summary-ink-layer" aria-hidden="true">
      <defs><filter id={inkId} x="-30%" y="-80%" width="160%" height="260%" colorInterpolationFilters="sRGB">
        <feGaussianBlur stdDeviation=".9" /><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 18 -8.5" />
      </filter></defs>
      <g className="summary-wash" />
    </svg>
    <EditorContent editor={editor} />
    <i className="summary-heading-bar" aria-hidden="true" hidden />
  </div>
    {editor && p.editable !== false && !p.streaming && <EditorToolbar editor={editor} />}
    {mention && <MentionMenu query={mention} keys={mentionKeys} pick={pickMention} close={() => { mentionDismissed.current = mention.from; setMention(null) }} />}
  </>
}
