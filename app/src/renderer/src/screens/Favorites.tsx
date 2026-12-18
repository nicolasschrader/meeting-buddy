import { useCallback, useEffect, useState } from 'react'
import { NoteCover } from '../components/NoteCover'
import { t } from '../../../shared/i18n'
import { initials } from '../../../shared/people'
import { routeOf } from '../../../shared/links'
import type { Favorite, FavoriteKind } from '../../../shared/types'
import { LineContacts, LineEvents, LineFavorites, LineNotes, LineTasks, Star } from '../components/Icons'
import { InlineError } from '../components/InlineError'
import { LoadingContent } from '../components/LoadingContent'
import { dayLabel } from '../dates'
import { LibraryEmpty } from './Home'

const ICONS = { meeting: LineEvents, note: LineNotes, task: LineTasks, person: LineContacts }
/** a favorite's kind as favorites:set takes it: a note is a meeting row */
export const favoriteKind = (f: Pick<Favorite, 'kind'>): FavoriteKind => f.kind === 'note' ? 'meeting' : f.kind
/** where a favorite opens: its note or person page; a task opens the Tasks page */
export const favoriteRoute = (f: Favorite) => f.kind === 'task' ? '/timeline' : routeOf({ kind: f.kind === 'person' ? 'person' : 'meeting', id: f.id })

/** what is starred, the last starred first, read again when it changes */
export function useFavorites() {
  const [list, setList] = useState<Favorite[]>()
  const [failed, setFailed] = useState(false)
  const read = useCallback(() => { void window.yogurt.favorites.list().then(l => { setFailed(false); setList(l) }, () => setFailed(true)) }, [])
  useEffect(() => {
    read()
    const offs = [window.yogurt.favorites.onChange(read), window.yogurt.meetings.onChange(read), window.yogurt.tasks.onChange(read)]
    return () => offs.forEach(off => off())
  }, [read])
  return { list, failed, read }
}

/** The Favorites page: starred meetings, notes, tasks and people; each opens, or comes off the list with its star */
export function Favorites({ go }: { go(route: string): void }) {
  const { list, failed, read } = useFavorites()
  return <div className="buddy-screen" data-testid="favorites-page">
    <div className="buddy-scroll" data-wide="true" tabIndex={-1}>
      <header className="buddy-head"><h1 className="favorites-title"><Star size={30} aria-hidden="true" />{t('Favorites')}</h1></header>
      {failed && !!list?.length && <InlineError testId="favorites-read-error" retry={read} />}
      <LoadingContent pending={!list && !failed} testId="favorites-loading">{!list?.length
        ? <LibraryEmpty testId="favorites-none" icon={<LineFavorites size={28} aria-hidden="true" />} title={t('Nothing starred yet')}
          description={t('Star a meeting, note, task or person to keep it here.')} retry={failed ? read : undefined} />
        : <ul className="notes-grid favorites-list" aria-label={t('Favorites')}>
          {list.map(f => {
            const Icon = ICONS[f.kind]
            return <li key={f.kind + f.id} className="favorite-row" data-testid="favorite-row" data-kind={f.kind}>
              <button type="button" className="favorite-open" data-testid="favorite-open" onClick={() => go(favoriteRoute(f))}>
                {f.kind === 'note' && <NoteCover id={f.id} />}
                {f.kind === 'person' ? <span className="person-avatar large" aria-hidden="true">{initials(f.title)}</span> : <Icon size={18} aria-hidden="true" />}
                <span className="favorite-title">{f.titleSource === 'generic' && !f.title.trim() ? t('Untitled') : f.title}</span>
                {f.kind !== 'person' && <span className="favorite-when">{dayLabel(f.at)}</span>}
              </button>
              <button type="button" className="ghost-btn workspace-icon" data-testid="favorite-remove" aria-label={t('Remove from Favorites')} title={t('Remove from Favorites')}
                onClick={() => void window.yogurt.favorites.set(favoriteKind(f), f.id, false).then(read)}>
                <Star size={14} fill="currentColor" aria-hidden="true" />
              </button>
            </li>
          })}
        </ul>}</LoadingContent>
    </div>
  </div>
}

/** A star in a menu or a page's header: on when starred */
export function FavoriteToggle({ kind, id, on, onChange, testId = 'favorite-toggle', className = 'ghost-btn workspace-icon' }: {
  kind: FavoriteKind; id: string; on: boolean; onChange?(on: boolean): void; testId?: string; className?: string
}) {
  const label = on ? t('Remove from Favorites') : t('Add to Favorites')
  return <button type="button" data-testid={testId} aria-pressed={on} aria-label={label} title={label} className={className}
    onClick={() => void window.yogurt.favorites.set(kind, id, !on).then(ok => { if (ok) onChange?.(!on) })}>
    <Star size={15} fill={on ? 'currentColor' : 'none'} aria-hidden="true" />
  </button>
}

/** The sidebar's Favorites: the page, and the first few starred things */
export function FavoritesNav({ route, go, shortcut }: { shortcut: string; route: string; go(route: string): void }) {
  const { list } = useFavorites()
  return <nav className="workspace-favorites" aria-label={t('Favorites')} data-testid="sidebar-favorites">
    <button className="workspace-nav" data-sidebar="menu-button" data-testid="sidebar-favorites-open" title={`${t('Favorites')} (${shortcut})`} aria-current={route === '/favorites' ? 'page' : undefined} onClick={() => go('/favorites')}>
      <LineFavorites size={18} aria-hidden="true" /><span>{t('Favorites')}</span>
    </button>
    {list?.slice(0, 5).map(f => {
      const Icon = ICONS[f.kind]
      const to = favoriteRoute(f)
      return <button key={f.kind + f.id} className="workspace-nav workspace-favorite" data-testid="sidebar-favorite" title={f.title} aria-current={route === to && f.kind !== 'task' ? 'page' : undefined} onClick={() => go(to)}>
        <Icon size={16} aria-hidden="true" /><span className="truncate">{f.title || t('Untitled')}</span>
      </button>
    })}
  </nav>
}
