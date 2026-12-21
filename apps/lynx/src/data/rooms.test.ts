import { expect, it, vi } from 'vitest'
import { roomDirectory, roomDraft, mergeRoomRows } from './rooms.js'
import type { BridgeClient } from './index.js'

it('keeps unsent drafts across drawer closes, isolated by room and pairing, including equal edits during send', () => {
  const client = {} as BridgeClient
  const before = roomDraft(client, 'one')
  before.write('Still thinking')
  const sent = before.read()!
  const after = roomDraft(client, 'one')
  expect(after.read()?.text).toBe('Still thinking')
  expect(roomDraft(client, 'two').read()).toBeUndefined()
  expect(roomDraft({} as BridgeClient, 'one').read()).toBeUndefined()
  after.write('')
  after.write('Still thinking')
  expect(before.accepted(sent)).toBe(false)
  expect(after.read()?.text).toBe('Still thinking')
  expect(after.accepted(after.read()!)).toBe(true)
  expect(before.read()).toBeUndefined()
})

it('keeps read-only rooms across pages, removes duplicates and ignores disbanded rooms', async () => {
  const rooms = vi.fn()
    .mockResolvedValueOnce({ driver: false, seatableProfiles: ['a', 'b'], rooms: [{ roomId: 'a' }], nextOffset: 1 })
    .mockResolvedValueOnce({ rooms: [{ id: 'a' }, { id: 'b' }, { id: 'c', disbandedAt: 1 }] })
  const result = await roomDirectory({ rooms }, () => true)
  expect(rooms.mock.calls).toEqual([[0], [1]])
  expect(result).toEqual({ writable: false, rooms: [{ id: 'a' }, { id: 'b' }], profiles: [] })
})

it('distinguishes empty, invalid and superseded directories', async () => {
  const rooms = vi.fn().mockResolvedValueOnce({ rooms: [] }).mockResolvedValueOnce({ offlineFallback: true, rooms: [] })
  expect((await roomDirectory({ rooms }, () => true))?.rooms).toEqual([])
  await expect(roomDirectory({ rooms }, () => true)).rejects.toThrow()
  let live = true
  rooms.mockImplementationOnce(async () => { live = false; return { rooms: [{ id: 'old' }], nextOffset: 1 } })
  expect(await roomDirectory({ rooms }, () => live)).toBeUndefined()
  expect(rooms).toHaveBeenCalledTimes(3)
})

it('rejoining a room keeps the log but never resurrects approvals from an older page', () => {
  const rows = mergeRoomRows([{ id: 'approval:1' }, { seq: 2 }], [{ seq: 2 }, { seq: 3 }])
  expect(mergeRoomRows(rows, [{ seq: 1 }, { id: 'approval:1' }], true)).toEqual([{ seq: 1 }, { seq: 2 }, { seq: 3 }])
})
