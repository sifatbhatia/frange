import { useEffect, useRef, useState } from '@lynx-js/react'
import { Input } from '@lynx-js/lynx-ui'
import type { BridgeClient, RoomControl, RoomRow, RoomSnapshot, RoomSummary } from '../data/index.js'
import { emptyRoomMessage, isApproval, mergeRoomRows, roomApproval, roomDirectory, roomDraft, rowKey } from '../data/rooms.js'
import { useTheme } from './theme.js'

type Directory = NonNullable<Awaited<ReturnType<typeof roomDirectory>>>

function Action({ title, tap }: { title: string; tap?: () => void }) {
  const { colors } = useTheme()
  return <view bindtap={tap} accessibility-element={true} accessibility-label={title}
    style={{ minHeight: '44px', justifyContent: 'center', paddingRight: '8px' }}>
    <text style={{ fontSize: '15px', color: tap ? colors.blue : colors.dim }}>{title}</text>
  </view>
}

export function Rooms({ client }: { client: BridgeClient }) {
  const { colors: c } = useTheme()
  const [directory, setDirectory] = useState<Directory>()
  const [active, setActive] = useState<RoomSummary>()
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [members, setMembers] = useState<string[]>([])
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  const refresh = () => setRetry(n => n + 1)
  useEffect(() => {
    if (active || creating) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const next = await roomDirectory(client, () => live)
        if (live && next) { setDirectory(next); setError('') }
      } catch {
        if (live) setError('Could not refresh rooms')
      }
      if (live) timer = setTimeout(read, 15000)
    }
    void read()
    return () => { live = false; clearTimeout(timer) }
  }, [client, retry, active, creating])

  const ready = !!name.trim() && members.length >= 2 && members.length <= 6 && !saving
  async function create() {
    if (!ready || pending.current) return
    pending.current = true
    setSaving(true)
    try {
      const { room } = await client.createRoom(name.trim(), members)
      if (!room || !(room.roomId || room.id)) throw new Error()
      setDirectory(old => old && { ...old, rooms: [room, ...old.rooms.filter(
        item => (item.roomId || item.id) !== (room.roomId || room.id))] })
      setActive(room)
      setCreating(false)
      setName('')
      setMembers([])
      setError('')
    } catch {
      setError('Creation unconfirmed. Check the room list before retrying.')
    } finally { pending.current = false; setSaving(false) }
  }
  if (active) return <Conversation client={client} room={active} back={() => setActive(undefined)} />
  const profiles = directory?.profiles ?? []
  return <scroll-view scroll-orientation="vertical" style={{ flex: 1 }}>
    {creating ? <>
      <Action title="Back to rooms" tap={saving ? undefined : () => { setCreating(false); setError('') }} />
      <Input defaultValue={name} placeholder="Room name" maxLength={120} onInput={setName}
        style={{ height: '48px', fontSize: '16px', color: c.bright, backgroundColor: c.raised }} />
      <Action title={saving ? 'Creating...' : 'Create room'} tap={ready ? create : undefined} />
      <text style={{ color: c.dim, fontSize: '14px' }}>Choose 2 to 6 profiles ({members.length} selected)</text>
      {profiles.map(p => <Action key={p} title={members.includes(p) ? `Selected: ${p}` : p}
        tap={saving || members.length === 6 && !members.includes(p) ? undefined : () =>
          setMembers(old => old.includes(p) ? old.filter(x => x !== p) : [...old, p])} />)}
    </> : <>
      <view style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {profiles.length >= 2 && !error ? <Action title="New room" tap={() => setCreating(true)} /> : null}
        <Action title="Refresh" tap={refresh} />
      </view>
      {!error && !directory?.rooms.length ? <text style={{ fontSize: '15px', color: c.dim }}>
        {directory ? emptyRoomMessage(directory.writable, profiles.length) : 'Loading rooms...'}
      </text> : null}
      {directory?.rooms.map(room => <view key={room.roomId || room.id} bindtap={() => setActive(room)}
        style={{ paddingTop: '12px', paddingBottom: '12px', borderTopWidth: '1px', borderTopColor: c.border }}>
        <text style={{ color: c.bright, fontSize: '16px' }}>{room.name || 'Room'}</text>
        <text style={{ color: c.dim, lineHeight: '22px', fontSize: '13px' }}>
          {room.driver?.working ? 'Working' : room.members?.map(m => m.displayName || m.handle).join(', ')}
        </text>
      </view>)}
    </>}
    {error ? <text style={{ color: c.error }}>{error}</text> : null}
  </scroll-view>
}

function Conversation({ client, room, back }: { client: BridgeClient; room: RoomSummary; back: () => void }) {
  const id = (room.roomId || room.id)!
  const { colors: c } = useTheme()
  const [snapshot, setSnapshot] = useState<RoomSnapshot>()
  const [rows, setRows] = useState<RoomRow[]>([])
  const [offline, setOffline] = useState(false)
  const saved = roomDraft(client, id)
  const [draft, setDraft] = useState(() => saved.read()?.text ?? '')
  const [inputKey, setInputKey] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [older, setOlder] = useState<number>()
  const pending = useRef(false)
  const follow = useRef(true)
  const [away, setAway] = useState(false)
  function jump() {
    follow.current = true
    setAway(false)
    lynx.createSelectorQuery().select('#room-log').invoke({
      method: 'scrollToPosition', params: { index: rows.length + 1, itemKey: 'room-end', alignTo: 'bottom', smooth: false },
    }).exec()
  }
  useEffect(() => {
    if (!rows.length || !follow.current) return
    const frame = requestAnimationFrame(() => { if (follow.current) jump() })
    return () => cancelAnimationFrame(frame)
  }, [rows.length])
  const refresh = () => setVersion(n => n + 1)
  const valid = (data: RoomSnapshot) => !data.offlineFallback && (data.room.roomId || data.room.id) === id
  useEffect(() => {
    let live = true
    let cursor: number | undefined
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      let delay = 3000
      try {
        const next = await client.openRoom(id, cursor == null ? {} : { sinceSeq: cursor })
        if (!live) return
        if (!valid(next) || !Array.isArray(next.rows)) throw new Error()
        if (cursor == null) setOlder(next.paging?.hasOlder ? next.paging.oldestSeq : undefined)
        const end = next.paging?.cursor ?? next.room.latestSeq
        if (cursor != null && end != null && end > cursor && next.paging?.hasMore) delay = 0
        cursor = end
        setRows(old => mergeRoomRows(old, next.rows!))
        setSnapshot(next)
        setOffline(false)
      } catch { if (live) setOffline(true) }
      if (live) timer = setTimeout(read, delay)
    }
    void read()
    return () => { live = false; clearTimeout(timer) }
  }, [client, id, version])

  const writable = !!snapshot && !offline && snapshot.room.state !== 'disbanded' && snapshot.capabilities?.driver !== false
  async function act(control?: RoomControl) {
    if (!writable || pending.current || (!control && !draft.trim())) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      if (control) {
        const result = await client.controlRoom(id, control)
        if (!result.ok || result.continued === false) throw new Error()
      } else {
        const message = saved.read()
        if (!message?.text.trim()) return
        const sent = await client.sendRoom(id, `mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`, message.text)
        if (sent.accepted === false || sent.ok === false || !(sent.ok || sent.accepted || sent.event)) throw new Error()
        follow.current = true
        if (saved.accepted(message)) { setDraft(''); setInputKey(n => n + 1) }
      }
    } catch { setError('Action unconfirmed. Check the room before retrying.') }
    finally { pending.current = false; setBusy(false); refresh() }
  }
  async function history() {
    if (pending.current || !older) return
    pending.current = true
    setBusy(true)
    try {
      const page = await client.openRoom(id, { beforeSeq: older })
      if (!valid(page) || !page.rows) throw new Error()
      setRows(old => mergeRoomRows(old, page.rows!, true))
      setOlder(page.paging?.hasOlder ? page.paging.oldestSeq : undefined)
    } catch { setError('Could not load earlier messages') }
    finally { pending.current = false; setBusy(false) }
  }
  const enabled = writable && !busy
  return <view style={{ flex: 1 }}>
    <view style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <Action title="All rooms" tap={back} /><Action title="Refresh" tap={refresh} />
    </view>
    <text style={{ fontSize: '17px', color: c.bright }}>{snapshot?.room.name || room.name || 'Room'}</text>
    <list id="room-log" list-type="single" scroll-orientation="vertical" style={{ flex: 1 }}
      bindscroll={({ detail }) => {
        const end = detail.scrollHeight - detail.scrollTop - detail.listHeight <= 12
        if (follow.current !== end) { follow.current = end; setAway(!end) }
      }}>
      <list-item item-key="history">
        {older ? <Action title="Earlier messages" tap={busy ? undefined : history} /> : null}
      </list-item>
      {rows.map(row => {
        const ask = roomApproval(row)
        const taskId = row.retry?.taskId
        const discussionEventId = row.continueDiscussion?.discussionEventId
        return <list-item key={rowKey(row)} item-key={rowKey(row)} style={{ paddingTop: '15px', gap: '4px', width: '100%' }}>
          <text style={{ color: c.blue, fontSize: '13px' }}>{row.role === 'user' ? 'You' : row.speaker?.displayName || row.speaker?.handle || 'Room'}</text>
          <text style={{ color: c.text, fontSize: '15px', lineHeight: '22px' }}>
            {ask ? [ask.question, ask.detail].filter(Boolean).join('\n') : isApproval(row) ? 'Approval details unavailable' : row.content || row.summary || row.detail}
          </text>
          {ask?.choices.map(([choice, label]) => <Action key={choice} title={label} tap={enabled ? () => act({ action: 'approve', ...ask.target, choice }) : undefined} />)}
          {taskId ? <Action title="Retry" tap={enabled ? () => act({ action: 'retry', taskId, memberId: row.retry?.memberId }) : undefined} /> : null}
          {discussionEventId ? <Action title="Continue" tap={enabled ? () => act({ action: 'continue', discussionEventId }) : undefined} /> : null}
        </list-item>
      })}
      <list-item item-key="room-end"><view style={{ height: '16px' }} /></list-item>
    </list>
    {away ? <Action title="Latest messages" tap={jump} /> : null}
    {snapshot?.driver?.working ? <Action title="Stop room" tap={enabled ? () => act({ action: 'stop' }) : undefined} /> : null}
    {error || !writable ? <text style={{ color: c.dim }}>{error || (offline ? 'Reconnecting...' : snapshot ? 'Read only' : 'Opening room...')}</text> : null}
    <view style={{ flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
      <Input key={inputKey} defaultValue={draft} placeholder="Message room" onInput={(text: string) => { saved.write(text); setDraft(text) }}
        style={{ flex: 1, height: '48px', fontSize: '16px', color: c.bright, backgroundColor: c.raised }} />
      <Action title="Send" tap={enabled && draft.trim() ? () => act() : undefined} />
    </view>
  </view>
}
