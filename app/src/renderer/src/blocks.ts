import { Extension, type Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { TableKit } from '@tiptap/extension-table'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { LineBulletList, LineEvents, LineHeading, LineNotes, LineNumberedList, LineQuote, LineTable, LineTasks, LineText, Minus, SquareCode } from './components/Icons'
import { tableNumbers } from './tableNumbers'
import { t } from '../../shared/i18n'
import { appUrl } from '../../shared/links'
import type { LinkSuggestion } from '../../shared/types'

const ITEM_BLOCKS = ['paragraph', 'bulletList', 'orderedList', 'taskList']
/**
 * How many blocks docToMd (shared/markdown.ts) would lose: in a table cell anything but text; in a list item a first
 * block that is not text, or a later one that is not text or a list; a task in a quote (main/tasks.ts reads none there).
 */
function unkept(doc: PMNode): number {
  let n = 0
  const walk = (node: PMNode, quoted: boolean) => node.forEach((child, _offset, i) => {
    const name = node.type.name, c = child.type.name
    if ((name === 'tableCell' || name === 'tableHeader') && c !== 'paragraph') n++
    else if ((name === 'listItem' || name === 'taskItem') && (i === 0 ? c !== 'paragraph' : !ITEM_BLOCKS.includes(c))) n++
    else if (quoted && c === 'taskList') n++
    if (!child.isTextblock) walk(child, quoted || c === 'blockquote')
  })
  walk(doc, false)
  return n
}
/** No edit (a command, a key, a paste) adds what the saved Markdown would lose; loading a note (preventUpdate) shows it as it is. */
const MarkdownKeeps = Extension.create({
  name: 'markdownKeeps',
  // before the lists' own ⇧⌘8, ⇧⌘7 and ⇧⌘9: where the menus offer no such block (a task line, a quote), the key does nothing
  priority: 1000,
  addKeyboardShortcuts() {
    const only = (id: BlockId) => () => !blocksHere(this.editor).some((b) => b.id === id)
    return { 'Mod-Shift-8': only('bullets'), 'Mod-Shift-7': only('numbers'), 'Mod-Shift-9': only('task') }
  },
  addProseMirrorPlugins: () => [new Plugin({ key: new PluginKey('markdownKeeps'),
    filterTransaction: (tr, state) => !tr.docChanged || !!tr.getMeta('preventUpdate') || unkept(tr.doc) <= unkept(state.doc) })],
})

/** The note editor's blocks and marks; every one has a Markdown form in shared/markdown.ts (test/blocks.test.ts). */
export const noteNodes = () => [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    // underline has no Markdown; the rest round-trip through shared/markdown.ts (rich)
    underline: false, codeBlock: { HTMLAttributes: { class: 'note-code-block' } },
    // an empty paragraph added after a final list would read as an edit (a blank line in the Markdown)
    trailingNode: false,
    link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['meetingbuddy'] },
  }),
  TableKit.extend({ addProseMirrorPlugins: () => [tableNumbers] }).configure({ table: { resizable: false } }),
  TaskList.configure({ HTMLAttributes: { class: 'note-task-list' } }),
  TaskItem.configure({ nested: true, HTMLAttributes: { class: 'note-task-item' } }),
  MarkdownKeeps,
]

export type BlockId = 'text' | 'heading1' | 'heading2' | 'heading3' | 'bullets' | 'numbers' | 'task' | 'quote' | 'divider' | 'code' | 'table' | 'meeting' | 'note'
/** what a block becomes in the document: a node, or a link (a meeting or note mention) */
export type Block = { id: BlockId; title: () => string; subtitle: () => string; Icon: typeof LineText; run(editor: Editor): void }

/** "@" opens the mention menu (MentionMenu.tsx), here for meetings or notes only */
const mention = (editor: Editor) => {
  const { $from } = editor.state.selection
  // after a word the "@" needs a space before it, or the menu does not open
  const spaced = $from.parentOffset === 0 || /\s$/.test($from.parent.textBetween($from.parentOffset - 1, $from.parentOffset, undefined, '\ufffc'))
  return editor.chain().focus().insertContent({ type: 'text', text: spaced ? '@' : ' @' }).run()
}

// a list item's first block is text (shared/markdown.ts listMd), so a heading in the selection becomes text first
export const BLOCKS: readonly Block[] = [
  { id: 'text', title: () => t('Text'), subtitle: () => t('Plain paragraph'), Icon: LineText, run: (e) => e.chain().focus().clearNodes().run() },
  { id: 'heading1', title: () => t('Heading 1'), subtitle: () => t('Large section title'), Icon: LineHeading, run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { id: 'heading2', title: () => t('Heading 2'), subtitle: () => t('Medium section title'), Icon: LineHeading, run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { id: 'heading3', title: () => t('Heading 3'), subtitle: () => t('Small section title'), Icon: LineHeading, run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { id: 'bullets', title: () => t('Bulleted list'), subtitle: () => t('Simple list item'), Icon: LineBulletList, run: (e) => e.chain().focus().setParagraph().toggleBulletList().run() },
  { id: 'numbers', title: () => t('Numbered list'), subtitle: () => t('Ordered list item'), Icon: LineNumberedList, run: (e) => e.chain().focus().setParagraph().toggleOrderedList().run() },
  { id: 'task', title: () => t('Task'), subtitle: () => t('Becomes a real task'), Icon: LineTasks, run: (e) => e.chain().focus().setParagraph().toggleTaskList().run() },
  { id: 'quote', title: () => t('Quote'), subtitle: () => t('Set off a quotation'), Icon: LineQuote, run: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: 'divider', title: () => t('Divider'), subtitle: () => t('A line between sections'), Icon: Minus, run: (e) => e.chain().focus().setHorizontalRule().run() },
  { id: 'code', title: () => t('Code block'), subtitle: () => t('Code in a fixed-width font'), Icon: SquareCode, run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { id: 'table', title: () => t('Table'), subtitle: () => t('Rows and columns'), Icon: LineTable, run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { id: 'meeting', title: () => t('Meeting link'), subtitle: () => t('Link a meeting'), Icon: LineEvents, run: mention },
  { id: 'note', title: () => t('Note link'), subtitle: () => t('Link a note'), Icon: LineNotes, run: mention },
]
export const block = (id: BlockId) => BLOCKS.find((b) => b.id === id)!
/** the bottom bar's blocks, ⌥⌘1 to ⌥⌘7 in this order (shared/shortcuts.ts); More blocks (⌘/) follows */
export const BAR: readonly BlockId[] = ['task', 'meeting', 'note', 'heading2', 'bullets', 'table', 'quote']

/**
 * The blocks that may go over the selection (or where the caret is): each of its lines must take the block in a form
 * Markdown keeps (only text and lists in a list item, only text in a table cell, nothing in code), a task line stays in
 * its task list (bullets would turn the whole list and drop the tasks' anchors), and no task goes into a quote.
 */
export function blocksHere(editor: Editor): Block[] {
  const { doc, selection } = editor.state
  const lines = [selection.$from]
  doc.nodesBetween(selection.from, selection.to, (node, pos) => { if (node.isTextblock) lines.push(doc.resolve(pos + 1)); return !node.isTextblock })
  let ids: string[] = BLOCKS.map((b) => b.id)
  const only = (keep: string[]) => { ids = ids.filter((id) => keep.includes(id)) }
  for (const $line of lines) {
    const inside = Array.from({ length: $line.depth + 1 }, (_, d) => $line.node(d).type.name)
    if ($line.parent.type.spec.code) only([])
    else if (inside.includes('tableCell') || inside.includes('tableHeader')) only(['text', 'meeting', 'note'])
    else if (inside.includes('taskItem')) only(['text', 'task', 'meeting', 'note'])
    else if (inside.includes('listItem')) only(['text', 'bullets', 'numbers', 'task', 'meeting', 'note'])
    if (inside.includes('blockquote')) only(ids.filter((id) => id !== 'task'))
  }
  // a link takes the place of a selection over several lines: not from a block
  if (lines.length > 2) only(ids.filter((id) => id !== 'meeting' && id !== 'note'))
  return BLOCKS.filter((b) => ids.includes(b.id))
}

/** what a picked mention puts in the note: its title linked to its address, and a plain space after */
export const mentionContent = (s: Pick<LinkSuggestion, 'kind' | 'id'>, title: string) =>
  [{ type: 'text', text: title, marks: [{ type: 'link', attrs: { href: appUrl({ kind: s.kind, id: s.id }) } }] }, { type: 'text', text: ' ' }]
