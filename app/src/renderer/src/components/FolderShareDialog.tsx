import { useEffect, useState } from 'react'
import type { Folder, TeamFolderMember, TeamRole } from '../../../shared/types'
import { result, useTeam, useTeamAction } from '../team'
import { Modal, ModalClose } from './Modal'

function Role({ value, label, change }: { value: TeamRole; label: string; change: (role: TeamRole) => void }) {
  return <select value={value} aria-label={label} onChange={e => change(e.target.value as TeamRole)}>
    <option value="admin">Admin</option><option value="editor">Editor</option><option value="viewer">Viewer</option>
  </select>
}

export function FolderShare({ folder }: { folder: Folder }) {
  const status = useTeam()
  const [open, setOpen] = useState(false)
  const enabled = status?.connected && status.server?.features.teamFolders
  useEffect(() => setOpen(false), [enabled, status?.orgId, folder.id])
  if (!enabled) return null
  return <>
    <button className="workspace-button" aria-haspopup="dialog" disabled={!status.orgId} onClick={() => setOpen(true)}>{folder.isShared ? 'Members' : 'Share'}</button>
    {open && <FolderShareDialog folder={folder} audio={!!status.server?.features.audioStorage} close={() => setOpen(false)} />}
  </>
}

function FolderShareDialog({ folder, audio, close }: { folder: Folder; audio: boolean; close: () => void }) {
  const api = window.yogurt.team
  const [members, setMembers] = useState<TeamFolderMember[]>([])
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<TeamRole>('viewer')
  const { busy, error, run } = useTeamAction()
  const load = async () => setMembers(await result(api.listFolderMembers(folder.id)))
  useEffect(() => { if (folder.isShared) void run(load) }, [folder.isShared, folder.id])
  function save(options: Parameters<typeof api.setFolderSharing>[1]) {
    void run(async () => {
      await result(api.setFolderSharing(folder.id, options))
      if (options.isShared) await api.syncNow()
      window.dispatchEvent(new Event('team-folder-changed'))
    })
  }
  return <Modal title={folder.name} description="Sharing and members" onCancel={close} busy={busy}>
    <fieldset className="team-card" disabled={busy}>
      <label><input data-dialog-focus type="checkbox" checked={!!folder.isShared} onChange={e => save(e.target.checked ? { isShared: true } : { isShared: false, audioSyncEnabled: false })} />Shared with team</label>
      {folder.isShared && <>
        {audio && <label><input type="checkbox" checked={!!folder.audioSyncEnabled} onChange={e => save({ audioSyncEnabled: e.target.checked, audioRetentionDays: 30 })} />Sync audio (30-day retention)</label>}
        <form className="team-line team-divider" onSubmit={e => {
          e.preventDefault()
          void run(async () => { await result(api.addFolderMember(folder.id, email.trim(), role)); setEmail(''); await load() })
        }}>
          <input type="email" placeholder="Email address" aria-label="Member email" required value={email} onChange={e => setEmail(e.target.value)} />
          <Role value={role} label="New member role" change={setRole} /><button>Add</button>
        </form>
        {members.map(member => {
          const label = member.email || member.name || member.userId
          return <div key={member.userId} className="team-line"><span>{label}</span>
            <Role label={'Role for ' + label} value={member.role} change={next => void run(async () => {
              await result(api.updateFolderMemberRole(folder.id, member.userId, next)); await load()
            })} />
            <button onClick={() => void run(async () => { await result(api.removeFolderMember(folder.id, member.userId)); await load() })}>Remove</button>
          </div>
        })}
      </>}
      {error && <span role="alert">{error}</span>}
      <ModalClose className="workspace-button">Done</ModalClose>
    </fieldset>
  </Modal>
}
