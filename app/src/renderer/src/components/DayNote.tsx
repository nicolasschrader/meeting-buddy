import { useEffect, useMemo, useRef, useState } from 'react'
import { Editor } from './Editor'
import { NoteAutosave, registerAutosave } from '../noteAutosave'
import { t } from '../../../shared/i18n'
import type { NoteSaveResult } from '../../../shared/types'

/**
 * The day's own note under Today's list: anything written down for the day. Its row is made on the first keystroke,
 * so a day only looked at leaves nothing behind; a "- [ ]" line in it is a task due that day.
 */
export function DayNote({ dayKey }: { dayKey: string }) {
  /** undefined while reading; null: no note for this day yet */
  const [id, setId] = useState<string | null>()
  const [loaded, setLoaded] = useState<{ text: string; saved?: NoteSaveResult }>({ text: '' })
  useEffect(() => {
    let active = true
    setId(undefined); setLoaded({ text: '' })
    void window.yogurt.days.note(dayKey).then(async note => {
      if (!note) { if (active) setId(null); return }
      const v = await window.yogurt.notes.get(note.id)
      if (active) { setLoaded({ text: v.mine, saved: v.saves?.mine }); setId(note.id) }
    }, () => { if (active) setId(null) })
    return () => { active = false }
  }, [dayKey])

  const saver = useMemo(() => id ? new NoteAutosave(
    (edit) => window.yogurt.notes.setMine(id, edit.text, edit.revision),
    (edit) => window.yogurt.notes.flushSync(id, 'mine', edit.text, edit.revision),
  ) : undefined, [id])
  if (saver) saver.seed(loaded.text, loaded.saved)
  useEffect(() => {
    if (!saver || !id) return
    const off = registerAutosave(saver)
    // leaving the day lets go of it: its typed task lines are taken as they are
    return () => { off(); window.yogurt.notes.settleTasks(id) }
  }, [saver, id])
  /** typed before the row (and its saver) exists: the newest text, saved once the saver is there */
  const latest = useRef<string | null>(null)
  /** the day whose row is being made */
  const making = useRef<string | null>(null)
  useEffect(() => { latest.current = null; making.current = null }, [dayKey])
  useEffect(() => {
    if (saver && latest.current != null) saver.change(latest.current)
    latest.current = null; making.current = null
  }, [saver])
  /** what the editor holds: a view from the app with other words is someone else's change */
  const shown = useRef('')
  useEffect(() => { shown.current = loaded.text }, [loaded])
  const idNow = useRef(id)
  idNow.current = id
  /** the day's note, made meanwhile (an AI app added to it, or the first keystroke): what was typed goes under its text */
  const adopt = (noteId: string, mine: string) => {
    if (idNow.current) return
    // an empty one (made by the first keystroke): the editor keeps what it shows, still being typed
    if (mine.trim()) {
      const typed = latest.current
      const text = typed == null ? mine : `${mine.replace(/\s+$/, '')}\n\n${typed}`
      if (typed != null) latest.current = text
      setLoaded({ text })
    }
    idNow.current = noteId; setId(noteId)
  }
  // the editor keeps what is typed meanwhile: its Markdown is never handed back to it, so no keystroke is lost
  const change = (md: string) => {
    shown.current = md
    if (saver) { latest.current = null; saver.change(md); return }
    latest.current = md
    if (id !== null || making.current === dayKey) return
    const day = making.current = dayKey
    // no note made (or the call failed): the next keystroke asks again
    void window.yogurt.days.note(day, true).then(async note => {
      if (making.current !== day) return
      if (!note) { making.current = null; return }
      const v = await window.yogurt.notes.get(note.id)
      if (making.current === day) adopt(note.id, v.mine)
    }, () => { if (making.current === day) making.current = null })
  }
  // changed by the app while shown here (the phone, an AI app with nothing typed here since): shown again
  useEffect(() => window.yogurt.notes.onChange(v => {
    if (id === undefined) return
    if (id === null) { void window.yogurt.days.note(dayKey).then(note => { if (note?.id === v.meetingId) adopt(note.id, v.mine) }); return }
    if (v.meetingId !== id || v.mine === shown.current || saver?.status !== 'saved') return
    shown.current = v.mine
    setLoaded({ text: v.mine, saved: v.saves?.mine })
  }), [id, dayKey, saver])
  const blur = () => { if (saver && id) void saver.flush().then(saved => { if (saved) window.yogurt.notes.settleTasks(id) }) }

  return <section className="buddy-section buddy-day-note" aria-labelledby="today-day-note" data-testid="today-day-note">
    <div className="buddy-section-head"><h2 id="today-day-note">{t('Notes for the day')}</h2></div>
    {id !== undefined && <Editor key={dayKey} mentions testId="today-day-editor" label={t('Notes for the day')} taskScope={id ?? undefined} appendable className="buddy-day-prose"
      markdown={loaded.text} placeholder={t('Write anything for the day. Start a line with - [ ] to make it a task.')} onChange={change} onBlur={blur} />}
  </section>
}
