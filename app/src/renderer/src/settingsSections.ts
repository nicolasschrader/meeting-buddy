import { t } from '../../shared/i18n'
import { Plug, AudioLines, CalendarDays, Download, FileDown, FlaskConical, Info, Keyboard, LineAnalytics, LineBell, LineSettings, ListChecks, Mic, Palette, Sparkles, Trash2 } from './components/Icons'

export const sections = {
  general: { label: () => t('General'), icon: LineSettings },
  connections: { label: () => t('Connections'), icon: Plug },
  notifications: { label: () => t('Notifications'), icon: LineBell },
  recording: { label: () => t('Recording & notes'), icon: AudioLines },
  dictation: { label: () => t('Dictation'), icon: Mic },
  storage: { label: () => t('Storage & backup'), icon: Download },
  // things still being worked on, each a switch (shared/beta.ts)
  beta: { label: () => t('Beta'), icon: FlaskConical },
  appearance: { label: () => t('Appearance'), icon: Palette },
  shortcuts: { label: () => t('Shortcuts'), icon: Keyboard },
  calendar: { label: () => t('Calendars'), icon: CalendarDays },
  tasks: { label: () => t('Tasks'), icon: ListChecks },
  ai: { label: () => t('Models & AI'), icon: Sparkles },
  data: { label: () => t('Import & export'), icon: FileDown },
  analytics: { label: () => t('Analytics'), icon: LineAnalytics },
  trash: { label: () => t('Trash'), icon: Trash2 },
  about: { label: () => t('About'), icon: Info },
}

export const shownSections = (): (keyof typeof sections)[] => [
  'general', 'appearance', 'notifications', 'connections', 'shortcuts',
  'recording', 'dictation', 'ai', ...(window.yogurt.capabilities.calendar ? ['calendar' as const] : []), 'tasks', 'analytics', 'storage', 'data', 'trash', 'beta', 'about',
]

export function sectionFor(focus?: string) {
  if (focus === 'account' || focus === 'phone' || focus === 'import') return 'connections'
  // a deep link to connecting a calendar
  if (focus === 'calendar-link') return 'calendar'
  if (focus === 'recordings') return 'storage'
  if (focus === 'notes-model') return 'recording'
  return focus && Object.hasOwn(sections, focus) ? focus as keyof typeof sections : 'general'
}
