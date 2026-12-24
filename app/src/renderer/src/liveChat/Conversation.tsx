import { useLayoutEffect, useRef, useState } from 'react'
import { LIVE_CHAT_TEXT_MAX, type LiveChatDraftFile, type LiveChatMessage, type LiveChatRoom } from '../../../shared/liveChat'
import { t } from '../../../shared/i18n'
import { initials } from '../../../shared/people'
import { ArrowUp, Bookmark, Ellipsis, Plus, X } from '../components/Icons'
import { api, clock } from './context'
import { reason, useRun } from './actions'
import { Editor, Files } from './Saved'

function Message({ m, room, reply }: { m: LiveChatMessage; room: LiveChatRoom; reply: () => void }) {
  const [menu, pick] = useState<'actions' | 'delete' | 'note' | 'task'>()
  const run = useRun()
  const writable = room.phase !== 'frozen'
  return <article className="lc-message" data-mentioned={m.mentionsMe}>
    <span className="lc-avatar" data-mine={m.mine}>{initials(m.author.name)}</span>
    <div>
      <div className="lc-row"><b>{m.author.name}</b><small>{clock(m.sentAt)}</small>{m.pinned && <Bookmark size={13} />}
        {m.mentionsMe && <b>@</b>}
        {writable && m.state === 'sent' && <button className="lc-end" aria-label={t('More')} aria-expanded={!!menu} onClick={() => pick(menu ? undefined : 'actions')}><Ellipsis /></button>}
      </div>
      {m.replyTo && <blockquote>{m.replyTo === 'hidden' ? t('Hidden for privacy') : m.replyTo.authorName + ' · ' + m.replyTo.excerpt}</blockquote>}
      <div className="lc-text" dir="auto">{m.text.split(/(https?:\/\/[^\s<>]+)/gi).map((part, i) => i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part)}</div>
      <Files files={m.files} />
      {m.reactions.map(r => <button key={r.emoji} title={r.names.join(', ')} aria-pressed={r.mine} disabled={!writable} onClick={() => void run(api().react(m.id, r.emoji))}>{r.emoji} {r.count}</button>)}
      {m.state === 'sending' && <small>{t('Sending…')}</small>}
      {m.state === 'failed' && <><small>{reason(m.error ?? 'failed')}</small>
        <button disabled={!writable} onClick={() => void run(api().retry(m.id))}>{t('Retry')}</button><button onClick={() => void run(api().discard(m.id))}>{t('Remove')}</button></>}
      {writable && menu === 'actions' && <div className="lc-actions">
        <div>{['👍','❤️','😂','🎉','😮','🙏'].map(emoji => <button key={emoji} onClick={() => { pick(undefined); void run(api().react(m.id, emoji)) }}>{emoji}</button>)}</div>
        <button onClick={() => { pick(undefined); reply() }}>{t('Reply')}</button>
        <button onClick={() => { pick(undefined); void run(api().pin(m.id, !m.pinned)) }}>{m.pinned ? t('Unpin') : t('Pin')}</button>
        <button onClick={() => pick('note')}>{t('Add note')}</button><button onClick={() => pick('task')}>{t('Add task')}</button>
        {(m.mine || room.host) && <button onClick={() => pick('delete')}>{t('Delete')}</button>}
      </div>}
      {writable && menu === 'delete' && <div className="lc-actions" role="alert">
        <p>{t('Notes, tasks and their files remain after you delete this message.')}</p>
        <button onClick={() => pick(undefined)}>{t('Cancel')}</button>
        <button onClick={() => void run(api().deleteMessage(m.id))}>{t('Delete')}</button>
      </div>}
      {writable && (menu === 'note' || menu === 'task') && <Editor room={room} message={m} task={menu === 'task'} close={() => pick(undefined)} />}
    </div>
  </article>
}

export function Conversation({ room, active }: { room: LiveChatRoom; active: boolean }) {
  const run = useRun()
  const input = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const near = useRef(true)
  const older = useRef<{ first: string; height: number } | null>(null)
  const [text, type] = useState('')
  const [reply, respond] = useState<string>()
  const [picker, pick] = useState(false)
  const [mentions, mention] = useState<string[]>([])
  const [files, update] = useState<LiveChatDraftFile[]>([])
  const tokens = useRef(new Set<string>())
  const [busy, wait] = useState(false)
  const live = useRef(false)
  const writable = room.phase !== 'frozen'
  const source = room.messages.find(m => m.id === reply)
  const last = room.messages.at(-1)
  useLayoutEffect(() => {
    live.current = true
    return () => {
      live.current = false
      for (const token of tokens.current) void api().dropFile(token)
      tokens.current.clear()
    }
  }, [])
  useLayoutEffect(() => {
    if (active && log.current && (near.current || last?.mine)) log.current.scrollTop = log.current.scrollHeight
  }, [last?.id, active])
  const first = room.messages[0]?.id
  useLayoutEffect(() => {
    if (older.current && log.current && first !== older.current.first) {
      log.current.scrollTop += log.current.scrollHeight - older.current.height
      older.current = null
    }
  }, [first])
  function add(incoming: LiveChatDraftFile[]) {
    for (const file of incoming) {
      if (!live.current || tokens.current.size >= 10) {
        void api().dropFile(file.token)
        if (live.current) void run(Promise.resolve({ ok: false, error: 'too_many_files' }))
      } else {
        tokens.current.add(file.token)
        update(old => [...old, file])
      }
    }
  }
  async function upload(batch: File[]) {
    if (!writable || busy) return
    wait(true)
    try {
      for (const file of batch) {
        if (file.size > 10485760 || tokens.current.size >= 10) {
          await run(Promise.resolve({ ok: false, error: 'file_too_large' }))
          break
        }
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (!live.current) break
        const draft = await run(api().addFile({ name: file.name, mime: file.type, bytes }))
        if (draft) add([draft])
      }
    } catch { await run(Promise.resolve({ ok: false, error: 'failed' })) }
    finally { wait(false) }
  }
  async function send() {
    if (!writable || busy || !text.trim() && !files.length) return
    wait(true)
    if (await run(api().send({ text, replyTo: source?.id, mentions: room.participants.filter(p => mentions.includes(p.id) && text.includes('@' + p.name)).map(p => p.id), files: [...tokens.current] }))) {
      tokens.current.clear()
      type(''); respond(undefined); mention([]); update([]); pick(false)
    }
    wait(false)
    input.current?.focus()
  }
  return <div className="lc-thread" onDrop={e => { e.preventDefault(); e.stopPropagation(); void upload([...e.dataTransfer.files]) }}
    onPaste={e => { if (e.clipboardData.files.length) { e.preventDefault(); e.stopPropagation(); void upload([...e.clipboardData.files]) } }}>
    <div className="lc-scroll" role="log" ref={log} onScroll={e => { const el = e.currentTarget; near.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}>
      {room.hasOlder && <button onClick={async () => {
        if (first && log.current) older.current = { first, height: log.current.scrollHeight }
        if (!await run(api().loadOlder())) older.current = null
      }}>{t('Earlier')}</button>}
      {!room.messages.length && <div className="lc-center"><small>{t('Participants only. Excluded from AI, search, sharing and exports.')}</small></div>}
      {room.messages.map(m => <Message key={m.id} room={room} m={m} reply={() => { respond(m.id); input.current?.focus() }} />)}
    </div>
    {writable && <section className="lc-compose">
      {source && <blockquote>{source.author.name} · {source.text.slice(0, 100)}<button aria-label={t('Cancel')} onClick={() => respond(undefined)}><X /></button></blockquote>}
      {files.map(f => <button key={f.token} disabled={busy} onClick={() => { tokens.current.delete(f.token); void api().dropFile(f.token); update(files.filter(x => x !== f)) }}>{f.name}<X /></button>)}
      {picker && room.participants.filter(p => !p.me).map(p => <button key={p.id} onClick={() => {
        const next = text.replace(/@$/, '') + '@' + p.name + ' '
        if (next.length <= LIVE_CHAT_TEXT_MAX) { type(next); mention([...new Set([...mentions, p.id])]) }
        pick(false); input.current?.focus()
      }}>@{p.name}</button>)}
      <textarea ref={input} rows={2} placeholder={t('Message')} aria-label={t('Message')} maxLength={LIVE_CHAT_TEXT_MAX} value={text} readOnly={busy}
        onChange={e => {
          const value = e.target.value
          type(value); pick(value.endsWith('@'))
          mention(mentions.filter(id => room.participants.some(p => p.id === id && value.includes('@' + p.name))))
        }}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }} />
      <div className="lc-row">
        <button disabled={busy} aria-label={t('Add file')} title={t('Add file')} onClick={async () => { wait(true); add(await run(api().pickFiles()) ?? []); wait(false) }}><Plus /></button>
        <button disabled={busy} aria-label={'@ ' + t('Participants')} aria-expanded={picker} onClick={() => pick(!picker)}>@</button>
        <button className="lc-primary lc-end" disabled={busy || !text.trim() && !files.length} aria-label={t('Send')} title={t('Send')} onClick={() => void send()}><ArrowUp /></button>
      </div>
    </section>}
  </div>
}
