import { t } from '../../../../shared/i18n'
import type { AgendaEvent } from '../../../../shared/types'

type EventChange = { start: number; end: number; title?: string; location?: string }
type CalendarWriter = { updateEvent?(id: string, change: EventChange): Promise<{ ok: boolean; error?: string; reason?: string }> }

export function editableEvent(event: AgendaEvent) {
  return 'editable' in event && event.editable === true
}

export async function updateEvent(id: string, change: EventChange) {
  const calendar = window.yogurt.calendar as typeof window.yogurt.calendar & CalendarWriter
  if (!calendar.updateEvent) return { ok: false, error: undefined }
  const result: { ok: boolean; error?: string; reason?: string } = await calendar.updateEvent(id, change)
  if (result.reason === 'gone') return { ok: false, error: t('That meeting is no longer on your calendar.') }
  if (result.reason === 'read_only') return { ok: false, error: t('Read-only') }
  return result
}

export function moveEvent(event: AgendaEvent, start: number) {
  if (!editableEvent(event) || start === event.start) return
  return updateEvent(event.id, { start, end: start + (event.end - event.start) })
}
