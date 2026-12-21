import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RoomControl, RoomRow, RoomSnapshot } from '../../lynx/src/data/index.js'
import { splitUserMessage } from '../../lynx/src/ui/store.js'
import { newId, type BridgeClient, type Session } from './api.js'
import type { Destination } from './Chat.js'
import { Message } from './Transcript.js'
import { Icon, SidebarButton } from './Controls.js'
import { scopedKey, readScoped, writeScoped } from './storage.js'
import { useTranscriptScroll } from './useTranscriptScroll.js'
import { isApproval, mergeRoomRows, roomApproval, rowKey } from '../../lynx/src/data/rooms.js'

interface Props {
  destination: Destination
  session: Session
  client: BridgeClient
  onMenu: () => void
  tools: React.ReactNode
}

const Entry = memo(function Entry({ row, session }: { row: RoomRow; session: Session }) {
  if (row.role !== 'user' && row.role !== 'assistant') return null
  const name = row.speaker?.displayName || row.speaker?.handle || row.speaker?.profile
  const body = row.role === 'user' ? splitUserMessage(row.content ?? '') : { text: row.content ?? '' }
  return <Message session={session} room speaker={name || 'Member'} row={{ id: rowKey(row), kind: 'message', role: row.role, ...body }} />
})

function RoomAction({ row, disabled, send }: {
  row: RoomRow; disabled: boolean; send: (control: RoomControl) => Promise<boolean>
}) {
  const [answered, setAnswered] = useState('')
  if (isApproval(row)) {
    const approval = roomApproval(row)
    if (!approval) return <p className="notice">This approval request could not be read.</p>
    const { target, choices, question, detail } = approval
    const identity = JSON.stringify(target)
    return <section className="prompt-card">
      <p>{row.speaker?.displayName || target.memberId} · {question}</p>
      {detail && <code className="cmd">{detail}</code>}
      {answered === identity ? <p>Answered</p> : <div className="prompt-actions">
        {choices.map(([choice, label]) => <button key={choice} disabled={disabled} onClick={async () => {
          if (await send({ action: 'approve', ...target, choice })) setAnswered(identity)
        }}>{label}</button>)}
      </div>}
    </section>
  }
  const taskId = row.retry?.taskId
  const discussionEventId = row.continueDiscussion?.discussionEventId
  return <div className="notice">
    {row.detail ? <details><summary>{row.summary || 'Room update'}</summary>{row.detail}</details> : row.summary}
    {taskId && <button className="export-btn" disabled={disabled} onClick={() =>
      void send({ action: 'retry', taskId, memberId: row.retry?.memberId })}>Retry</button>}
    {discussionEventId && <button className="export-btn" disabled={disabled || answered === discussionEventId}
      onClick={async () => {
        if (await send({ action: 'continue', discussionEventId })) setAnswered(discussionEventId)
      }}>{answered === discussionEventId ? 'Continued' : 'Continue discussion'}</button>}
  </div>
}

export default function Room({ destination, session, client, onMenu, tools }: Props) {
  const id = destination.id.slice(5)
  const draftKey = scopedKey(session.baseUrl, 'draft', destination.id)
  const [draft, setDraft] = useState(() => readScoped(draftKey))
  const [meta, setMeta] = useState<RoomSnapshot>()
  const [rows, setRows] = useState<RoomRow[]>([])
  const [older, setOlder] = useState<number>()
  const [paging, setPaging] = useState(false)
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const scroll = useTranscriptScroll(rows)
  const anchor = useRef<{ el: Element; y: number } | null>(null)
  const refresh = useRef<() => void>(undefined)
  const check = (snapshot: RoomSnapshot) => {
    if (snapshot.offlineFallback || (snapshot.room.roomId || snapshot.room.id) !== id) throw new Error()
    return snapshot
  }

  useEffect(() => {
    let current = true
    let cursor: number | undefined
    let actions = ''
    let timer: ReturnType<typeof setTimeout>
    let reading = false
    let queued = false
    async function poll(force = false) {
      if (!current) return
      if (reading) { queued = true; return }
      clearTimeout(timer)
      reading = true
      try {
        if (cursor !== undefined && !force) {
          const status = check(await client.openRoom(id, { statusOnly: true }))
          if (!current) return
          if ((status.paging?.latestSeq ?? status.room.latestSeq ?? Infinity) <= cursor &&
            JSON.stringify(status.pendingActions ?? []) === actions) {
            setMeta(status)
            setOffline(false)
            return
          }
        }
        const snapshot = check(await client.openRoom(id, { sinceSeq: cursor }))
        if (!current || !Array.isArray(snapshot.rows)) throw new Error()
        if (cursor === undefined) setOlder(snapshot.paging?.hasOlder ? snapshot.paging.oldestSeq : undefined)
        const previous = cursor ?? 0
        cursor = Math.max(previous, snapshot.paging?.cursor ?? snapshot.rows.at(-1)?.seq ?? snapshot.room.latestSeq ?? 0)
        if (snapshot.paging?.hasMore && cursor > previous) queued = true
        actions = JSON.stringify(snapshot.pendingActions ?? [])
        setMeta(snapshot)
        setOffline(false)
        setRows(old => mergeRoomRows(old, snapshot.rows!))
      } catch { if (current) setOffline(true) }
      finally {
        reading = false
        if (current) {
          const again = queued
          queued = false
          timer = setTimeout(() => void poll(again), again ? 0 : 3000)
        }
      }
    }
    refresh.current = () => void poll(true)
    void poll()
    return () => { current = false; refresh.current = undefined; clearTimeout(timer) }
  }, [id, client])

  async function loadEarlier() {
    setPaging(true)
    try {
      const page = check(await client.openRoom(id, { beforeSeq: older }))
      const el = scroll.scroller.current?.querySelector('.msg')
      if (el) anchor.current = { el, y: el.getBoundingClientRect().top }
      setRows(old => mergeRoomRows(old, page.rows ?? [], true))
      setOlder(page.paging?.hasOlder ? page.paging.oldestSeq : undefined)
    } catch { setError('Could not load earlier messages.') }
    finally { setPaging(false) }
  }
  useLayoutEffect(() => {
    const a = anchor.current
    if (a && scroll.scroller.current) scroll.scroller.current.scrollTop += a.el.getBoundingClientRect().top - a.y
    anchor.current = null
  }, [rows])

  const disabled = !meta || busy || offline || meta.room.state === 'disbanded' || meta.capabilities?.driver === false
  function edit(text: string) { setDraft(text); writeScoped(draftKey, text) }
  async function submit(control?: RoomControl) {
    if (disabled || sending.current || (!control && !draft.trim())) return false
    sending.current = true
    setBusy(true)
    setError('')
    try {
      if (control) {
        const result = await client.controlRoom(id, control)
        if (result.ok !== true || result.continued === false) throw new Error()
      } else {
        const sent = await client.sendRoom(id, newId(), draft)
        if (sent.ok === false || sent.accepted === false || !(sent.ok || sent.accepted || sent.event)) throw new Error()
        if (!refresh.current) return false
        if (readScoped(draftKey) === draft) edit('')
        scroll.follow()
      }
      return true
    } catch {
      setError(control ? 'Room action unconfirmed. Check the latest status before retrying.' :
        'Delivery unconfirmed. Check the room before sending again.')
      return false
    } finally {
      sending.current = false
      setBusy(false)
      refresh.current?.()
    }
  }

  return <div className="chat">
    <header className="chat-header">
      <SidebarButton open={onMenu} />
      <h1>{meta?.room.name || destination.title}</h1>
      {meta?.room.members && <span className="thread-time">{meta.room.members.length} members</span>}
      {tools}
    </header>
    {offline && <div role="status" className="offline-banner">Room unavailable. Reconnecting…</div>}
    {!offline && meta?.capabilities?.driver === false && <div role="status" className="offline-banner">Read only. The room driver is offline.</div>}
    {error && <div role="alert" className="error-banner">{error}</div>}
    <div className="reading-pane">
      <div className="transcript-wrap" ref={scroll.scroller} onScroll={scroll.onScroll}>
        <div className="transcript">
          {!meta && !offline && <div className="opening" role="status"><i className="blocks" />Opening room…</div>}
          {older !== undefined && <button className="earlier" disabled={paging} onClick={loadEarlier}>Load earlier messages</button>}
          {rows.map(row => isApproval(row) || row.role === 'system'
            ? <RoomAction key={rowKey(row)} row={row} disabled={disabled} send={submit} />
            : <Entry key={rowKey(row)} row={row} session={session} />)}
          {meta?.driver?.working && !offline && <div className="work-status" role="status"><i className="blocks" />
            {meta.presence?.map(p => p.label || [p.speaker?.displayName, p.status, p.tool].filter(Boolean).join(' · ')).filter(Boolean).join(' · ') || 'Working…'}
          </div>}
          {meta?.driver?.blocked && !rows.some(isApproval) && <p className="notice">Waiting for the room to resume.</p>}
        </div>
      </div>
      {scroll.away && <button className="jump" onClick={scroll.follow}>Latest &darr;</button>}
    </div>
    <div className="composer">
      <div className="composer-inner">
        <textarea rows={1} aria-label="Room message" placeholder="Message the room" value={draft} onChange={e => edit(e.target.value)}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            if (!e.repeat) void submit()
          }} />
        <button className="send-btn" aria-label="Send" title="Send" disabled={disabled || !draft.trim()} onClick={() => void submit()}><Icon name="send" size={19} /></button>
        <div className="composer-tools">
          {meta?.driver?.working && <button className="quiet stop" disabled={disabled} onClick={() => void submit({ action: 'stop' })}><Icon name="stop" />Stop</button>}
          <span className="key-hint">enter sends · shift+enter new line</span>
        </div>
      </div>
    </div>
  </div>
}
