import { useCallback, useEffect, useRef, useState } from 'react'
import { LineNotes, LineToday, MeetingFile } from './Icons'
import { usePeek } from '../peek'
import { cardTitle } from '../screens/Notes'
import { noteDateLabel } from '../dates'
import { t } from '../../../shared/i18n'
import type { Backlink } from '../../../shared/types'

/** What mentions this meeting, note or person: each opens beside the page. Nothing shows until there is one, unless `empty` says what to say. */
export function LinkedFrom({ kind, id, empty, heading = true, onRead }: { onRead?(links: Backlink[]): void;  kind: 'meeting' | 'person'; id: string; empty?: string; heading?: boolean }) {
  const [links, setLinks] = useState<Backlink[]>()
  const peek = usePeek()
  const seq = useRef(0)
  const load = useCallback(() => {
    const mine = ++seq.current
    void window.yogurt.links.backlinks(kind, id).then((next) => { if (mine === seq.current) { setLinks(next); onRead?.(next) } }, () => {})
  }, [kind, id, onRead])
  useEffect(() => {
    load()
    const off = window.yogurt.meetings.onChange(load)
    window.addEventListener('focus', load)
    return () => { seq.current++; off(); window.removeEventListener('focus', load) }
  }, [load])
  if (!links || (!links.length && !empty)) return null
  return <section className="linked-from" data-testid="linked-from" aria-label={t('Linked from')}>
    {heading && <h2 className="linked-from-head">{t('Linked from')}</h2>}
    {!links.length ? <p className="linked-from-empty" data-testid="linked-from-empty">{empty}</p>
      : <ul>{links.map((l) => <li key={l.id}>
        <button type="button" className="linked-from-row" data-testid="linked-from-row" onClick={() => peek({ kind: l.kind === 'meeting' ? 'meeting' : 'note', id: l.id })}>
          {l.kind === 'day' ? <LineToday size={15} aria-hidden="true" /> : l.kind === 'note' ? <LineNotes size={15} aria-hidden="true" /> : <MeetingFile size={15} aria-hidden="true" />}
          <span className="linked-from-title">{l.kind === 'day' ? t('Day note') : cardTitle(l)}</span>
          <time dateTime={new Date(l.startedAt).toISOString()}>{noteDateLabel(l.startedAt)}</time>
        </button>
      </li>)}</ul>}
  </section>
}
