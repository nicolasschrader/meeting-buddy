import { t } from './i18n'
import { shortcutLabel } from './platform'

/**
 * Every shortcut the app teaches, written the Mac's way (⌘1, ⌃⌘T). App.tsx and the editor act on them, main/appMenu.ts
 * takes its accelerators here, and ⌘K and the shortcut list show them; off a Mac shared/platform.ts writes them with Ctrl.
 */
export type ShortcutGroup = 'go' | 'create' | 'general' | 'blocks' | 'edit' | 'window' | 'view'
export type Shortcut = {
  id: string; keys: string; group: ShortcutGroup; label: () => string
  /** the page ⌘1…⌘9 and ⌘, open */
  route?: string
  /** only while typing in a note: ⌘/ there is More blocks, elsewhere the shortcut list */
  editor?: true
  /** a Mac's only: elsewhere the same keys are taken (Ctrl+Shift+A is the agenda, Ctrl+Shift+R a reload) */
  macOnly?: true
  /** works from any app, only once turned on in Settings: never in the shortcut list */
  global?: true
}

export const SHORTCUTS: readonly Shortcut[] = [
  { id: 'today', keys: '⌘1', group: 'go', route: '/today', label: () => t('Today') },
  { id: 'upcoming', keys: '⌘2', group: 'go', route: '/upcoming', label: () => t('Upcoming') },
  { id: 'calendar', keys: '⌘3', group: 'go', route: '/calendar', label: () => t('Calendar') },
  { id: 'meetings', keys: '⌘4', group: 'go', route: '', label: () => t('Meetings') },
  { id: 'tasks', keys: '⌘5', group: 'go', route: '/timeline', label: () => t('Tasks') },
  { id: 'notes', keys: '⌘6', group: 'go', route: '/notes', label: () => t('Notes') },
  { id: 'analytics', keys: '⌘7', group: 'go', route: '/settings/analytics', label: () => t('Analytics') },
  { id: 'trash', keys: '⌘8', group: 'go', route: '/trash', label: () => t('Trash') },
  { id: 'people', keys: '⌘9', group: 'go', route: '/people', label: () => t('People') },
  { id: 'settings', keys: '⌘,', group: 'go', route: '/settings', label: () => t('Settings') },
  { id: 'ask', keys: '⇧⌘A', group: 'go', macOnly: true, label: () => t('Ask Buddy') },
  { id: 'ask-toggle', keys: '⌘J', group: 'go', label: () => t('Show or hide Ask Buddy') },
  { id: 'back', keys: '⌘[', group: 'go', label: () => t('Back') },
  { id: 'forward', keys: '⌘]', group: 'go', label: () => t('Forward') },
  { id: 'new-item', keys: '⌘N', group: 'create', label: () => t('New item on this page') },
  { id: 'new-task', keys: '⌃⌘T', group: 'create', label: () => t('New task') },
  { id: 'new-note', keys: '⌥⌘N', group: 'create', label: () => t('New note') },
  { id: 'record', keys: '⌃⌘R', group: 'create', macOnly: true, label: () => t('Start recording') },
  { id: 'search', keys: '⌘K', group: 'general', label: () => t('Search and commands') },
  { id: 'copy-notes', keys: '⇧⌘C', group: 'general', label: () => t('Copy notes') },
  { id: 'shortcuts', keys: '⌘/', group: 'general', label: () => t('Keyboard shortcuts') },
  { id: 'menu-panel', keys: '⌃⌥Space', group: 'general', global: true, label: () => t('Menu bar panel') },
  { id: 'block-task', keys: '⌥⌘1', group: 'blocks', editor: true, label: () => t('Task') },
  { id: 'block-meeting', keys: '⌥⌘2', group: 'blocks', editor: true, label: () => t('Meeting link') },
  { id: 'block-note', keys: '⌥⌘3', group: 'blocks', editor: true, label: () => t('Note link') },
  { id: 'block-heading', keys: '⌥⌘4', group: 'blocks', editor: true, label: () => t('Heading') },
  { id: 'block-list', keys: '⌥⌘5', group: 'blocks', editor: true, label: () => t('Bulleted list') },
  { id: 'block-table', keys: '⌥⌘6', group: 'blocks', editor: true, label: () => t('Table') },
  { id: 'block-quote', keys: '⌥⌘7', group: 'blocks', editor: true, label: () => t('Quote') },
  { id: 'more-blocks', keys: '⌘/', group: 'blocks', editor: true, label: () => t('More blocks') },
  { id: 'undo', keys: '⌘Z', group: 'edit', label: () => t('Undo') },
  { id: 'redo', keys: '⇧⌘Z', group: 'edit', label: () => t('Redo') },
  { id: 'cut', keys: '⌘X', group: 'edit', label: () => t('Cut') },
  { id: 'copy', keys: '⌘C', group: 'edit', label: () => t('Copy') },
  { id: 'paste', keys: '⌘V', group: 'edit', label: () => t('Paste') },
  { id: 'paste-plain', keys: '⌥⇧⌘V', group: 'edit', label: () => t('Paste and Match Style') },
  { id: 'select-all', keys: '⌘A', group: 'edit', label: () => t('Select All') },
  { id: 'bold', keys: '⌘B', group: 'edit', label: () => t('Bold') },
  { id: 'italic', keys: '⌘I', group: 'edit', label: () => t('Italic') },
  { id: 'formatting', keys: '⌥F10', group: 'edit', label: () => t('Text formatting') },
  { id: 'close', keys: '⌘W', group: 'window', label: () => t('Close Window') },
  { id: 'minimize', keys: '⌘M', group: 'window', label: () => t('Minimize') },
  { id: 'hide', keys: '⌘H', group: 'window', macOnly: true, label: () => t('Hide {app}', { app: 'Meeting Buddy' }) },
  { id: 'hide-others', keys: '⌥⌘H', group: 'window', macOnly: true, label: () => t('Hide Others') },
  { id: 'quit', keys: '⌘Q', group: 'window', label: () => t('Quit {app}', { app: 'Meeting Buddy' }) },
  { id: 'sidebar', keys: '⌃⌘S', group: 'view', label: () => t('Toggle Sidebar') },
  { id: 'agenda', keys: '⌃⌘A', group: 'view', label: () => t('Agenda') },
  { id: 'zoom-reset', keys: '⌘0', group: 'view', label: () => t('Actual Size') },
  { id: 'zoom-in', keys: '⌘+', group: 'view', label: () => t('Zoom In') },
  { id: 'zoom-out', keys: '⌘−', group: 'view', label: () => t('Zoom Out') },
  { id: 'fullscreen', keys: '⌃⌘F', group: 'view', label: () => t('Toggle Full Screen') },
]

/** the shortcuts this computer has */
export const shortcutsFor = (os: string) => SHORTCUTS.filter((s) => os === 'darwin' || !s.macOnly)
const byId = new Map(SHORTCUTS.map((s) => [s.id, s]))
/** a shortcut's keys the Mac's way (⌘8) */
export const macKeys = (id: string): string => byId.get(id)!.keys
/** a shortcut's keys as this computer writes them (Ctrl+8 off a Mac) */
export const shortcutKeys = (id: string, os: string): string => shortcutLabel(macKeys(id), os)

/** the key's place on the keyboard (KeyboardEvent.code), so a shortcut works with any layout */
const codeOf = (key: string): string | undefined =>
  /^[0-9]$/.test(key) ? `Digit${key}` : /^[A-Z]$/.test(key) ? `Key${key}` : ({ ',': 'Comma', '/': 'Slash', '[': 'BracketLeft', ']': 'BracketRight' } as Record<string, string>)[key]

type Keys = { code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; getModifierState?(key: string): boolean }
/** Exactly these keys and no others held: ⌥⌘1 is never ⌘1. Off a Mac ⌘ is Ctrl and ⌃⌘ is Ctrl+Shift, as the labels say. */
export function matchesShortcut(s: Shortcut, e: Keys, os: string): boolean {
  if (s.macOnly && os !== 'darwin') return false
  const key = s.keys.replace(/[⌃⇧⌥⌘]/g, '')
  if (e.code !== codeOf(key)) return false
  const cmd = s.keys.includes('⌘'), ctrl = s.keys.includes('⌃'), alt = s.keys.includes('⌥'), shift = s.keys.includes('⇧')
  if (os === 'darwin') return !!e.metaKey === cmd && !!e.ctrlKey === ctrl && !!e.altKey === alt && !!e.shiftKey === shift
  // AltGr reads as Ctrl+Alt: it types a letter (ń, {), never a shortcut
  if (e.getModifierState?.('AltGraph')) return false
  return !e.metaKey && !!e.ctrlKey === (cmd || ctrl) && !!e.altKey === alt && !!e.shiftKey === (shift || (cmd && ctrl))
}

/** the app's shortcut (not the editor's) these keys press, if any */
export const appShortcutOf = (e: Keys, os: string): Shortcut | undefined => SHORTCUTS.find((s) => !s.editor && matchesShortcut(s, e, os))

/** a shortcut as Electron's menu writes it: ⌃⌘S is Control+Command+S */
export const accelerator = (id: string): string => {
  const keys = byId.get(id)!.keys
  return [keys.includes('⌃') && 'Control', keys.includes('⌥') && 'Alt', keys.includes('⇧') && 'Shift', keys.includes('⌘') && 'Command', keys.replace(/[⌃⇧⌥⌘]/g, '')].filter(Boolean).join('+')
}
