import { useEffect, useState } from 'react'
import { LIVE_CHAT_TEXT_MAX, type LiveChatError, type LiveChatFile, type LiveChatMessage, type LiveChatRoom, type LiveChatSaved, type LiveChatSavedMeeting } from '../../../shared/liveChat'
import { t } from '../../../shared/i18n'
import { Download, Lock } from '../components/Icons'
import { api } from './context'
import { useRun } from './actions'

function Attachment({ file }: { file: LiveChatFile }) {
  const [preview, show] = useState<string>()
  const run = useRun()
  return <div className="lc-file">
    {preview && <img alt={file.name} src={preview} onError={() => show(undefined)} />}
    {file.image && !/heic|heif/i.test(file.mime) && !preview && <button onClick={async () => show(await run(api().image(file.id)))}>{t('Open')}</button>}
    <button onClick={() => void run(api().saveFile(file.id))}><Download />{file.name} · {Math.ceil(file.size / 1024)} KB</button>
  </div>
}
export function Files({ files }: { files: LiveChatFile[] }) {
  return files.map(file => <Attachment key={file.id} file={file} />)
}

type Fields = { text: string; person: string; day: string }
function fields(item?: LiveChatSaved, message?: LiveChatMessage): Fields {
  return {
    text: item?.text ?? message?.text ?? '',
    person: item?.assignee?.id ?? '',
    day: item?.dueAt != null ? new Date(item.dueAt).toLocaleDateString('sv-SE') : '',
  }
}
function denied(error: LiveChatError) {
  return ['removed', 'not_found', 'no_room', 'shielded', 'disabled', 'not_connected'].includes(error)
}
function begin(item: LiveChatSaved, previous?: Fields) {
  const values = fields(item)
  return { ...values, previous, original: values, version: item.version, assignee: item.assignee, busy: false, conflict: false }
}
type Draft = ReturnType<typeof begin>

// Archive pages remount on each invalidation, including while a save is in flight.
function useDrafts() {
  const [entries, set] = useState(new Map<string, Draft>())
  function replace(id: string, previous: Draft | undefined, next?: Draft) {
    set(current => {
      if (current.get(id) !== previous) return current
      const copy = new Map(current)
      if (next) copy.set(id, next)
      else copy.delete(id)
      return copy
    })
  }
  function retain(items: LiveChatSaved[]) {
    const ids = new Set(items.map(item => item.id))
    set(current => new Map([...current].filter(([id]) => ids.has(id))))
  }
  return { entries, replace, retain }
}
type Drafts = ReturnType<typeof useDrafts>

export function Editor({ room, item, message, task, close, drafts }: {
  drafts?: Drafts
  room?: LiveChatRoom; item?: LiveChatSaved; message?: LiveChatMessage; task: boolean; close: () => void
}) {
  const [local, setLocal] = useState(() => fields(item, message))
  const [saving, wait] = useState(false)
  const draft = item && drafts?.entries.get(item.id)
  const { text, person, day } = draft ?? local
  const busy = draft?.busy ?? saving
  const original = draft?.original
  const dueAt = day ? new Date(day + 'T12:00:00').getTime() : undefined
  const patch = {
    ...(original && text.trim() !== original.text.trim() ? { text: text.trim() } : {}),
    ...(task && original && person !== original.person ? { assigneeId: person || null } : {}),
    ...(task && original && day !== original.day ? { dueAt: dueAt ?? null } : {}),
  }
  const conflict = item && draft && (draft.conflict || item.version !== draft.version)
  const disabled = !!conflict || busy || !text.trim() || !!item && !Object.keys(patch).length
  function change(values: Partial<Fields>) {
    if (item && draft) drafts?.replace(item.id, draft, { ...draft, ...values })
    else setLocal({ ...local, ...values })
  }
  const run = useRun()
  async function submit() {
    if (disabled) return
    if (item && draft && drafts) {
      const pending = { ...draft, busy: true }
      drafts.replace(item.id, draft, pending)
      let retry: Draft | undefined = draft
      const result = await run(api().updateSaved(item.id, { baseVersion: draft.version, ...patch }), error => {
        if (denied(error)) retry = undefined
        if (error !== 'conflict') return false
        retry = { ...draft, conflict: true }
        return true
      })
      drafts.replace(item.id, pending, result ? undefined : retry)
      return
    }
    wait(true)
    const base = { text: text.trim(), messageId: message?.id }
    const result = await run(task ? api().addTask({ ...base, assigneeId: person || undefined, dueAt }) : api().addNote(base))
    wait(false)
    if (result) close()
  }
  return <form className="lc-item" onSubmit={e => { e.preventDefault(); void submit() }}>
    {item && draft && conflict && <div className="lc-strip lc-conflict" role="alert">
      <strong>{t('Someone else made a change. Check the latest version.')}</strong>
      {item.version !== draft.version && <span className="lc-text" dir="auto">{item.text}</span>}
      {item.version !== draft.version && task && <span>{item.assignee?.name ?? '—'} · {item.dueAt == null ? '—' : new Date(item.dueAt).toLocaleDateString()}</span>}
      {item.version > draft.version && <button type="button" disabled={busy} onClick={() => {
        const name = room?.participants.find(p => p.id === person)?.name ?? (person && draft.assignee?.name) ?? ''
        drafts?.replace(item.id, draft, begin(item, { text, day, person: name }))
      }}>{t('Edit latest version')}</button>}
    </div>}
    {draft?.previous && <div className="lc-strip lc-conflict">
      <strong>{t('Your draft')}</strong>
      <span className="lc-text" dir="auto">{draft.previous.text}</span>
      {task && <span>{draft.previous.person || '—'} · {draft.previous.day || '—'}</span>}
    </div>}
    <textarea readOnly={busy} autoFocus aria-label={task ? t('Task') : t('Note')} maxLength={LIVE_CHAT_TEXT_MAX} value={text} onChange={e => change({ text: e.target.value })} />
    {task && <div className="lc-row">
      <select disabled={busy} aria-label={t('People')} value={person} onChange={e => change({ person: e.target.value })}>
        <option value="">—</option>
        {draft?.assignee && !room?.participants.some(p => p.id === draft.assignee?.id) && <option value={draft.assignee.id}>{draft.assignee.name}</option>}
        {room?.participants.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <input disabled={busy} type="date" aria-label={t('Due date')} value={day} onChange={e => change({ day: e.target.value })} />
    </div>}
    <button className="lc-primary" disabled={disabled}>{t('Save')}</button>
    <button type="button" disabled={busy} onClick={close}>{t('Cancel')}</button>
  </form>
}

export function Saved({ items, room, drafts: archive }: { drafts?: Drafts; items: LiveChatSaved[]; room?: LiveChatRoom }) {
  const live = useDrafts()
  const drafts = archive ?? live
  const [adding, add] = useState<'note' | 'task'>()
  const editing = items.find(item => drafts.entries.has(item.id))
  function edit(item?: LiveChatSaved, kind?: 'note' | 'task') {
    if (editing) drafts.replace(editing.id, drafts.entries.get(editing.id))
    if (item) drafts.replace(item.id, undefined, begin(item))
    add(kind)
  }
  useEffect(() => {
    if (!room) return
    for (const [id, draft] of live.entries) {
      if (!items.some(item => item.id === id)) live.replace(id, draft)
    }
  }, [room, items])
  const run = useRun()
  const writable = room?.phase !== 'frozen'
  return <>
    <p><Lock size={13} /> {t('Participants only. Excluded from AI, search, sharing and exports.')}</p>
    {room && writable && <div className="lc-row"><button onClick={() => edit(undefined, 'note')}>{t('Add note')}</button><button onClick={() => edit(undefined, 'task')}>{t('Add task')}</button></div>}
    {room && writable && adding && <Editor key={adding} room={room} task={adding === 'task'} close={() => edit(undefined)} />}
    {items.map(item => <article className="lc-item" key={item.id}>
      <small>{item.authorName} · {item.kind === 'pin' ? t('Pin') : item.kind === 'note' ? t('Note') : t('Task')}</small>
      {editing === item && writable ? <Editor drafts={drafts} item={item} task={item.kind === 'task'} room={room} close={() => edit(undefined)} /> : <>
        <label>{item.kind === 'task' && <input disabled={!writable} type="checkbox" checked={item.done} onChange={e => void run(api().setTaskDone(item.id, e.target.checked))} />} <span className="lc-text" dir="auto">{item.text}</span></label>
        <small>{item.assignee?.name} {item.dueAt && new Date(item.dueAt).toLocaleDateString()}</small>
        <Files files={item.files} />
        {writable && (item.kind === 'task' || item.kind === 'note' && item.mine) && <button onClick={() => edit(item)}>{t('Edit')}</button>}
        {writable && (item.mine || room?.host || item.kind === 'pin' && room?.messages.some(m => m.id === item.messageId && m.mine)) && <button onClick={() => void run(api().removeSaved(item.id))}>{t('Remove')}</button>}
      </>}
    </article>)}
    {!items.length && <small>{t('Nothing found')}</small>}
  </>
}

export function Archive({ id, version }: { id: string; version: number }) {
  // Invalidate all server data immediately. Only local edits survive a refresh.
  const drafts = useDrafts()
  return <ArchivePage key={version} id={id} drafts={drafts} />
}

function ArchivePage({ id, drafts }: { id: string; drafts: Drafts }) {
  const [list, setList] = useState<LiveChatSavedMeeting[]>()
  const [items, setItems] = useState<LiveChatSaved[]>()
  const run = useRun()
  useEffect(() => {
    let current = true
    function checkAccess(error: LiveChatError) {
      if (current && denied(error)) drafts.retain([])
      return false
    }
    if (id === '*') void run(api().savedMeetings(), checkAccess).then(result => {
      if (!current) return
      if (result) drafts.retain(result.flatMap(meeting => meeting.items))
      setList(result ?? [])
    })
    else void run(api().savedFor(id), checkAccess).then(result => {
      if (!current) return
      if (result) drafts.retain(result)
      setItems(result ?? [])
    })
    return () => { current = false }
  }, [id])
  return <div className="lc-scroll">
    {items ? <Saved drafts={drafts} items={items} /> : !list ? t('Loading…') : !list.length ? t('Nothing found') :
      list.map(meeting => <details key={meeting.roomId} open={meeting.items.some(item => drafts.entries.has(item.id))}>
        <summary>{meeting.title} · {new Date(meeting.startedAt).toLocaleDateString()}</summary>
        <Saved drafts={drafts} items={meeting.items} />
      </details>)}
  </div>
}
