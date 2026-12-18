import { SettingsToggle } from './SettingsToggle'
import { useEffect, useState } from 'react'
import type { TeamScope, TeamServerInfo, TeamStatus, TeamToken } from '../../../shared/types'
import { publishStatus, result, useTeam, useTeamAction } from '../team'

function Features({ server }: { server: TeamServerInfo }) {
  const features = { 'Team Folders': server.features.teamFolders, 'Recording Leases': server.features.recordingLeases,
    'Audio Storage': server.features.audioStorage, 'Agent API': server.features.agentApi }
  return <div className="team-line" role="status">{Object.entries(features).map(([label, enabled]) =>
    <span key={label} className="team-pill" data-on={enabled}>{enabled ? '✓ ' : '– '}{label}</span>)}</div>
}

export function TeamServerSettings() {
  const status = useTeam()
  const api = window.yogurt.team
  const [url, setUrl] = useState('')
  const [info, setInfo] = useState<TeamServerInfo>()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const { busy, error, run } = useTeamAction()
  const serverUrl = url.trim()
  const change = (request: () => Promise<TeamStatus>) => run(async () => publishStatus(await request()))
  if (!api) return null
  return <>
    <h2 className="settings-section-heading" data-settings-keywords="Team Server">Team &amp; Server</h2>
    <fieldset className="settings-group team-card" disabled={busy || status?.signingIn}>
      {status?.connected ? <>
        <div className="team-line"><strong>{status.user?.email}</strong><span>{status.serverUrl}</span></div>
        {status.server && <Features server={status.server} />}
        <label>Organization<select value={status.orgId ?? ''} onChange={e => void change(() => api.selectOrg(e.target.value))}>
          <option value="" disabled>Choose an organization</option>
          {status.orgs.map(org => <option key={org.id} value={org.id}>{org.name}</option>)}
        </select></label>
        <details><summary>New organization</summary>
          <form className="team-line" onSubmit={e => { e.preventDefault(); void run(async () => {
            const next = await api.createOrg({ name: name.trim(), slug })
            publishStatus(next)
            if (!next.error) { setName(''); setSlug('') }
          }) }}>
            <input required maxLength={200} placeholder="Name" aria-label="Organization name" value={name} onChange={e => setName(e.target.value)} />
            <input required minLength={2} maxLength={63} pattern="[a-z0-9]+(\x2d[a-z0-9]+)*" placeholder="my-team" aria-label="Organization slug" value={slug} onChange={e => setSlug(e.target.value)} />
            <button disabled={!name.trim()}>Create</button>
          </form>
        </details>
        <div className="team-line">
          {status.orgId && <><span role="status">{status.syncing ? 'Syncing…' : status.lastSyncedAt ? 'Last sync ' + new Date(status.lastSyncedAt).toLocaleString() : 'No sync yet'} · {status.pending} pending{status.quarantined ? ' · ' + status.quarantined + ' refused' : ''}</span>
          <button disabled={status.syncing} onClick={() => void change(() => api.syncNow())}>Sync now</button></>}
          <button onClick={() => void change(() => api.disconnect())}>Disconnect</button>
        </div>
      </> : <>
        <label>Server URL<input type="url" maxLength={500} placeholder="https://sync.meetingbuddy.app" value={url} onChange={e => { setUrl(e.target.value); setInfo(undefined) }} /></label>
        <div className="team-line">
          <button disabled={!serverUrl} onClick={() => void run(async () => { setInfo(undefined); setInfo(await result(api.probeServer(serverUrl))) })}>Check server</button>
          {info?.auth?.pkce !== false && <button className="team-primary" disabled={!serverUrl} onClick={() => void change(() => api.connectPkce({ serverUrl }))}>{status?.signingIn ? 'Signing in…' : 'Sign in with OAuth'}</button>}
        </div>
        {info && <Features server={info} />}
        <details><summary>Connect with token</summary>
          <form className="team-line" onSubmit={e => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            e.currentTarget.reset()
            void change(() => api.connectWithToken({ serverUrl, token: String(data.get('token')).trim(), orgId: String(data.get('org')).trim() || undefined }))
          }}>
            <input name="token" required type="password" autoComplete="off" placeholder="Access token" aria-label="Access token" />
            <input name="org" placeholder="Organization ID (optional)" aria-label="Organization ID" />
            <button disabled={!serverUrl}>Connect</button>
          </form>
        </details>
      </>}
      {(error || status?.error) && <span role="alert">{error || status?.error?.replaceAll('_', ' ')}</span>}
    </fieldset>
    {status?.connected && status.orgId && status.server?.features.agentApi && <Tokens key={status.orgId} />}
  </>
}

const scopes: TeamScope[] = ['meetings:read', 'meetings:write', 'tasks:read', 'tasks:write', 'time:read']
function Tokens() {
  const api = window.yogurt.team
  const [tokens, setTokens] = useState<TeamToken[]>([])
  const [secret, setSecret] = useState('')
  const [copied, setCopied] = useState(false)
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<TeamScope[]>([])
  const { busy, error, run } = useTeamAction()
  useEffect(() => { void run(async () => setTokens(await result(api.listTokens()))) }, [api])
  return <>
    <h2 className="settings-section-heading" data-settings-keywords="Agent Tokens">Agent Access Tokens</h2>
    <fieldset className="settings-group team-card" disabled={busy}>
      {secret ? <>
        <strong>Copy this token now. It won’t be shown again.</strong>
        <div className="team-line"><input readOnly aria-label="New token" value={secret} onFocus={e => e.target.select()} />
          <button onClick={() => void run(async () => { await navigator.clipboard.writeText(secret); setCopied(true) })}>{copied ? 'Copied' : 'Copy'}</button>
          <button onClick={() => setSecret('')}>Done</button></div>
      </> : <>
        <label>Token name<input placeholder="Hermes" value={name} onChange={e => setName(e.target.value)} /></label>
        <div className="team-line">{scopes.map(scope => <label key={scope}><SettingsToggle type="button" className="settings-toggle" role="switch" aria-label={scope} aria-checked={selected.includes(scope)}
          onClick={() => setSelected(!selected.includes(scope) ? [...selected, scope] : selected.filter(s => s !== scope))}><span className="settings-toggle-knob" /></SettingsToggle>{scope}</label>)}</div>
        <button className="team-primary" disabled={!name.trim() || !selected.length} onClick={() => void run(async () => {
          const created = await result(api.createToken({ name: name.trim(), scopes: selected }))
          setTokens([created.pat, ...tokens]); setSecret(created.token); setCopied(false); setName(''); setSelected([])
        })}>Create token</button>
      </>}
      {tokens.filter(token => !token.revokedAt && (!token.expiresAt || Date.parse(token.expiresAt) > Date.now())).map(token =>
        <div className="team-line team-divider" key={token.id}><strong>{token.name}</strong><span>{token.scopes.join(', ')}</span>
          <button onClick={() => void run(async () => {
            await result(api.revokeToken(token.id)); setTokens(tokens.filter(t => t.id !== token.id))
            if (secret && tokens[0] === token) setSecret('')
          })}>Revoke</button></div>)}
      {error && <span role="alert">{error}</span>}
    </fieldset>
  </>
}
