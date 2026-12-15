import { settingsSections } from '../../shared/routes'
import { t } from '../../shared/i18n'
import { AudioLines, CalendarDays, Download, FileDown, FlaskConical, Info, Keyboard, LineAnalytics, LineBell, LineConnections, LineSettings, ListChecks, Mic, Palette, Sparkles, Trash2 } from './components/Icons'

export const sections = {
  general: { label: () => t('General'), icon: LineSettings },
  notifications: { label: () => t('Notifications'), icon: LineBell },
  recording: { label: () => t('Recording & notes'), icon: AudioLines },
  dictation: { label: () => t('Dictation'), icon: Mic },
  connections: { label: () => t('Agents & Connections'), icon: LineConnections },
  storage: { label: () => t('Storage & backup'), icon: Download },
  // things still being worked on, each a switch (shared/beta.ts)
  beta: { label: () => t('Beta'), icon: FlaskConical },
  appearance: { label: () => t('Appearance'), icon: Palette },
  shortcuts: { label: () => t('Shortcuts'), icon: Keyboard },
  calendar: { label: () => t('Calendar'), icon: CalendarDays },
  tasks: { label: () => t('Tasks'), icon: ListChecks },
  ai: { label: () => t('AI'), icon: Sparkles },
  data: { label: () => t('Import & export'), icon: FileDown },
  analytics: { label: () => t('Analytics'), icon: LineAnalytics },
  trash: { label: () => t('Trash'), icon: Trash2 },
  about: { label: () => t('About'), icon: Info },
}

/** the sections this computer has: Calendar only where calendars can be read */
export const shownSections = () => settingsSections.filter(id => id !== 'calendar' || !!window.yogurt.capabilities.calendar)

export function sectionFor(focus?: string) {
  // a deep link to connecting a calendar
  if (focus === 'calendar-link') return 'calendar'
  if (focus === 'recordings' || focus === 'import') return 'storage'
  if (focus === 'notes-model') return 'recording'
  return settingsSections.find(id => id === focus) ?? 'general'
}
