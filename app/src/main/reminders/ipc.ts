import { ipcMain } from 'electron'
import type { RemindersSync } from './index'

/** The window's Reminders settings; every argument checked here */
export function hookReminders(sync: RemindersSync) {
  ipcMain.handle('reminders:status', () => sync.status())
  ipcMain.handle('reminders:lists', () => sync.lists())
  ipcMain.handle('reminders:configure', (_e, raw: unknown) => {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    return sync.configure({ ...(typeof o.enabled === 'boolean' ? { enabled: o.enabled } : {}), ...(typeof o.listName === 'string' ? { listName: o.listName.slice(0, 200) } : {}) })
  })
  ipcMain.handle('reminders:sync-now', () => sync.syncNow())
}
