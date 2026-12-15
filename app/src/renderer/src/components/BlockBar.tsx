import type { Editor } from '@tiptap/core'
import { BAR, block, type Block } from '../blocks'
import { LineMore } from './Icons'
import { keysOf } from '../keys'
import { t } from '../../../shared/i18n'

/** ⌥⌘1 … ⌥⌘7 by the bar's order (shared/shortcuts.ts) */
const SHORTCUT = ['block-task', 'block-meeting', 'block-note', 'block-heading', 'block-list', 'block-table', 'block-quote']

/** The blocks most used, in a floating pill under the note while it is written in; More opens the rest. */
export function BlockBar({ editor, run, more }: { editor: Editor; run: (b: Block) => void; more: (button: HTMLElement) => void }) {
  return <div role="toolbar" className="block-bar" data-testid="block-bar" aria-label={t('Blocks')}
    // the editor keeps the caret, so a block goes where the person was writing
    onMouseDown={(e) => e.preventDefault()}>
    {BAR.map((id, i) => {
      const b = block(id), label = `${b.title()} (${keysOf(SHORTCUT[i])})`
      return <button key={id} type="button" tabIndex={-1} data-testid={`block-bar-${id}`} aria-label={b.title()} title={label}
        disabled={!editor.isEditable} onClick={() => run(b)}><b.Icon size={18} aria-hidden="true" /></button>
    })}
    <button type="button" tabIndex={-1} data-testid="block-bar-more" aria-label={t('More blocks')} title={`${t('More blocks')} (${keysOf('more-blocks')})`}
      onClick={(e) => more(e.currentTarget)}><LineMore size={18} aria-hidden="true" /></button>
  </div>
}
