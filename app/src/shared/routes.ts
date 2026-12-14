export const settingsSections = ['general', 'notifications', 'recording', 'dictation', 'connections', 'storage', 'beta'] as const
export type SettingsSection = typeof settingsSections[number]
export const settingsRoute = (section: SettingsSection) => section === 'general' ? '/settings' : '/settings/' + section
export const isSettingsRoute = (route: string) => route === '/settings' || route.startsWith('/settings/')
/** Agents moved into Settings; its old address still opens it. */
export const canonicalRoute = (route: string) => route === '/agents' ? settingsRoute('connections') : route

/** The renderer can navigate only within this workspace. */
export const isAppRoute = (route: unknown): route is string => typeof route === 'string' &&
  (['', '/meetings', '/notes', '/people', '/today', '/upcoming', '/calendar', '/timeline', '/agents', '/search', '/chat', '/trash', '/settings', '/settings/import', '/settings/calendar', '/settings/recordings', '/settings/notes-model'].includes(route) || settingsSections.some(section => settingsRoute(section) === route) ||
    /^\/(?:note|chat|folder)\/[\w-]+$/.test(route) || /^\/person\/[\w.%~-]{1,400}$/.test(route))
