import { useEffect, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import type { CalendarSource } from '../../../../shared/types'
import { t } from '../../../../shared/i18n'
import { Checkbox } from '../Checkbox'
import { Check, ChevronDown } from '../Icons'

const palette = {
  Coral: '#E2483D', Blue: '#105FD9', Indigo: '#6366F1', Emerald: '#16A34A',
  Amber: '#D97706', Rose: '#E11D48', Teal: '#0D9488', Slate: '#64748B',
}

export function CalendarColor({ calendar, disabled, onError, inPicker }: { calendar: CalendarSource; disabled?: boolean; inPicker?: boolean; onError(): void }) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const choose = async (color: string | null) => {
    setOpen(false)
    setSaving(true)
    try {
      if (!await window.yogurt.calendar.setColor(calendar.id, color)) onError()
    } catch { onError() } finally { setSaving(false) }
  }
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger className="calendar-color" disabled={disabled || saving} aria-label={`Color for ${calendar.name}`} title="Calendar color">
      <span className="settings-calendar-dot" style={{ backgroundColor: calendar.color }} /><ChevronDown size={11} />
    </Popover.Trigger>
    <Popover.Portal><Popover.Positioner className="source-layer" side={inPicker ? 'right' : 'bottom'} sideOffset={inPicker ? 16 : 5} align={inPicker ? 'start' : 'end'}>
      <Popover.Popup className="source-popup calendar-palette" aria-label="Calendar color">
        {Object.entries(palette).map(([name, color]) => <button key={color} type="button" className="calendar-swatch" title={name} aria-label={name}
          aria-pressed={!!calendar.customColor && calendar.color?.toUpperCase() === color} style={{ backgroundColor: color }} onClick={() => void choose(color)}>
          {calendar.customColor && calendar.color?.toUpperCase() === color && <Check size={14} strokeWidth={3} />}
        </button>)}
        <button type="button" className="ghost-btn" aria-pressed={!calendar.customColor} onClick={() => void choose(null)}>
          <span className="settings-calendar-dot" style={{ backgroundColor: calendar.ownColor }} />Default
        </button>
      </Popover.Popup>
    </Popover.Positioner></Popover.Portal>
  </Popover.Root>
}

export function CalendarPicker() {
  const [view, setView] = useState<Awaited<ReturnType<typeof window.yogurt.calendar.list>>>()
  const [error, setError] = useState(false)
  const [pending, setPending] = useState<string>()
  useEffect(() => {
    let seq = 0
    const load = () => {
      const current = ++seq
      void window.yogurt.calendar.list().then(next => { if (seq === current) { setView(next); setError(false) } },
        () => { if (seq === current) setView({ status: 'error', calendars: [], hideEventsWithoutCallLink: false }) })
    }
    load()
    const off = window.yogurt.calendar.onChange(load)
    return () => { seq++; off() }
  }, [])
  const toggle = async (id: string, enabled: boolean) => {
    setPending(id)
    try {
      if (!await window.yogurt.calendar.setEnabled(id, enabled)) setError(true)
    } catch { setError(true) } finally { setPending(undefined) }
  }
  return <Popover.Root>
    <Popover.Trigger className="workspace-button" data-testid="calendar-picker">
      <span className="calendar-dots">{view?.calendars.filter(c => c.enabled).slice(0, 3).map(c =>
        <span key={c.id} className="settings-calendar-dot" style={{ backgroundColor: c.color }} />)}</span>
      {t('Calendars')}<ChevronDown size={12} />
    </Popover.Trigger>
    <Popover.Portal><Popover.Positioner className="source-layer" sideOffset={7} align="end">
      <Popover.Popup className="source-popup calendar-picker" aria-label={t('Calendars')}>
        {!view?.calendars.length && <p className="settings-description">{!view ? t('Loading calendars…') : view.status === 'error'
          ? t("Yogurt couldn't read your calendars.") : view.status !== 'granted' ? t('Allow calendar access to choose your calendars.') : t('No calendars found on this Mac.')}</p>}
        {view?.calendars.map(c => <div className="calendar-option" key={c.id}>
          <label><Checkbox checked={c.enabled} disabled={!!pending} onChange={e => void toggle(c.id, e.target.checked)} />
            <span><span className="settings-label">{c.name}</span><span className="settings-description block">{c.source}</span></span>
          </label>
          <CalendarColor inPicker calendar={c} disabled={pending === c.id} onError={() => setError(true)} />
        </div>)}
        {error && <p role="alert" className="settings-description text-danger">{t("Couldn't update your calendars. Try again.")}</p>}
      </Popover.Popup>
    </Popover.Positioner></Popover.Portal>
  </Popover.Root>
}
