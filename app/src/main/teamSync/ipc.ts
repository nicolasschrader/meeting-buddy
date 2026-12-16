import { ipcMain } from 'electron'
import type { TeamRole, TeamScope } from '../../shared/types'
import { isId, text } from '../ipcArgs'
import type { TeamSync } from './engine'
import { leaseKey } from './leases'

const ROLES: readonly TeamRole[] = ['admin', 'editor', 'viewer']
const SCOPES: readonly TeamScope[] = ['meetings:read', 'meetings:write', 'tasks:read', 'tasks:write', 'time:read']
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
/** a server's id for a user, folder, org, task or token: what the server makes (UUIDs, better-auth ids, hex) */
const serverId = (x: unknown): x is string => typeof x === 'string' && /^[\w.:-]{1,200}$/.test(x)
const role = (x: unknown): TeamRole | undefined => (ROLES as readonly unknown[]).includes(x) ? x as TeamRole : undefined
const bad = { ok: false as const, error: 'invalid_arguments' }

/**
 * window.yogurt.team: every argument checked before it reaches the engine (a page can't make main throw). The
 * session token comes in once (connectWithToken) and never goes back out; a new PAT's secret is in createToken's
 * answer only.
 */
export function hookTeamSync(team: TeamSync) {
  ipcMain.handle('team:status', () => team.status())
  ipcMain.handle('team:probe-server', (_e, url: unknown) => typeof url === 'string' && url.length <= 500 ? team.probeServer(url) : bad)
  ipcMain.handle('team:connect-pkce', (_e, raw: unknown) => {
    const o = obj(raw), serverUrl = text(o.serverUrl, 500), provider = o.provider === undefined ? undefined : text(o.provider, 50)
    if (!serverUrl || (o.provider !== undefined && !provider)) return team.status()
    return team.connectPkce({ serverUrl, ...(provider ? { provider } : {}) })
  })
  ipcMain.handle('team:connect-token', (_e, raw: unknown) => {
    const o = obj(raw), serverUrl = text(o.serverUrl, 500), token = typeof o.token === 'string' && o.token.length <= 4000 ? o.token.trim() : ''
    if (!serverUrl || !token || (o.orgId !== undefined && !serverId(o.orgId))) return team.status()
    return team.connectWithToken({ serverUrl, token, ...(typeof o.orgId === 'string' ? { orgId: o.orgId } : {}) })
  })
  ipcMain.handle('team:disconnect', () => team.disconnect())
  ipcMain.handle('team:select-org', (_e, orgId: unknown) => serverId(orgId) ? team.selectOrg(orgId) : team.status())
  ipcMain.handle('team:create-org', (_e, raw: unknown) => {
    const o = obj(raw), name = text(o.name, 200)?.trim(), slug = typeof o.slug === 'string' && /^[a-z0-9][a-z0-9-]{1,62}$/.test(o.slug) ? o.slug : undefined
    return name && slug ? team.createOrg({ name, slug }) : team.status()
  })
  ipcMain.handle('team:sync-now', () => team.syncNow())
  ipcMain.handle('team:list-folders', () => team.listFolders())
  ipcMain.handle('team:set-folder-sharing', (_e, folderId: unknown, raw: unknown) => {
    const o = obj(raw)
    const days = o.audioRetentionDays
    if (!serverId(folderId) || (o.isShared !== undefined && typeof o.isShared !== 'boolean') || (o.audioSyncEnabled !== undefined && typeof o.audioSyncEnabled !== 'boolean')
      || (days !== undefined && !(Number.isInteger(days) && Number(days) >= 1 && Number(days) <= 3650))) return bad
    return team.setFolderSharing(folderId, { ...(typeof o.isShared === 'boolean' ? { isShared: o.isShared } : {}),
      ...(typeof o.audioSyncEnabled === 'boolean' ? { audioSyncEnabled: o.audioSyncEnabled } : {}), ...(days !== undefined ? { audioRetentionDays: Number(days) } : {}) })
  })
  ipcMain.handle('team:list-folder-members', (_e, folderId: unknown) => serverId(folderId) ? team.listFolderMembers(folderId) : bad)
  ipcMain.handle('team:add-folder-member', (_e, folderId: unknown, email: unknown, r: unknown) => {
    const address = typeof email === 'string' && /^[^\s@]{1,200}@[^\s@]{1,200}$/.test(email.trim()) ? email.trim().toLowerCase() : undefined
    return serverId(folderId) && address && role(r) ? team.addFolderMember(folderId, address, role(r)!) : bad
  })
  ipcMain.handle('team:update-folder-member-role', (_e, folderId: unknown, userId: unknown, r: unknown) =>
    serverId(folderId) && serverId(userId) && role(r) ? team.updateFolderMemberRole(folderId, userId, role(r)!) : bad)
  ipcMain.handle('team:remove-folder-member', (_e, folderId: unknown, userId: unknown) => serverId(folderId) && serverId(userId) ? team.removeFolderMember(folderId, userId) : bad)
  ipcMain.handle('team:set-meeting-visibility', (_e, meetingId: unknown, v: unknown) =>
    isId(meetingId) && (v === 'private' || v === 'shared') ? team.setMeetingVisibility(meetingId, v) : bad)
  ipcMain.handle('team:active-leases', () => team.activeLeases())
  ipcMain.handle('team:acquire-lease', (_e, raw: unknown) => {
    const o = obj(raw), key = leaseKey(o)
    if (!key || (o.meetingId !== undefined && !isId(o.meetingId))) return bad
    return team.acquireLease({ ...key, ...(typeof o.meetingId === 'string' ? { meetingId: o.meetingId } : {}) })
  })
  ipcMain.handle('team:release-lease', (_e, raw: unknown) => { const key = leaseKey(obj(raw)); return key ? team.releaseLease(key) : bad })
  ipcMain.handle('team:decide-task-assignment', (_e, taskId: unknown, decision: unknown) =>
    serverId(taskId) && (decision === 'accept' || decision === 'decline') ? team.decideTaskAssignment(taskId, decision) : bad)
  ipcMain.handle('team:list-tokens', () => team.listTokens())
  ipcMain.handle('team:create-token', (_e, raw: unknown) => {
    const o = obj(raw), name = text(o.name, 100)?.trim()
    const scopes = Array.isArray(o.scopes) && o.scopes.length && o.scopes.length <= SCOPES.length && o.scopes.every((s) => (SCOPES as readonly unknown[]).includes(s)) ? [...new Set(o.scopes as TeamScope[])] : undefined
    const days = o.expiresInDays
    if (!name || !scopes || (days !== undefined && !(Number.isInteger(days) && Number(days) >= 1 && Number(days) <= 365))) return bad
    return team.createToken({ name, scopes, ...(days !== undefined ? { expiresInDays: Number(days) } : {}) })
  })
  ipcMain.handle('team:revoke-token', (_e, tokenId: unknown) => serverId(tokenId) ? team.revokeToken(tokenId) : bad)
  ipcMain.handle('team:upload-meeting-audio', (_e, meetingId: unknown) => isId(meetingId) ? team.uploadMeetingAudio(meetingId) : bad)
}
