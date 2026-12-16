import { ipcMain } from 'electron'
import type { GoogleCalendar } from './index'

/** The window's Google Calendar settings (window.yogurt.googleCalendar); tokens and the client secret never come back */
export function hookGoogleCalendar(google: GoogleCalendar) {
  ipcMain.handle('google-calendar:status', () => google.status())
  ipcMain.handle('google-calendar:configure', (_e, raw: unknown) => {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    if (typeof o.clientId !== 'string' || o.clientId.length > 300 || (o.clientSecret !== undefined && (typeof o.clientSecret !== 'string' || o.clientSecret.length > 300))) return google.status()
    return google.configure({ clientId: o.clientId, ...(typeof o.clientSecret === 'string' ? { clientSecret: o.clientSecret } : {}) })
  })
  ipcMain.handle('google-calendar:connect', (_e, raw?: unknown) => {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    return google.connect({ write: o.write === true })
  })
  ipcMain.handle('google-calendar:disconnect', () => google.disconnect())
  ipcMain.handle('google-calendar:sync-now', () => google.syncNow())
}
