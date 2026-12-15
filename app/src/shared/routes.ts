export const settingsSections = ['general', 'notifications', 'recording', 'dictation', 'connections', 'storage', 'beta',
  'appearance', 'shortcuts', 'calendar', 'tasks', 'ai', 'data', 'analytics', 'trash', 'about'] as const
export type SettingsSection = typeof settingsSections[number]
export const settingsRoute = (section: SettingsSection) => section === 'general' ? '/settings' : '/settings/' + section
export const isSettingsRoute = (route: string) => route === '/settings' || route.startsWith('/settings/')
/** Agents and the Trash moved into Settings; their old addresses still open them. */
export const canonicalRoute = (route: string) => route === '/agents' ? settingsRoute('connections') : route === '/trash' ? settingsRoute('trash') : route

/** The renderer can navigate only within this workspace. */
export const isAppRoute = (route: unknown): route is string => typeof route === 'string' &&
  (['', '/meetings', '/notes', '/favorites', '/people', '/today', '/upcoming', '/calendar', '/timeline', '/agents', '/search', '/chat', '/trash', '/settings', '/settings/import', '/settings/calendar-link', '/settings/recordings', '/settings/notes-model'].includes(route) || settingsSections.some(section => settingsRoute(section) === route) ||
    /^\/(?:note|chat|folder)\/[\w-]+$/.test(route) || /^\/person\/[\w.%~-]{1,400}$/.test(route))
