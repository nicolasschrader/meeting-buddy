import { ipcMain } from 'electron'
import type { LocalApiStatus } from '../../shared/types'
import { loadSettings, updateSettings } from '../settings'
import { DEFAULT_LOCAL_API_PORT, localApiServer, newLocalApiToken, type LocalApiDeps } from './server'

/** Settings → Connections → Local API: the switches, the port and the token, kept in settings.json (the token sealed) */
export function hookLocalApi(d: Omit<LocalApiDeps, 'token' | 'allowWrites'> & { file: string; seal(plain: string): string; open(sealed: string): string }) {
  let token: string | undefined
  // made the first time it is needed, sealed with the system keychain; never logged
  const currentToken = () => {
    if (token) return token
    const sealed = loadSettings(d.file).localApiToken
    if (sealed) { try { token = d.open(sealed) } catch { token = undefined } }
    if (!token || !/^mb_[0-9a-f]{32}$/.test(token)) {
      token = newLocalApiToken()
      updateSettings(d.file, { localApiToken: d.seal(token) })
    }
    return token
  }
  const portOf = () => { const p = loadSettings(d.file).localApiPort; return typeof p === 'number' && Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : DEFAULT_LOCAL_API_PORT }
  const server = localApiServer({ ...d, token: currentToken, allowWrites: () => !!loadSettings(d.file).localApiWrites })
  const apply = () => server.apply({ enabled: !!loadSettings(d.file).localApi, port: portOf() })
  const status = (): LocalApiStatus => {
    const s = loadSettings(d.file)
    const port = portOf()
    const state = server.state()
    return { enabled: !!s.localApi, allowWrites: !!s.localApiWrites, port, baseUrl: `http://127.0.0.1:${port}`, token: currentToken(), running: state.running,
      ...(state.error ? { error: state.error } : {}) }
  }

  ipcMain.handle('local-api:status', status)
  ipcMain.handle('local-api:set', async (_e, on: unknown) => {
    if (typeof on === 'boolean') { updateSettings(d.file, { localApi: on || undefined }); await apply() }
    return status()
  })
  ipcMain.handle('local-api:set-writes', (_e, on: unknown) => {
    if (typeof on === 'boolean') updateSettings(d.file, { localApiWrites: on || undefined })
    return status()
  })
  ipcMain.handle('local-api:set-port', async (_e, port: unknown) => {
    if (typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535) {
      updateSettings(d.file, { localApiPort: port === DEFAULT_LOCAL_API_PORT ? undefined : port })
      await apply()
    }
    return status()
  })
  // the old token stops working at once: the next request is checked against the new one
  ipcMain.handle('local-api:regenerate-token', () => {
    token = newLocalApiToken()
    updateSettings(d.file, { localApiToken: d.seal(token) })
    return status()
  })
  void apply()
  return { close: () => server.close() }
}
