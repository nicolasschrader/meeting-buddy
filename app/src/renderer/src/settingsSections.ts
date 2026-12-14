import { settingsSections } from '../../shared/routes'
import { t } from '../../shared/i18n'
import { AudioLines, Download, FlaskConical, LineBell, LineConnections, LineSettings, Mic } from './components/Icons'

export const sections = {
  general: { label: () => t('General'), icon: LineSettings },
  notifications: { label: () => t('Notifications'), icon: LineBell },
  recording: { label: () => t('Recording & notes'), icon: AudioLines },
  dictation: { label: () => t('Dictation'), icon: Mic },
  connections: { label: () => t('Agents & Connections'), icon: LineConnections },
  storage: { label: () => t('Storage & backup'), icon: Download },
  // things still being worked on, each a switch (shared/beta.ts)
  beta: { label: () => t('Beta'), icon: FlaskConical },
}

export function sectionFor(focus?: string) {
  if (focus === 'calendar') return 'connections'
  if (focus === 'recordings' || focus === 'import') return 'storage'
  if (focus === 'notes-model') return 'recording'
  return settingsSections.find(id => id === focus) ?? 'general'
}
