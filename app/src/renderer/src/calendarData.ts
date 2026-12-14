import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgendaEvent, CalendarStatus } from '../../shared/types'

/**
 * Upcoming and Calendar: wherever there is a calendar to read. Windows and Linux have one only through a calendar link,
 * so there the pages show once a link is connected.
 */
export function useCalendarPages(): boolean {
  // read as Workspace reads the window: it also renders where there is none (tests)
  const caps = globalThis.window?.yogurt?.capabilities, calendar = !!caps?.calendar, calendarLink = !!caps?.calendarLink
  const [linked, setLinked] = useState(false)
  useEffect(() => {
    if (!calendar || !calendarLink) return
    let active = true
    const read = () => void window.yogurt.calendar.links().then(list => { if (active) setLinked(list.length > 0) }, () => {})
    read()
    const off = window.yogurt.calendar.onChange(read)
    return () => { active = false; off() }
  }, [calendar, calendarLink])
  return calendar && (!calendarLink || linked)
}

/**
 * The events between two times, read again when the calendar or a note linked to an event changes, and freshly (past the
 * main process's cache) when the window comes back into focus; the last good read stays while the next arrives
 */
export function useCalendarRange(from: number, to: number) {
  const [state, setState] = useState<{ key: string; events: AgendaEvent[]; status: CalendarStatus }>()
  const [failed, setFailed] = useState(false)
  const seq = useRef(0)
  const key = `${from}:${to}`
  const load = useCallback((fresh = false) => {
    const mine = ++seq.current
    void window.yogurt.calendar.range(from, to, fresh).then(r => {
      if (mine !== seq.current) return
      setState({ key, events: r.events, status: r.status }); setFailed(false)
    }, () => { if (mine === seq.current) setFailed(true) })
  }, [key])
  useEffect(() => {
    load()
    const onFocus = () => load(true)
    const offs = [window.yogurt.calendar.onChange(() => load()), window.yogurt.meetings.onChange(() => load())]
    window.addEventListener('focus', onFocus)
    return () => { seq.current++; offs.forEach(off => off()); window.removeEventListener('focus', onFocus) }
  }, [load])
  return { events: state?.events, status: state?.status, fresh: state?.key === key, failed, reload: () => load(true) }
}
