import { ipcMain } from 'electron'
import { isId } from '../ipcArgs'
import type { Contacts } from './index'

/** The window's Contacts and CRM settings; every argument checked here. The token comes in and never goes back out */
export function hookContacts(contacts: Contacts) {
  ipcMain.handle('contacts:status', () => contacts.status())
  ipcMain.handle('contacts:sync-mac', () => contacts.syncMacContacts())
  ipcMain.handle('contacts:configure-crm', (_e, provider: unknown, token: unknown) => {
    if ((provider !== 'hubspot' && provider !== 'attio') || typeof token !== 'string' || token.length > 4096) return { ok: false, error: 'Paste an access token.' }
    return contacts.configureCrm(provider, token)
  })
  ipcMain.handle('contacts:sync-crm', () => contacts.syncCrm())
  ipcMain.handle('contacts:disconnect-crm', () => contacts.disconnectCrm())
  ipcMain.handle('contacts:push-meeting', (_e, id: unknown) => (isId(id) ? contacts.pushMeetingToCrm(id) : { ok: false, error: 'No such meeting.' }))
}
