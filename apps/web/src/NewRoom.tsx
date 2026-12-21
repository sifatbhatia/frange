import { useEffect, useRef, useState } from 'react'
import type { RoomSummary } from '../../lynx/src/data/index.js'
import type { BridgeClient } from './api.js'

interface Props {
  client: BridgeClient
  profiles: string[]
  created: (room: RoomSummary) => void
  cancel: () => void
}

export function NewRoom({ client, profiles, created, cancel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState('')
  const [members, setMembers] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const selected = members.filter(member => profiles.includes(member))
  const ready = !!name.trim() && selected.length >= 2 && selected.length <= 6 && !busy
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])

  async function create() {
    if (!ready) return
    setError('')
    setBusy(true)
    try {
      const { room } = await client.createRoom(name.trim(), selected)
      if (!room || !(room.roomId || room.id)) throw new Error()
      if (dialog.current?.open) created(room)
    } catch {
      setError('Room creation unconfirmed. Check the room list before trying again.')
      setBusy(false)
    }
  }

  return <dialog className="model-dialog new-room" ref={dialog} aria-labelledby="room-title"
    onCancel={event => { event.preventDefault(); if (!busy) cancel() }}>
    <form onSubmit={event => { event.preventDefault(); void create() }}>
      <h2 id="room-title">New room</h2>
      <input aria-label="Room name" placeholder="Room name" value={name} disabled={busy}
        onChange={event => setName(event.target.value)} />
      <fieldset disabled={busy}>
        <legend>Choose 2 to 6 members · {selected.length} selected</legend>
        {profiles.map(profile => <label key={profile}>
          <input type="checkbox" checked={selected.includes(profile)} disabled={selected.length === 6 && !selected.includes(profile)}
            onChange={event => setMembers(event.target.checked ? [...selected, profile] : selected.filter(p => p !== profile))} />
          {profile}
        </label>)}
      </fieldset>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="confirm-actions">
        <button type="button" onClick={cancel} disabled={busy}>Cancel</button>
        <button className="primary" disabled={!ready}>{busy ? 'Creating…' : 'Create room'}</button>
      </div>
    </form>
  </dialog>
}
