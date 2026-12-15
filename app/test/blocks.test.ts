import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Editor } from '@tiptap/core'
import { BLOCKS, block, blocksHere, mentionContent, noteNodes, type BlockId } from '../src/renderer/src/blocks'
import { docToMd, mdToDoc, type PMNode } from '../src/shared/markdown'
import { SlashMenu } from '../src/renderer/src/components/SlashMenu'

const RICH = { tables: true, rich: true }
let editor: Editor | undefined
afterEach(() => { editor?.destroy(); editor = undefined })

/** an editor as the note's (no DOM), with the caret at the end of "Item" */
function open(md = 'Before\n\nItem\n\nAfter') {
  editor = new Editor({ element: null, extensions: noteNodes(), content: mdToDoc(md, RICH) })
  // the plugins a mounted editor has (without a page to mount on, TipTap leaves them out)
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }))
  let end = 0
  editor.state.doc.descendants((node, pos) => { if (node.isText && node.text === 'Item') end = pos + node.nodeSize })
  editor.commands.setTextSelection(end)
  return editor
}
const json = (e: Editor) => e.getJSON() as PMNode
const types = (n: PMNode): string[] => [n.type, ...(n.content ?? []).flatMap(types), ...(n.marks ?? []).map((m) => m.type)]

/** what each block must leave in the document, and so in the saved Markdown */
const LEAVES: Record<BlockId, { type: string; md: RegExp }> = {
  text: { type: 'paragraph', md: /^Item$/m },
  heading1: { type: 'heading', md: /^# Item$/m },
  heading2: { type: 'heading', md: /^## Item$/m },
  heading3: { type: 'heading', md: /^### Item$/m },
  bullets: { type: 'bulletList', md: /^- Item$/m },
  numbers: { type: 'orderedList', md: /^1\. Item$/m },
  task: { type: 'taskList', md: /^- \[ \] Item$/m },
  quote: { type: 'blockquote', md: /^> Item$/m },
  divider: { type: 'horizontalRule', md: /^---$/m },
  code: { type: 'codeBlock', md: /^```\nItem\n```$/m },
  table: { type: 'table', md: /^\| {2}\| {2}\| {2}\|\n\| --- \| --- \| --- \|$/m },
  meeting: { type: 'link', md: /\[Weekly sync\]\(meetingbuddy:\/\/meeting\/m1\)/ },
  note: { type: 'link', md: /\[Ideas\]\(meetingbuddy:\/\/note\/n1\)/ },
}

describe('every block keeps its form through Markdown', () => {
  it('has a round trip for each block the menus offer', () => {
    expect(BLOCKS.map((b) => b.id).sort()).toEqual(Object.keys(LEAVES).sort())
  })

  it.each(BLOCKS.map((b) => [b.id, b] as const))('%s', (id, b) => {
    const e = open()
    b.run(e)
    // a meeting or note link: "@" opens the mention menu, and the pick puts in what MentionMenu's pick puts in
    if (id === 'meeting' || id === 'note') {
      expect(e.getText()).toContain('Item @')
      const at = e.state.selection.from
      e.chain().insertContentAt({ from: at - 1, to: at }, mentionContent({ kind: id, id: id === 'meeting' ? 'm1' : 'n1' }, id === 'meeting' ? 'Weekly sync' : 'Ideas')).run()
    }
    const md = docToMd(json(e))
    expect(types(json(e))).toContain(LEAVES[id].type)
    expect(md).toMatch(LEAVES[id].md)
    // saved, then opened again: the same document and the same Markdown
    const again = new Editor({ element: null, extensions: noteNodes(), content: mdToDoc(md, RICH) })
    try {
      expect(docToMd(again.getJSON() as PMNode)).toBe(md)
      expect(again.getJSON()).toEqual(e.getJSON())
    } finally { again.destroy() }
  })
})

describe('blocks offered where the caret is', () => {
  const ids = (md: string) => blocksHere(open(md)).map((b) => b.id)
  it('offers every block in a paragraph', () => expect(ids('Item')).toEqual(BLOCKS.map((b) => b.id)))
  it('offers only text and lists in a list item, where Markdown keeps nothing else', () =>
    expect(ids('- Item')).toEqual(['text', 'bullets', 'numbers', 'task', 'meeting', 'note']))
  it('offers only text and links in a table cell', () =>
    expect(ids('| Item | b |\n| --- | --- |\n| c | d |')).toEqual(['text', 'meeting', 'note']))
  it('offers nothing in a code block', () => expect(ids('```\nItem\n```')).toEqual([]))
})

describe('what Markdown cannot hold never gets into a note', () => {
  const NOTE = 'Agenda\n## Decisions\nWe ship Friday\n| Owner | Item |\n| --- | --- |\n| Anna | Budget |\n```\nnpm run build\n```\n> Quote from client'
  const KEPT = ['Agenda', '## Decisions', 'We ship Friday', '| Anna | Budget |', '```\nnpm run build\n```', '> Quote from client']
  const md = (e: Editor) => docToMd(json(e))
  const at = (e: Editor, text: string) => { let p = -1; e.state.doc.descendants((n, pos) => { if (p < 0 && n.isText && n.text!.includes(text)) p = pos + n.text!.indexOf(text) + text.length }); return p }

  it.each(['task', 'bullets'] as const)('a selection over a heading, a table, code and a quote keeps them all with %s (the menu does not offer it, the editor refuses it)', (id) => {
    const e = open(NOTE)
    e.commands.selectAll()
    expect(blocksHere(e).map((b) => b.id)).not.toContain(id)
    block(id).run(e)
    for (const kept of KEPT) expect(md(e)).toContain(kept)
    // ⌥⌘1 / ⌥⌘5 over the lines before the table still work there
    e.commands.setTextSelection({ from: at(e, 'Agenda') - 6, to: at(e, 'We ship Friday') })
    expect(blocksHere(e).map((b) => b.id)).toContain(id)
    block(id).run(e)
    const saved = md(e)
    expect(saved).toMatch(id === 'task' ? /^- \[ \] Agenda\n- \[ \] Decisions\n- \[ \] We ship Friday$/m : /^- Agenda\n- Decisions\n- We ship Friday$/m)
    for (const kept of KEPT.slice(3)) expect(saved).toContain(kept)
  })

  it.each(['toggleBulletList', 'toggleTaskList', 'toggleOrderedList', 'toggleBlockquote', 'toggleCodeBlock'] as const)('%s in a table cell leaves the cell as it was', (cmd) => {
    const e = open('| H1 | H2 |\n| --- | --- |\n| keep me | d |')
    e.commands.setTextSelection(at(e, 'keep me'))
    e.commands[cmd]()
    expect(md(e)).toBe('| H1 | H2 |\n| --- | --- |\n| keep me | d |')
    // a heading there would save as plain text too
    e.commands.setHeading({ level: 2 })
    expect(types(json(e))).not.toContain('heading')
  })

  it('a task line does not turn its list into bullets or numbers, so no task loses its anchor', () => {
    const e = open('- [ ] One ^taaaaaaaa\n- [ ] Two ^tbbbbbbbb\n- [ ] Three ^tcccccccc')
    e.commands.setTextSelection(at(e, 'Two'))
    expect(blocksHere(e).map((b) => b.id)).not.toContain('bullets')
    expect(blocksHere(e).map((b) => b.id)).not.toContain('numbers')
  })

  /** a key as the editor's keymaps get it (no DOM here for TipTap's keyboardShortcut); Mod is ⌘ where Node says Mac, as prosemirror-keymap reads it */
  const press = (e: Editor, digit: 7 | 8 | 9) => {
    const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
    const event = { key: { 7: '&', 8: '*', 9: '(' }[digit], keyCode: 48 + digit, code: `Digit${digit}`, ctrlKey: !mac, shiftKey: true, altKey: false, metaKey: mac, preventDefault() {} }
    return e.state.plugins.some((p) => p.props.handleKeyDown?.call(p, e.view, event as unknown as KeyboardEvent))
  }
  it.each(['Mod-Shift-8', 'Mod-Shift-7'])('%s (TipTap\'s own key) on a task line leaves the task list and its anchors', (keys) => {
    const e = open('- [ ] One\n- [ ] Two\n- [ ] Three')
    e.commands.setTextSelection(at(e, 'Two'))
    press(e, keys === 'Mod-Shift-8' ? 8 : 7)
    expect(md(e)).toBe('- [ ] One\n- [ ] Two\n- [ ] Three')
    // elsewhere the key still makes its list
    const plain = open('Item')
    press(plain, keys === 'Mod-Shift-8' ? 8 : 7)
    expect(md(plain)).toBe(keys === 'Mod-Shift-8' ? '- Item' : '1. Item')
  })

  it('Mod-Shift-9 in a quote makes no task there', () => {
    const quoted = open('> Said')
    quoted.commands.setTextSelection(at(quoted, 'Said'))
    press(quoted, 9)
    expect(md(quoted)).toBe('> Said')
  })

  it('no task goes into a quote, and no quote around tasks (tasks.ts reads no "> - [ ]")', () => {
    const quoted = open('> Said')
    quoted.commands.setTextSelection(at(quoted, 'Said'))
    expect(blocksHere(quoted).map((b) => b.id)).not.toContain('task')
    // run anyway (⇧⌘9 is TipTap's own): the line may leave the quote as a task, never a task in it
    block('task').run(quoted)
    expect(md(quoted)).not.toMatch(/^>.*\[ \]/m)
    const tasks = open('Intro\n- [ ] Pay rent')
    tasks.commands.setTextSelection({ from: at(tasks, 'Intro') - 5, to: at(tasks, 'Pay rent') })
    expect(blocksHere(tasks).map((b) => b.id)).not.toContain('quote')
    block('quote').run(tasks)
    expect(md(tasks)).toBe('Intro\n- [ ] Pay rent')
  })

  it('a line with "|" right after a table stays a line', () => {
    const doc: PMNode = { type: 'doc', content: [...mdToDoc('| a | b |\n| --- | --- |\n| c | d |', RICH).content!, { type: 'paragraph', content: [{ type: 'text', text: 'x | y' }] }] }
    const saved = docToMd(doc)
    expect(mdToDoc(saved, RICH)).toEqual(doc)
    expect(docToMd(mdToDoc(saved, RICH))).toBe(saved)
  })
})

describe('the block menu', () => {
  it('leaves Escape to the input method while it composes', () => {
    vi.stubGlobal('window', { innerWidth: 1440, innerHeight: 900 })
    vi.stubGlobal('document', { body: {} })
    try {
      const keys: { current: ((e: KeyboardEvent) => boolean) | null } = { current: null }
      const close = vi.fn()
      // the server renderer has no portals: the menu's keys are set by then
      try { renderToStaticMarkup(createElement(SlashMenu, { blocks: [...BLOCKS], line: { left: 0, top: 0, bottom: 0 }, keys, pick() {}, close, label: 'Blocks', owner: {} as HTMLElement })) } catch { /* the portal */ }
      const press = (key: string, isComposing: boolean) => keys.current!({ key, isComposing, preventDefault() {} } as KeyboardEvent)
      expect(press('Escape', true)).toBe(false)
      expect(close).not.toHaveBeenCalled()
      expect(press('Escape', false)).toBe(true)
      expect(close).toHaveBeenCalledOnce()
    } finally { vi.unstubAllGlobals() }
  })
})
