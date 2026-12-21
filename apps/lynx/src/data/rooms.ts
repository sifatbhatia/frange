import type { BridgeClient, RoomRow, RoomSummary } from './index.js'

// The drawer is unmounted on navigation. Keep unsent text with the paired
// client, not the view, and never clear a later edit on a late send receipt.
const drafts = new WeakMap<BridgeClient, Map<string, { text: string }>>()

export function roomDraft(client: BridgeClient, id: string) {
  let store = drafts.get(client)
  if (!store) {
    store = new Map()
    drafts.set(client, store)
  }
  return {
    read: () => store.get(id),
    write(text: string) {
      if (text) store.set(id, { text })
      else store.delete(id)
    },
    accepted(sent: { text: string }) {
      return store.get(id) === sent && store.delete(id)
    },
  }
}

export async function roomDirectory(client: Pick<BridgeClient, 'rooms'>, current: () => boolean) {
  const rooms = new Map<string, RoomSummary>()
  let offset = 0
  let profiles: string[] = []
  let writable = true
  while (current()) {
    const page = await client.rooms(offset)
    if (!current()) return
    if (page.offlineFallback || !Array.isArray(page.rooms)) throw new Error('Room list unavailable')
    if (!offset) {
      writable = page.available !== false && page.driver !== false
      if (writable) profiles = [...new Set(page.seatableProfiles ?? [])]
    }
    for (const room of page.rooms) {
      const id = room.roomId || room.id
      if (id && room.state !== 'disbanded' && room.disbandedAt == null) rooms.set(id, room)
    }
    if (page.nextOffset == null) return { rooms: [...rooms.values()], profiles, writable }
    if (!Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset || !page.rooms.length)
      throw new Error('Incomplete room list')
    offset = page.nextOffset
  }
}

export function emptyRoomMessage(writable: boolean, count: number) {
  if (!writable) return 'Rooms are unavailable on this bridge'
  return count >= 2 ? 'No rooms yet' : 'Two eligible profiles are needed to create a room'
}

export const rowKey = (row: RoomRow) => row.id || row.eventId || `seq-${row.seq}`
const approvalCall = (row: RoomRow) => row.toolCalls?.find(call => call.function?.name === 'hermes_prompt_approval')
export const isApproval = (row: RoomRow) => !!approvalCall(row) || /^approval[-:]/.test(row.id ?? '')

// Only messages belong to the durable log. Requests are the current projection
// of the driver, and an older page must never bring a resolved request back.
export function mergeRoomRows(before: RoomRow[], incoming: RoomRow[], older = false) {
  const log = new Map(before.filter(row => !isApproval(row)).map(row => [rowKey(row), row]))
  const prefix = new Map<string, RoomRow>()
  for (const row of incoming) {
    if (isApproval(row)) continue
    const key = rowKey(row)
    if (!older) log.set(key, row)
    else if (!log.has(key)) prefix.set(key, row)
  }
  const pending = (older ? before : incoming).filter(isApproval)
  return [...prefix.values(), ...log.values(), ...pending]
}

const text = (value: unknown) => typeof value === 'string' && value.trim() ? value : ''
const decisions = [
  ['once', 'Allow once'], ['session', 'Allow for this session'], ['always', 'Always allow'], ['deny', 'Deny'],
] as const

export function roomApproval(row: RoomRow) {
  const raw = approvalCall(row)?.function?.arguments
  let args: Record<string, unknown>
  try { args = typeof raw === 'string' ? JSON.parse(raw) : raw } catch { return null }
  if (!args || typeof args !== 'object') return null
  const memberId = text(args.member_id) || row.speaker?.memberId
  const taskId = text(args.task_id) || row.taskId
  const requestId = text(args.request_id) || text(args.promptId) || text(args.prompt_id)
  const executionGeneration = args.execution_generation
  if (!memberId || !taskId || !requestId || typeof executionGeneration !== 'number' ||
    !Number.isSafeInteger(executionGeneration) || executionGeneration < 1) return null
  const offered = Array.isArray(args.choices) && args.choices.length
    ? args.choices.map(value => text(value?.value ?? value)) : ['once', 'deny']
  const choices = decisions.filter(([key]) => offered.includes(key))
  if (!choices.length) return null
  return {
    target: { memberId, taskId, requestId, executionGeneration },
    question: text(args.description) || text(args.question) || 'Permission requested',
    detail: text(args.command) || text(args.path) || text(args.host) || text(args.label),
    choices,
  }
}
