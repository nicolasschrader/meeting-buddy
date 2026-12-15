import { useCallback, useEffect, useRef, useState } from 'react'
import { FavoriteToggle } from './Favorites'
import { ContactsConnect } from '../components/ContactsConnect'
import { ExternalLink, LineContacts } from '../components/Icons'
import { ReadError } from '../components/InlineError'
import { PersonDetails, useRead } from '../components/Peek'
import { toasts } from '../components/TrashToast'
import { LibraryEmpty } from './Home'
import { routeOf } from '../../../shared/links'
import { initials } from '../../../shared/people'
import { t } from '../../../shared/i18n'
import type { PersonCard, PersonPatch, PersonView } from '../../../shared/types'

function SourceChip({ source }: Pick<PersonCard, 'source'>) {
  if (!source || source === 'meeting') return null
  return <span className="buddy-chip buddy-tint">{({ macos: 'Contacts', hubspot: 'HubSpot', attio: 'Attio' })[source]}</span>
}

function RecordLink({ person }: { person: PersonCard | PersonView }) {
  if (!person.externalUrl) return null
  return <a className="ghost-btn person-record" href={person.externalUrl} target="_blank" rel="noopener noreferrer"
    aria-label={`Open ${person.name} in CRM`} title="Open in CRM"><ExternalLink size={14} /></a>
}

/** Everyone met: attendees and task owners as cards, most meetings first; a card with an address opens that person's page */
export function People({ go }: { go: (route: string) => void }) {
  const [people, setPeople] = useState<PersonCard[]>()
  const [failed, setFailed] = useState(false)
  const seq = useRef(0)
  const load = useCallback(() => {
    const mine = ++seq.current
    void window.yogurt.people.list().then((list) => { if (mine === seq.current) { setPeople(list); setFailed(false) } }, () => { if (mine === seq.current) setFailed(true) })
  }, [])
  useEffect(() => {
    load()
    const off = window.yogurt.meetings.onChange(load)
    const offContacts = window.yogurt.contacts.onChange(load)
    return () => { seq.current++; off(); offContacts() }
  }, [load])
  if (failed && !people) return <ReadError testId="people-read-error" retry={load} />
  const nameless = people?.some((p) => !p.email)
  return <div className="buddy-screen notes-screen" data-testid="people-page">
    <div className="buddy-scroll" data-wide="true" tabIndex={-1}>
      <header className="buddy-head"><h1 data-testid="people-heading">{t('People')}</h1>
        <div className="buddy-head-actions"><ContactsConnect /></div>
      </header>
      {!people ? <div className="notes-grid" aria-busy="true" data-testid="people-loading">
        {[0, 1, 2].map((i) => <div key={i} className="notes-card" aria-hidden="true"><span className="loading-bar" style={{ width: 120 }} /><span className="loading-bar" style={{ width: '60%' }} /></div>)}
      </div>
        : !people.length ? <LibraryEmpty testId="people-empty" icon={<LineContacts size={24} aria-hidden="true" />} title={t('No people yet')}
          description={t('The people in your meetings show up here, with what you have open with them.')}><ContactsConnect empty /></LibraryEmpty>
        : <ul className="notes-grid people-grid" aria-label={t('People')}>
          {people.map((p, i) => {
            const subtitle = [p.role, p.company ?? p.domain].filter(Boolean).join(' · ')
            const body = <>
              <span className="person-avatar" aria-hidden="true">{initials(p.name)}</span>
              <span className="person-card-text">
                <span className="notes-card-title">{p.name}</span>
                <span className="person-card-sub">{subtitle || (p.email
                  ? <>{p.email.slice(0, p.email.indexOf('@') + 1)}<wbr />{p.email.slice(p.email.indexOf('@') + 1)}</>
                  : t('No email address'))}</span>
                <span className="notes-card-chips">
                  <SourceChip source={p.source} />
                  <span className="buddy-chip quiet">{t('{count} meetings', { count: p.meetings })}</span>
                  {!!p.openTasks && <span className="buddy-chip quiet">{t('{count} open tasks', { count: p.openTasks })}</span>}
                </span>
              </span>
            </>
            return <li key={p.email ?? `name:${p.name}:${i}`}>
              {p.email ? <button type="button" className="notes-card person-card" data-testid="person-card" onClick={() => go(routeOf({ kind: 'person', id: p.email! }))}>{body}</button>
                : <div className="notes-card person-card" data-testid="person-card" data-linkable="false">{body}</div>}
              <RecordLink person={p} />
            </li>
          })}
        </ul>}
      {nameless && <p className="people-note" data-testid="people-no-email">{t('People without an email address have no page of their own and can’t be linked yet.')}</p>}
    </div>
  </div>
}

const FIELDS = ['company', 'role', 'phone'] as const

/** One person: who they are (fields of their own), their meetings, open tasks, and what mentions them */
export function Person({ email, go }: { email: string; go: (route: string) => void }) {
  const read = useRead<PersonView>(() => window.yogurt.people.get(email), email)
  const person = read.value
  if (!read.loaded) return <div className="buddy-screen" data-testid="person-page" aria-busy="true" />
  if (read.failed) return <ReadError testId="person-read-error" retry={read.retry} />
  if (!person) return <div className="buddy-screen" data-testid="person-page"><div className="buddy-scroll"><LibraryEmpty testId="person-missing" icon={<LineContacts size={24} aria-hidden="true" />}
    title={t('Nobody with this address')} description={email}><button type="button" className="workspace-button" onClick={() => go('/people')}>{t('People')}</button></LibraryEmpty></div></div>
  const labels = { company: t('Company'), role: t('Role'), phone: t('Phone') }
  return <div className="buddy-screen person-screen" data-testid="person-page">
    <div className="buddy-scroll" tabIndex={-1}>
      <header className="buddy-head person-head">
        <span className="person-avatar large" aria-hidden="true">{initials(person.name)}</span>
        <span><h1 data-testid="person-name">{person.name}</h1><span className="person-card-sub">{person.email}</span></span>
        <SourceChip source={person.source} /><RecordLink person={person} />
        <FavoriteToggle kind="person" id={person.email} on={person.favoritedAt != null} onChange={read.retry} testId="person-favorite" />
      </header>
      <div className="person-fields">
        {FIELDS.map((field) => <PersonField key={field} email={person.email} field={field} label={labels[field]} value={person[field] ?? ''} placeholder={field === 'company' ? person.domain ?? '' : ''} />)}
        <PersonField email={person.email} field="notes" label={t('Notes')} value={person.notes} multiline />
      </div>
      <PersonDetails person={person} go={go} />
    </div>
  </div>
}

/** a field saved when it loses focus; what didn't save is said, and stays typed */
function PersonField({ email, field, label, value, placeholder, multiline }: { email: string; field: keyof PersonPatch; label: string; value: string; placeholder?: string; multiline?: boolean }) {
  const [text, setText] = useState(value)
  const saved = useRef(value)
  useEffect(() => { if (saved.current === text) setText(value); saved.current = value }, [value])
  const save = () => {
    if (text === saved.current) return
    const was = saved.current
    saved.current = text
    void window.yogurt.people.update(email, { [field]: text }).then((ok) => { if (!ok) throw new Error('not saved') })
      .catch(() => { saved.current = was; toasts.add({ title: t("Yogurt couldn't make that change. Try again.") }) })
  }
  const props = { value: text, placeholder, 'data-testid': `person-${field}`, 'aria-label': label, onChange: (e: { target: { value: string } }) => setText(e.target.value), onBlur: save }
  return <label className="person-field" data-multiline={!!multiline}>
    <span>{label}</span>
    {multiline ? <textarea className="buddy-textarea" rows={3} {...props} /> : <input className="buddy-input" {...props} />}
  </label>
}
