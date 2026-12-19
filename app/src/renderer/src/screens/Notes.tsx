import { LineNotes as HeadingIcon } from '../components/Icons'
import { FrameworkPicker } from '../components/Ideation'
import type { IdeationFramework } from '../../../shared/types'
import { useCallback, useEffect, useRef, useState } from 'react'
import { NoteCover } from '../components/NoteCover'
import { LineNotes, Plus } from '../components/Icons'
import { FolderGlyph } from '../components/FolderAppearance'
import { ReadError } from '../components/InlineError'
import { toasts } from '../components/TrashToast'
import { LibraryEmpty } from './Home'
import { noteDateLabel } from '../dates'
import { t } from '../../../shared/i18n'
import type { MeetingCard } from '../../../shared/types'

/** Notes of their own (not recorded): a card grid, newest first, and a New note pill at the foot. */
export function Notes({ open }: { open: (id: string) => void }) {
  const [cards, setCards] = useState<MeetingCard[]>()
  const [failed, setFailed] = useState(false)
  const [creating, setCreating] = useState(false)
  const seq = useRef(0)
  const load = useCallback(() => {
    const mine = ++seq.current
    void window.yogurt.notes.list().then((list) => { if (mine === seq.current) { setCards(list); setFailed(false) } },
      () => { if (mine === seq.current) setFailed(true) })
  }, [])
  useEffect(() => {
    load()
    const offs = [window.yogurt.meetings.onChange(load), window.yogurt.folders.onChange(load)]
    return () => { seq.current++; offs.forEach((off) => off()) }
  }, [load])
  const create = async () => {
    if (creating) return
    setCreating(true)
    try { open(await window.yogurt.notes.create()) }
    catch { toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) }
    finally { setCreating(false) }
  }
  const [framework, setFramework] = useState<IdeationFramework>('brain_dump')
  const start = async () => {
    setCreating(true)
    try {
      const result = await window.yogurt.ideation.startIdeation(framework)
      if ('error' in result) throw new Error()
      if (result.alreadyRecording) toasts.add({ title: t('Stop the recording first, then try again.') })
      else open(result.id)
    } catch { toasts.add({ title: t("Yogurt couldn't start the notes. Try again in a moment.") }) }
    finally { setCreating(false) }
  }
  const newNote = <button type="button" data-testid="notes-new" disabled={creating} onClick={() => void create()}><LineNotes size={15} aria-hidden="true" /><span>{t('New note')}</span></button>

  if (failed && !cards) return <ReadError testId="notes-read-error" retry={load} />
  return <div className="buddy-screen notes-screen" data-testid="notes-page" data-dock={!!cards?.length}>
    <div className="buddy-scroll" data-wide="true" tabIndex={-1}>
      <header className="buddy-head">
        <h1 data-testid="notes-heading"><HeadingIcon className="section-icon" size={30} aria-hidden="true" />{t('Notes')}</h1>
        <div className="wave-controls">
          <FrameworkPicker value={framework} change={setFramework} />
          <button type="button" disabled={creating} className="workspace-button primary" onClick={() => void start()}>{t('New Voice Ideation')}</button>
          {!!cards?.length && <button type="button" className="ghost-btn workspace-icon" aria-label={t('New note')} disabled={creating} onClick={() => void create()}><Plus size={15} /></button>}</div>
      </header>
      {!cards ? <div className="notes-grid" aria-busy="true" data-testid="notes-loading">
        {[0, 1, 2].map((i) => <div key={i} className="notes-card" aria-hidden="true"><span className="loading-bar" style={{ width: 120 }} /><span className="loading-bar" style={{ width: '90%' }} /></div>)}
      </div>
        : !cards.length ? <LibraryEmpty testId="notes-empty" icon={<LineNotes size={24} aria-hidden="true" />} title={t('No notes yet')}
          description={t('Write down ideas, plans and anything that is not a meeting. Search and Ask Buddy find them too.')}>
          <button type="button" className="workspace-button primary" data-testid="notes-empty-new" disabled={creating} onClick={() => void create()}>{t('New note')}</button>
        </LibraryEmpty>
        : <ul className="notes-grid" aria-label={t('Notes')}>
          {cards.map((card) => <li key={card.id}>
            <button type="button" className="notes-card" data-testid="notes-card" onClick={() => open(card.id)}>
              <NoteCover id={card.id} />
              <span className="notes-card-title"><span className="notes-card-icon" aria-hidden="true">{card.folders?.length ? '📂' : '📝'}</span><span>{cardTitle(card)}</span></span>
              <span className="notes-card-preview">{card.preview}</span>
              <span className="notes-card-chips">
                <span className="buddy-chip quiet"><time dateTime={new Date(card.startedAt).toISOString()}>{noteDateLabel(card.startedAt)}</time></span>
                {card.folders?.map((f) => <span key={f.id} className="buddy-chip quiet"><FolderGlyph size={12} appearance={f} /><span>{f.name}</span></span>)}
              </span>
            </button>
          </li>)}
        </ul>}
    </div>
    {!!cards?.length && <div className="buddy-dock"><div className="buddy-dock-pill" role="toolbar" aria-label={t('Quick actions')}>{newNote}</div></div>}
  </div>
}

/** a note nobody titled reads by its first words, like a paper note does */
export function cardTitle(card: { title: string; titleSource?: string | null; preview?: string }): string {
  if (card.titleSource !== 'generic' || !card.preview?.trim()) return card.title
  const words = card.preview.trim().split(/\s+/)
  return words.length > 7 ? words.slice(0, 7).join(' ') + '…' : words.join(' ')
}
