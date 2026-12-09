/**
 * Hosted group chats ("rooms"): a thin, allow-listed control API over the gateway's
 * groups.* surface plus the event-log projection the apps render as a transcript.
 *
 * A room is event-sourced. This module never invents transport or accepts an RPC method
 * from the client; it reads groups.state/groups.log and projects the immutable events
 * into rows shaped like the chat history rows the apps already understand.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type {
  GroupsCapabilitiesResult,
  GroupsLogResult,
  Room,
  RoomContext,
  RoomDriverStatus,
  RoomEvent,
  RoomMember,
  RoomMemberInput,
} from '@hermes-companion/gateway/contract'

import type { SwrCache } from './swr-cache.js'
import { rewriteAgentMedia } from './media.js'

export interface RoomsRpcGateway {
  rpc<T = unknown>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T>
  /** HermesGateway event subscription; optional so tests and smoke harnesses can use a plain RPC facade. */
  onEvent?: (handler: (event: any) => void) => () => void
}

export interface RoomsDeps {
  core: { gateway: RoomsRpcGateway; readCache?: SwrCache }
  readBody: (req: IncomingMessage, maxBytes?: number) => Promise<string>
  json: (res: ServerResponse, status: number, body: unknown) => void
}

interface JsonBody {
  [key: string]: unknown
}

interface ApiRoomMember {
  memberId: string
  profile: string
  handle: string
  displayName: string
  colorIndex: number
  target?: Record<string, unknown>
}

interface ApiRoom {
  id: string
  roomId: string
  name: string
  members: ApiRoomMember[]
  authorityGatewayId: string
  authorityEpoch: number
  revision: number
  createdAt: number
  updatedAt: number
  latestSeq: number
  disbandedAt: number | null
  state: 'idle' | 'running' | 'blocked' | 'disbanded' | 'unknown'
  driver?: {
    working: boolean
    blocked: boolean
    counts: Record<string, number>
  }
}

export interface RoomSpeaker {
  memberId: string
  profile: string
  handle: string
  displayName: string
  colorIndex: number
}

export interface RoomToolRecord {
  name: string
  status?: string
  duration_s?: number
}

export interface RoomTranscriptRow {
  id: string
  role: 'user' | 'assistant' | 'system'
  content?: string
  summary?: string
  detail?: string
  tone?: 'room' | 'routing' | 'round' | 'error'
  ts?: number
  seq?: number
  eventId?: string
  kind?: string
  speaker?: RoomSpeaker
  threadId?: string
  discussionEventId?: string
  roundIndex?: number
  memberIndex?: number
  taskId?: string
  turnId?: string
  attachments?: Record<string, unknown>[]
  toolRecords?: RoomToolRecord[]
  toolsOmitted?: number
  retry?: { taskId: string; memberId?: string }
  continueDiscussion?: { discussionEventId: string; threadId?: string }
  toolCalls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
}

export interface RoomPresenceEntry {
  memberId: string
  status: string
  threadId?: string
  roundIndex?: number
  startedAt?: number
  tool?: string
  progressAt?: number
  speaker?: RoomSpeaker
  label: string
}

interface ProjectionOptions {
  roomId?: string
  members?: RoomMember[]
}

const IDENTIFIER_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_IDENTIFIER = 128
const MAX_ROOM_NAME = 200
const MAX_DISPLAY_NAME = 200
const MAX_USER_TEXT_BYTES = 64 * 1024
const MAX_PURPOSE_CHARS = 500
const MAX_NOTES_BYTES = 4 * 1024
const MIN_MEMBERS = 2
const MAX_MEMBERS = 6
const DEFAULT_OPEN_LIMIT = 100
const CAPABILITIES_TTL_MS = 30_000
const DETAIL_CAP = 8_000

const textOf = (value: unknown): string => typeof value === 'string' ? value : ''
const numOf = (value: unknown, fallback = 0): number => typeof value === 'number' && Number.isFinite(value) ? value : fallback
const boolOf = (value: unknown): boolean => value === true
const utf8Length = (value: string): number => Buffer.byteLength(value, 'utf8')

function statusError(status: number, message: string, extra?: Record<string, unknown>): Error {
  return Object.assign(new Error(message), { status, ...(extra ? { extra } : {}) })
}

function identifier(value: unknown, label: string, max = MAX_IDENTIFIER): string {
  if (typeof value !== 'string') throw statusError(400, `${label} must be a string`)
  const out = value.trim()
  if (!out || out.length > max || !IDENTIFIER_RE.test(out)) throw statusError(400, `invalid ${label}`)
  return out
}

function optionalIdentifier(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  return identifier(value, label)
}

function eventId(value: unknown, label = 'eventId'): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw statusError(400, `${label} must be a uuid`)
  return value
}

function nonNegativeInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw statusError(400, `${label} must be a non-negative integer`)
  return value
}

function positiveInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw statusError(400, `${label} must be a positive integer`)
  return value
}

function roomIdOf(body: JsonBody): string {
  return identifier(body.roomId ?? body.room_id ?? body.id, 'roomId')
}

function errorData(error: unknown): Record<string, unknown> | undefined {
  const data = (error as { data?: unknown })?.data
  return data && typeof data === 'object' ? data as Record<string, unknown> : undefined
}

function errorReason(error: unknown): string {
  const reason = errorData(error)?.reason
  return typeof reason === 'string' ? reason : ''
}

function isRevisionConflict(error: unknown): boolean {
  return /revision|stale|conflict|group chat changed|reopen manage members/i.test(`${errorReason(error)} ${(error as Error)?.message ?? ''}`)
}

function httpStatusFor(error: unknown): number {
  const own = (error as { status?: unknown })?.status
  if (typeof own === 'number' && own >= 400 && own < 600) return own
  const message = String((error as Error)?.message ?? error)
  if (/not.?found|unknown room|no such room/i.test(message)) return 404
  if (/busy|running|revision|stale|conflict|no longer pending/i.test(message)) return 409
  return 502
}

function sendError(res: ServerResponse, json: RoomsDeps['json'], error: unknown, extra?: Record<string, unknown>) {
  const data = errorData(error)
  const admitted = data?.admitted === false ? { admitted: false } : {}
  json(res, httpStatusFor(error), {
    error: String((error as Error)?.message ?? error ?? 'room request failed'),
    ...admitted,
    ...(errorReason(error) ? { reason: errorReason(error) } : {}),
    ...extra,
  })
}

async function parseBody(req: IncomingMessage, deps: RoomsDeps, maxBytes = 1024 * 1024): Promise<JsonBody> {
  try {
    const value = JSON.parse(await deps.readBody(req, maxBytes))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw statusError(400, 'expected a JSON object')
    return value as JsonBody
  } catch (error) {
    if ((error as { status?: unknown }).status) throw error
    throw statusError(400, 'invalid JSON')
  }
}

const MAX_ATTACHMENT_BODY_BYTES = 28 * 1024 * 1024

function attachmentKindForMime(mime: string, declared?: unknown): 'image' | 'pdf' | 'file' {
  if (declared === 'image' || declared === 'pdf' || declared === 'file') return declared
  const lower = mime.trim().toLowerCase()
  if (lower.startsWith('image/')) return 'image'
  if (lower === 'application/pdf') return 'pdf'
  return 'file'
}

// Capabilities are process-global per gateway connection. The TTL is deliberately short:
// a gateway restart can change both the driver and the seatable profile set. Gateway
// failures invalidate the entry eagerly rather than waiting for it.
interface CapabilitiesEntry {
  at: number
  value?: GroupsCapabilitiesResult
  promise?: Promise<GroupsCapabilitiesResult>
}
const capabilitiesCache = new WeakMap<object, CapabilitiesEntry>()

export function invalidateRoomsCapabilities(gateway: RoomsRpcGateway) {
  capabilitiesCache.delete(gateway as object)
}

async function capabilities(gateway: RoomsRpcGateway, refresh = false): Promise<GroupsCapabilitiesResult> {
  const key = gateway as object
  const now = Date.now()
  const cached = capabilitiesCache.get(key)
  if (!refresh && cached?.value && now - cached.at < CAPABILITIES_TTL_MS) return cached.value
  if (!refresh && cached?.promise) return cached.promise
  const promise = gateway.rpc<GroupsCapabilitiesResult>('groups.capabilities', {}, 30_000)
    .then(value => {
      capabilitiesCache.set(key, { at: Date.now(), value })
      return value
    })
    .catch(error => {
      capabilitiesCache.delete(key)
      throw error
    })
  capabilitiesCache.set(key, { at: now, promise })
  try {
    return await promise
  } finally {
    const current = capabilitiesCache.get(key)
    if (current?.promise === promise && !current.value) capabilitiesCache.delete(key)
  }
}

function methodOffered(caps: GroupsCapabilitiesResult, method: string): boolean {
  return !Array.isArray(caps.methods) || caps.methods.includes(method)
}

function requireMethod(caps: GroupsCapabilitiesResult, method: string) {
  if (!methodOffered(caps, method)) throw statusError(409, `This gateway does not offer ${method}.`)
}

function requireDriver(caps: GroupsCapabilitiesResult) {
  if (!caps.driver) throw statusError(409, 'The Group Chat driver is unavailable. Restart the Hermes gateway and try again.')
}

/** A small stable palette slot. Scoped by room so the same bot is not the same color everywhere. */
export function colorIndexForMember(roomId: string, memberId: string, paletteSize = 8): number {
  const text = `${roomId}\0${memberId}`
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  return hash % paletteSize
}

function memberString(member: RoomMember, key: 'member_id' | 'profile' | 'handle' | 'display_name'): string {
  const value = member[key]
  return typeof value === 'string' ? value : ''
}

function shapeMember(member: RoomMember, roomId: string): ApiRoomMember {
  const memberId = memberString(member, 'member_id') || memberString(member, 'profile') || memberString(member, 'handle')
  const profile = memberString(member, 'profile') || memberId
  const handle = memberString(member, 'handle') || profile.toLowerCase() || memberId
  const displayName = memberString(member, 'display_name') || handle || memberId
  const target = member.target && typeof member.target === 'object' ? member.target as Record<string, unknown> : undefined
  return { memberId, profile, handle, displayName, colorIndex: colorIndexForMember(roomId, memberId), ...(target ? { target } : {}) }
}

function roomState(room: Room, driver?: RoomDriverStatus | null): ApiRoom['state'] {
  if (room.disbanded_at != null) return 'disbanded'
  if (!driver) return 'unknown'
  if (driver.blocked) return 'blocked'
  const activeCounts = Object.entries(driver.counts ?? {}).some(([name, count]) => ['queued', 'running', 'stopping', 'indeterminate'].includes(name) && count > 0)
  return driver.working || (driver.member_activity?.length ?? 0) > 0 || activeCounts ? 'running' : 'idle'
}

function shapeRoom(room: Room, driver?: RoomDriverStatus | null): ApiRoom {
  const roomId = String(room.room_id ?? '')
  return {
    id: roomId,
    roomId,
    name: String(room.name ?? ''),
    members: (room.members ?? []).map(member => shapeMember(member, roomId)),
    authorityGatewayId: String(room.authority_gateway_id ?? ''),
    authorityEpoch: numOf(room.authority_epoch),
    revision: numOf(room.revision),
    createdAt: numOf(room.created_at),
    updatedAt: numOf(room.updated_at),
    latestSeq: numOf(room.latest_seq),
    disbandedAt: typeof room.disbanded_at === 'number' ? room.disbanded_at : null,
    state: roomState(room, driver),
    ...(driver ? { driver: { working: boolOf(driver.working), blocked: boolOf(driver.blocked), counts: driver.counts ?? {} } } : {}),
  }
}

function rosterLookup(room: Room | undefined, events: RoomEvent[], explicit?: RoomMember[]): Map<string, RoomMember> {
  const roster = new Map<string, RoomMember>()
  // Membership edits keep previous rosters inside the log. Add those first, then let the
  // current roster win; the actor's own display name still wins per-message below.
  for (const event of events) {
    if (event.kind !== 'room.members_changed') continue
    const previous = event.payload?.previous_members
    if (Array.isArray(previous)) {
      for (const member of previous as RoomMember[]) {
        const id = memberString(member, 'member_id')
        if (id && !roster.has(id)) roster.set(id, member)
      }
    }
    const next = event.payload?.members
    if (Array.isArray(next)) {
      for (const member of next as RoomMember[]) {
        const id = memberString(member, 'member_id')
        if (id) roster.set(id, member)
      }
    }
  }
  for (const member of explicit ?? room?.members ?? []) {
    const id = memberString(member, 'member_id')
    if (id) roster.set(id, member)
  }
  return roster
}

function speakerFor(roomId: string, roster: Map<string, RoomMember>, memberId: string, actor?: RoomEvent['actor']): RoomSpeaker {
  const member = roster.get(memberId) ?? (actor?.id ? roster.get(actor.id) : undefined)
  const profile = (typeof actor?.profile === 'string' && actor.profile) || (member ? memberString(member, 'profile') : '') || memberId
  const handle = (member ? memberString(member, 'handle') : '') || profile.toLowerCase() || memberId
  const displayName = (typeof actor?.display_name === 'string' && actor.display_name)
    || (member ? memberString(member, 'display_name') : '')
    || handle
    || memberId
  return { memberId, profile, handle, displayName, colorIndex: colorIndexForMember(roomId, memberId) }
}

function capDetail(text: string): string {
  return text.length <= DETAIL_CAP ? text : `${text.slice(0, DETAIL_CAP - 1)}…`
}

function detailJson(payload: Record<string, unknown> | undefined): string {
  try {
    return capDetail(JSON.stringify(payload ?? {}, null, 2))
  } catch {
    return ''
  }
}

function compactPayload(payload: Record<string, unknown> | undefined, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of keys) if (payload && payload[key] !== undefined) out[key] = payload[key]
  return out
}

function eventBase(event: RoomEvent): Pick<RoomTranscriptRow, 'ts' | 'seq' | 'eventId' | 'kind'> {
  return { ts: numOf(event.created_at), seq: numOf(event.seq), eventId: event.event_id, kind: event.kind }
}

interface RoomMediaEntry {
  roomId: string
  eventId: string
  attachmentId: string
  name: string
  mime: string
}

const ROOM_MEDIA_INDEX = new Map<string, RoomMediaEntry>()

function registerRoomAttachmentMedia(
  roomId: string,
  eventId: string | undefined,
  att: Record<string, unknown>,
): Record<string, unknown> {
  const attachmentId = typeof att.attachment_id === 'string' && att.attachment_id.trim()
    ? att.attachment_id.trim()
    : (typeof att.id === 'string' && att.id.trim() ? att.id.trim() : '')
  if (!eventId || !attachmentId) return att
  const name = (typeof att.name === 'string' && att.name.trim())
    || (typeof att.filename === 'string' && att.filename.trim())
    || 'attachment'
  const mime = typeof att.mime === 'string' && att.mime.trim()
    ? att.mime.trim()
    : (att.kind === 'image' ? 'image/png' : att.kind === 'pdf' ? 'application/pdf' : 'application/octet-stream')
  const size = typeof att.size === 'number' && Number.isFinite(att.size) ? Math.max(0, Math.round(att.size)) : -1
  const mediaId = 'rm_' + createHash('sha256').update(`${roomId}:${eventId}:${attachmentId}`).digest('hex').slice(0, 20)
  ROOM_MEDIA_INDEX.set(mediaId, { roomId, eventId, attachmentId, name, mime })
  while (ROOM_MEDIA_INDEX.size > 2000) {
    const oldest = ROOM_MEDIA_INDEX.keys().next().value
    if (oldest) ROOM_MEDIA_INDEX.delete(oldest)
  }
  const mediaUrl = `frange-media:${mediaId}?n=${encodeURIComponent(name)}&t=${encodeURIComponent(mime)}&s=${size}`
  return { ...att, mediaId, mediaUrl }
}

export async function serveRoomAttachmentMedia(
  req: IncomingMessage,
  res: ServerResponse,
  mediaId: string,
  gateway: RoomsRpcGateway,
): Promise<boolean> {
  const entry = ROOM_MEDIA_INDEX.get(mediaId)
  if (!entry) return false
  const etag = `"rm-${mediaId}"`
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { 'ETag': etag, 'Cache-Control': 'private, max-age=86400, immutable' }).end()
    return true
  }
  try {
    const result = await gateway.rpc<{ data_base64?: string; mime?: string; name?: string }>(
      'groups.attachment.download',
      { room_id: entry.roomId, event_id: entry.eventId, attachment_id: entry.attachmentId },
      60_000,
    )
    if (!result.data_base64) {
      res.writeHead(404).end('attachment not found')
      return true
    }
    const bytes = Buffer.from(result.data_base64, 'base64')
    const mime = typeof result.mime === 'string' && result.mime ? result.mime : entry.mime
    const safeName = (typeof result.name === 'string' && result.name ? result.name : entry.name).replace(/["\r\n]/g, '_')
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': String(bytes.length),
      'Content-Disposition': `inline; filename="${safeName}"`,
      'Cache-Control': 'private, max-age=86400, immutable',
      'ETag': etag,
    })
    res.end(bytes)
    return true
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: (err as Error).message }))
    return true
  }
}

function attachmentsOf(
  roomId: string,
  eventId: string | undefined,
  payload: Record<string, unknown> | undefined,
): Record<string, unknown>[] | undefined {
  const value = payload?.attachments
  if (!Array.isArray(value)) return undefined
  const rows = (value.filter(item => item && typeof item === 'object') as Record<string, unknown>[])
    .map(att => registerRoomAttachmentMedia(roomId, eventId, att))
  return rows.length ? rows : undefined
}

function memberNames(roomId: string, roster: Map<string, RoomMember>, ids: unknown): string {
  if (!Array.isArray(ids)) return ''
  return ids.map(id => {
    const memberId = typeof id === 'string' ? id : ''
    return memberId ? speakerFor(roomId, roster, memberId).displayName : ''
  }).filter(Boolean).join(', ')
}

function normalizedToolRecords(events: RoomEvent[]): Map<string, { records: RoomToolRecord[]; omitted?: number }> {
  const out = new Map<string, { records: RoomToolRecord[]; omitted?: number }>()
  for (const event of events) {
    if (event.kind !== 'turn.tools') continue
    const messageId = event.payload?.message_event_id
    const tools = event.payload?.tools
    if (typeof messageId !== 'string' || !Array.isArray(tools)) continue
    const records = tools.flatMap((tool): RoomToolRecord[] => {
      if (!tool || typeof tool !== 'object' || typeof (tool as { name?: unknown }).name !== 'string') return []
      const row = tool as Record<string, unknown>
      return [{
        name: String(row.name),
        ...(typeof row.status === 'string' ? { status: row.status } : {}),
        ...(typeof row.duration_s === 'number' ? { duration_s: row.duration_s } : {}),
      }]
    })
    if (!records.length) continue
    out.set(messageId, {
      records,
      ...(typeof event.payload?.omitted === 'number' && event.payload.omitted > 0 ? { omitted: event.payload.omitted } : {}),
    })
  }
  return out
}

/**
 * Project one ordered page of room events into display rows. Rows are stable by event seq
 * (`r<seq>`), so a client can replace or deduplicate rows across overlapping pages.
 */
export function projectRoomEvents(events: RoomEvent[], room?: Room, options: ProjectionOptions = {}): RoomTranscriptRow[] {
  const roomId = options.roomId ?? String(room?.room_id ?? events[0]?.room_id ?? '')
  const roster = rosterLookup(room, events, options.members)
  const toolsByMessage = normalizedToolRecords(events)
  const rows: RoomTranscriptRow[] = []
  const seenRounds = new Set<string>()
  const sorted = [...events].sort((a, b) => numOf(a.seq) - numOf(b.seq))

  const systemRow = (event: RoomEvent, tone: RoomTranscriptRow['tone'], summary: string, detail = '', extra: Partial<RoomTranscriptRow> = {}) => {
    rows.push({
      id: `r${event.seq}`,
      role: 'system',
      tone,
      summary,
      detail: detail || detailJson(event.payload),
      ...eventBase(event),
      ...extra,
    })
  }

  const memberFromPayload = (event: RoomEvent): RoomSpeaker | undefined => {
    const memberId = textOf(event.payload?.member_id)
    return memberId ? speakerFor(roomId, roster, memberId) : undefined
  }

  const lastRoundByDiscussion = new Map<string, number>()

  // A round separator belongs at the first work of a later round. member_index 0 is
  // the deterministic anchor in the room planner; a same-page round transition is the
  // fallback for rounds whose first seat had no new delta. This avoids inventing a
  // separator merely because scrollback happened to start in the middle of a round.
  const observeRound = (event: RoomEvent) => {
    const threadId = textOf(event.payload?.thread_id)
    const discussionId = textOf(event.payload?.discussion_event_id)
    const round = numOf(event.payload?.round_index, -1)
    if (!threadId || round < 0) return
    const discussionKey = `${threadId}\u0000${discussionId}`
    const key = `${discussionKey}\u0000${round}`
    const prior = lastRoundByDiscussion.get(discussionKey)
    const memberIndex = numOf(event.payload?.member_index, -1)
    const plannerAnchor = round > 0 && memberIndex === 0
    const transitionInPage = prior !== undefined && prior !== round
    if (round > 0 && !seenRounds.has(key) && (plannerAnchor || transitionInPage)) {
      seenRounds.add(key)
      rows.push({
        id: `r${event.seq}-round`,
        role: 'system',
        tone: 'round',
        summary: `Round ${round + 1}`,
        detail: `thread ${threadId}, round_index ${round}`,
        ts: numOf(event.created_at),
        seq: event.seq,
        kind: 'room.round',
        threadId,
        discussionEventId: discussionId || undefined,
        roundIndex: round,
      })
    } else {
      seenRounds.add(key)
    }
    if (prior === undefined || round >= prior) lastRoundByDiscussion.set(discussionKey, round)
  }

  for (const event of sorted) {
    const payload = event.payload ?? {}
    const base = eventBase(event)
    observeRound(event)

    if (event.kind === 'message.user') {
      const text = textOf(payload.text)
      const attachments = attachmentsOf(roomId, event.event_id, payload)
      if (text.trim() || attachments?.length) {
        rows.push({
          id: `r${event.seq}`,
          role: 'user',
          content: text,
          ...base,
          threadId: textOf(payload.thread_id) || undefined,
          ...(attachments ? { attachments } : {}),
        })
      }
      continue
    }

    if (event.kind === 'message.member') {
      const memberId = textOf(payload.member_id) || (event.actor?.kind === 'member' ? event.actor.id : '')
      const speaker = memberId ? speakerFor(roomId, roster, memberId, event.actor) : undefined
      const tools = event.event_id ? toolsByMessage.get(event.event_id) : undefined
      const memberAttachments = attachmentsOf(roomId, event.event_id, payload)
      rows.push({
        id: `r${event.seq}`,
        role: 'assistant',
        content: rewriteAgentMedia(textOf(payload.text)),
        ...base,
        speaker,
        threadId: textOf(payload.thread_id) || undefined,
        discussionEventId: textOf(payload.discussion_event_id) || undefined,
        roundIndex: typeof payload.round_index === 'number' ? payload.round_index : undefined,
        memberIndex: typeof payload.member_index === 'number' ? payload.member_index : undefined,
        taskId: textOf(payload.task_id) || undefined,
        turnId: textOf(payload.turn_id) || undefined,
        ...(memberAttachments ? { attachments: memberAttachments } : {}),
        ...(tools ? { toolRecords: tools.records, ...(tools.omitted ? { toolsOmitted: tools.omitted } : {}) } : {}),
      })
      continue
    }

    if (event.kind === 'turn.settled') {
      // Settled receipts are bookkeeping: visible replies already have their message row,
      // and a pass is ordinary silence in a multi-bot round.
      continue
    }

    if (event.kind === 'turn.tools') {
      // Already folded onto its message when the message is in this page. An orphaned
      // record (a page boundary) is still available as a collapsed detail row.
      const messageId = textOf(payload.message_event_id)
      if (messageId && sorted.some(candidate => candidate.event_id === messageId)) continue
      systemRow(event, 'room', 'Tool activity', detailJson(payload), { speaker: memberFromPayload(event) })
      continue
    }

    if (event.kind === 'turn.failed') {
      const speaker = memberFromPayload(event)
      const taskId = textOf(payload.task_id)
      systemRow(event, 'error', `${speaker?.displayName ?? 'A member'} failed`, textOf(payload.error) || detailJson(payload), {
        speaker,
        threadId: textOf(payload.thread_id) || undefined,
        discussionEventId: textOf(payload.discussion_event_id) || undefined,
        roundIndex: typeof payload.round_index === 'number' ? payload.round_index : undefined,
        memberIndex: typeof payload.member_index === 'number' ? payload.member_index : undefined,
        taskId: taskId || undefined,
        turnId: textOf(payload.turn_id) || undefined,
        retry: taskId ? { taskId, memberId: speaker?.memberId } : undefined,
      })
      continue
    }

    if (event.kind === 'turn.deferred' || event.kind === 'turn.cancelled' || event.kind === 'member.unavailable') {
      const speaker = memberFromPayload(event)
      const summaries: Record<string, string> = {
        'turn.deferred': `${speaker?.displayName ?? 'A member'} was deferred`,
        'turn.cancelled': `${speaker?.displayName ?? 'A member'} was cancelled`,
        'member.unavailable': `${speaker?.displayName ?? 'A member'} is unavailable`,
      }
      systemRow(event, 'room', summaries[event.kind], textOf(payload.reason) || textOf(payload.error) || detailJson(payload), {
        speaker,
        threadId: textOf(payload.thread_id) || undefined,
        discussionEventId: textOf(payload.discussion_event_id) || undefined,
        roundIndex: typeof payload.round_index === 'number' ? payload.round_index : undefined,
        taskId: textOf(payload.task_id) || undefined,
      })
      continue
    }

    if (event.kind === 'room.activity') {
      const status = textOf(payload.status)
      const bounded = status === 'bounded'
      systemRow(event, 'room', bounded ? 'Discussion reached its round limit' : status === 'settled' ? 'Discussion settled' : 'Room activity',
        detailJson(compactPayload(payload, ['status', 'reason_code', 'thread_id', 'discussion_event_id'])), {
        threadId: textOf(payload.thread_id) || undefined,
        discussionEventId: textOf(payload.discussion_event_id) || undefined,
        ...(bounded && textOf(payload.discussion_event_id)
          ? { continueDiscussion: { discussionEventId: textOf(payload.discussion_event_id), threadId: textOf(payload.thread_id) || undefined } }
          : {}),
      })
      continue
    }

    if (event.kind === 'room.stop_requested') {
      systemRow(event, 'room', 'Stop requested', detailJson(payload))
      continue
    }

    if (event.kind === 'room.assignment' || event.kind === 'room.routed' || event.kind === 'room.continued') {
      let summary = 'Routing update'
      if (event.kind === 'room.assignment') {
        const lead = speakerFor(roomId, roster, textOf(payload.lead_member_id) || 'lead')
        const chosen = memberNames(roomId, roster, payload.member_ids)
        summary = payload.fallback === true ? `${lead.displayName} kept the message` : `${lead.displayName} assigned it to ${chosen || 'the room'}`
      } else if (event.kind === 'room.routed') {
        const chosen = payload.everyone === true ? 'everyone' : memberNames(roomId, roster, payload.member_ids)
        summary = `Router chose ${chosen || 'the room'}${payload.fallback === true ? ' (fallback)' : ''}`
      } else {
        summary = 'Discussion continued'
      }
      systemRow(event, 'routing', summary, detailJson(payload), {
        threadId: textOf(payload.thread_id) || undefined,
        discussionEventId: textOf(payload.discussion_event_id) || undefined,
      })
      continue
    }

    if (event.kind === 'room.members_changed') {
      systemRow(event, 'room', 'Members changed', detailJson(compactPayload(payload, ['members', 'previous_members'])))
      continue
    }

    if (event.kind === 'room.renamed' || event.kind === 'room.context_set' || event.kind === 'room.created' || event.kind === 'room.disbanded'
      || event.kind === 'authority.claimed' || event.kind === 'authority.lost' || event.kind === 'turn.reassigned' || event.kind === 'turn.started') {
      const summary = {
        'room.renamed': 'Room renamed',
        'room.context_set': 'Room settings updated',
        'room.created': 'Room created',
        'room.disbanded': 'Room disbanded',
        'authority.claimed': 'Room authority changed',
        'authority.lost': 'Room authority lost',
        'turn.reassigned': 'Turn reassigned',
        'turn.started': 'Turn started',
      }[event.kind]
      systemRow(event, 'room', summary, detailJson(payload), { speaker: memberFromPayload(event) })
      continue
    }

    // Forward compatibility: a newer gateway's inert control event is a collapsed detail row,
    // never raw text in the conversation and never mistaken for a user or member bubble.
    systemRow(event, 'room', event.kind.replace(/[._]/g, ' '), detailJson(payload), { speaker: memberFromPayload(event) })
  }

  return rows
}

export function projectPresence(driver: RoomDriverStatus | null | undefined, room: Room): RoomPresenceEntry[] {
  const roster = rosterLookup(room, [])
  const roomId = String(room.room_id ?? '')
  return (driver?.member_activity ?? []).map(row => {
    const memberId = textOf(row.member_id)
    const speaker = memberId ? speakerFor(roomId, roster, memberId) : undefined
    const bits = [row.status, row.tool].filter((part): part is string => typeof part === 'string' && !!part)
    return {
      memberId,
      status: textOf(row.status),
      threadId: textOf(row.thread_id) || undefined,
      roundIndex: typeof row.round_index === 'number' ? row.round_index : undefined,
      startedAt: typeof row.started_at === 'number' ? row.started_at : undefined,
      tool: textOf(row.tool) || undefined,
      progressAt: typeof row.progress_at === 'number' ? row.progress_at : undefined,
      speaker,
      label: `${speaker?.displayName ?? memberId} · ${bits.join(' · ') || 'working'}`,
    }
  }).filter(row => row.memberId)
}

export function projectPendingActions(driver: RoomDriverStatus | null | undefined, room: Room): Record<string, unknown>[] {
  const roster = rosterLookup(room, [])
  const roomId = String(room.room_id ?? '')
  return (driver?.pending_actions ?? []).map(action => {
    const memberId = textOf(action.member_id)
    return {
      ...action,
      ...(memberId ? { speaker: speakerFor(roomId, roster, memberId) } : {}),
    }
  })
}

/** Pending room approvals as the same inline tool-call shape canonical Hermes approvals use. */
export function roomApprovalRows(actions: Record<string, unknown>[], room: Room): RoomTranscriptRow[] {
  const rows: RoomTranscriptRow[] = []
  for (const action of actions) {
    if (action.kind !== 'approval') continue
    const requestId = textOf(action.request_id)
    const taskId = textOf(action.task_id)
    const memberId = textOf(action.member_id)
    const generation = typeof action.execution_generation === 'number' ? action.execution_generation : 0
    if (!requestId || !taskId || !memberId || !generation) continue
    const approval = action.approval && typeof action.approval === 'object' ? action.approval as Record<string, unknown> : {}
    const speaker = action.speaker && typeof action.speaker === 'object' ? action.speaker as RoomSpeaker : undefined
    const args = JSON.stringify({
      ...approval,
      canonical: true,
      room: true,
      room_id: String(room.room_id ?? ''),
      promptId: requestId,
      request_id: requestId,
      member_id: memberId,
      task_id: taskId,
      execution_generation: generation,
      choices: Array.isArray(approval.choices) ? approval.choices : ['once', 'deny'],
    })
    const callId = `room-approval-${requestId}`
    rows.push({
      id: `approval-${room.room_id}-${requestId}`,
      role: 'assistant',
      speaker,
      taskId,
      toolCalls: [{ id: callId, type: 'function', function: { name: 'hermes_prompt_approval', arguments: args } }],
    })
  }
  return rows
}

interface LogRead {
  events: RoomEvent[]
  cursor: number
  latestSeq: number
  hasMore: boolean
}

function sortedEvents(events: RoomEvent[] | undefined): RoomEvent[] {
  return [...(events ?? [])].sort((a, b) => numOf(a.seq) - numOf(b.seq))
}

async function rpcLog(gateway: RoomsRpcGateway, roomId: string, sinceSeq: number, limit: number): Promise<GroupsLogResult> {
  return gateway.rpc<GroupsLogResult>('groups.log', {
    room_id: roomId,
    since_seq: sinceSeq,
    limit,
    include_disbanded: true,
  }, 60_000)
}

/** Read a forward delta. Multiple RPCs are used only when the gateway's byte cap split a page. */
export async function readRoomLogForward(gateway: RoomsRpcGateway, roomId: string, sinceSeq: number, limit: number, maxLogLimit: number): Promise<LogRead> {
  const events: RoomEvent[] = []
  let cursor = sinceSeq
  let latestSeq = sinceSeq
  let hasMore = false
  for (;;) {
    const remaining = limit - events.length
    if (remaining <= 0) break
    const page = await rpcLog(gateway, roomId, cursor, Math.min(maxLogLimit, remaining))
    latestSeq = Math.max(latestSeq, numOf(page.latest_seq, latestSeq))
    const batch = sortedEvents(page.events).filter(event => numOf(event.seq) > cursor)
    const accepted = batch.slice(0, remaining)
    events.push(...accepted)
    const batchEnd = numOf(accepted[accepted.length - 1]?.seq, cursor)
    const pageCursor = numOf(page.cursor, batchEnd)
    const nextCursor = Math.max(cursor, pageCursor, batchEnd)
    const truncatedByUs = batch.length > accepted.length
    hasMore = truncatedByUs || page.has_more === true
    if (nextCursor === cursor && batch.length === 0) break
    cursor = nextCursor
    if (!hasMore || events.length >= limit) break
  }
  return { events, cursor, latestSeq, hasMore }
}

/** Read the contiguous-forward representation of a bounded inclusive sequence range. */
async function readLogRange(
  gateway: RoomsRpcGateway,
  roomId: string,
  afterSeq: number,
  throughSeq: number,
  limit: number,
  maxLogLimit: number,
): Promise<RoomEvent[]> {
  if (throughSeq <= afterSeq || limit <= 0) return []
  const events: RoomEvent[] = []
  let cursor = afterSeq
  while (cursor < throughSeq && events.length < limit) {
    const page = await rpcLog(gateway, roomId, cursor, Math.min(maxLogLimit, limit - events.length))
    const batch = sortedEvents(page.events).filter(event => numOf(event.seq) > cursor && numOf(event.seq) <= throughSeq)
    events.push(...batch.slice(0, limit - events.length))
    const batchEnd = numOf(batch[batch.length - 1]?.seq, cursor)
    const nextCursor = Math.max(cursor, numOf(page.cursor, batchEnd), batchEnd)
    if (nextCursor === cursor && batch.length === 0) break
    cursor = nextCursor
    if (page.has_more !== true || cursor >= throughSeq) break
  }
  const seen = new Set<number>()
  return events.filter(event => {
    const seq = numOf(event.seq)
    if (seen.has(seq)) return false
    seen.add(seq)
    return seq > afterSeq && seq <= throughSeq
  })
}

/**
 * Read a latest/scrollback window without scanning the whole log. Room sequence numbers are
 * allocated densely on the authority; the expansion loop is only defensive against a replicated
 * or interrupted sequence containing gaps.
 */
export async function readRoomLogBackward(
  gateway: RoomsRpcGateway,
  roomId: string,
  beforeSeqExclusive: number,
  limit: number,
  maxLogLimit: number,
): Promise<{ events: RoomEvent[]; hasOlder: boolean }> {
  if (beforeSeqExclusive <= 1 || limit <= 0) return { events: [], hasOlder: beforeSeqExclusive > 1 }
  let lower = Math.max(0, beforeSeqExclusive - limit - 1)
  const upper = beforeSeqExclusive - 1
  let events = await readLogRange(gateway, roomId, lower, upper, limit, maxLogLimit)
  let expansions = 0
  while (events.length < limit && lower > 0 && expansions < 20) {
    expansions += 1
    const need = limit - events.length
    const nextLower = Math.max(0, lower - need - 1)
    const older = await readLogRange(gateway, roomId, nextLower, lower, need, maxLogLimit)
    if (!older.length) {
      lower = nextLower
      if (nextLower === 0) break
      continue
    }
    const bySeq = new Map<number, RoomEvent>()
    for (const event of [...older, ...events]) bySeq.set(numOf(event.seq), event)
    events = [...bySeq.values()].sort((a, b) => numOf(a.seq) - numOf(b.seq)).slice(-limit)
    lower = nextLower
  }
  const oldest = numOf(events[0]?.seq, 0)
  return { events, hasOlder: oldest > 1 || (!events.length && beforeSeqExclusive > 1) }
}

interface MemberSpec {
  profile: string
  displayName?: string
}

function parseMemberSpecs(value: unknown): MemberSpec[] {
  if (!Array.isArray(value)) throw statusError(400, 'members must be a list')
  if (value.length < MIN_MEMBERS || value.length > MAX_MEMBERS) {
    throw statusError(400, `members must contain between ${MIN_MEMBERS} and ${MAX_MEMBERS} entries`)
  }
  const specs = value.map((entry, index): MemberSpec => {
    if (typeof entry === 'string') return { profile: identifier(entry, `member ${index} profile`) }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw statusError(400, `member ${index} must be a profile name or an object`)
    const row = entry as Record<string, unknown>
    // The bridge owns these fields. Accepting them here would let a caller mint a peer target
    // or rewrite an existing member identity; both are deliberately outside v1.
    for (const owned of ['target', 'handle', 'member_id', 'memberId']) {
      if (row[owned] !== undefined) throw statusError(400, `member ${index} ${owned} is server-owned`)
    }
    const profile = identifier(row.profile, `member ${index} profile`)
    const displayName = row.displayName ?? row.display_name
    if (displayName !== undefined && (typeof displayName !== 'string' || displayName.trim().length > MAX_DISPLAY_NAME)) {
      throw statusError(400, `member ${index} displayName is invalid`)
    }
    return { profile, ...(typeof displayName === 'string' && displayName.trim() ? { displayName: displayName.trim() } : {}) }
  })
  const seen = new Set<string>()
  const handles = new Set<string>()
  for (const spec of specs) {
    const profileKey = spec.profile.toLowerCase()
    const handleKey = spec.profile.toLowerCase()
    if (seen.has(profileKey)) throw statusError(400, 'member profiles must be unique')
    if (handles.has(handleKey) || handleKey === 'all' || handleKey === 'everyone') throw statusError(400, 'member handles must be unique and cannot reserve @all or @everyone')
    seen.add(profileKey)
    handles.add(handleKey)
  }
  return specs
}

function checkSeatable(specs: MemberSpec[], caps: GroupsCapabilitiesResult, existingProfiles?: Set<string>) {
  if (!Array.isArray(caps.seatable_profiles)) return
  const seatable = new Set(caps.seatable_profiles.map(profile => profile.toLowerCase()))
  const missing = specs.filter(spec => !existingProfiles?.has(spec.profile.toLowerCase()) && !seatable.has(spec.profile.toLowerCase()))
  if (missing.length) {
    throw statusError(400, `These bots cannot sit in rooms on this gateway: ${missing.map(spec => spec.profile).join(', ')}`, { code: 'not_seatable' })
  }
}

function rosterInputs(specs: MemberSpec[], existing: RoomMember[] = []): RoomMemberInput[] {
  const byProfile = new Map(existing.map(member => [memberString(member, 'profile').toLowerCase(), member]))
  return specs.map(spec => {
    const kept = byProfile.get(spec.profile.toLowerCase())
    if (kept) {
      return {
        member_id: memberString(kept, 'member_id'),
        profile: memberString(kept, 'profile'),
        handle: memberString(kept, 'handle'),
        ...(memberString(kept, 'display_name') ? { display_name: memberString(kept, 'display_name') } : {}),
        ...(kept.target && typeof kept.target === 'object' ? { target: kept.target as Record<string, unknown> } : {}),
      }
    }
    const handle = spec.profile.toLowerCase()
    return {
      member_id: handle,
      profile: spec.profile,
      handle,
      ...(spec.displayName ? { display_name: spec.displayName } : {}),
    }
  })
}

function validateRoomName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw statusError(400, 'name must be a non-empty string')
  const name = value.trim()
  if (name.length > MAX_ROOM_NAME) throw statusError(400, 'room name is too long')
  return name
}

function routingOf(value: unknown): 'everyone' | 'lead' | 'auto' | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (value !== 'everyone' && value !== 'lead' && value !== 'auto') throw statusError(400, 'routing must be everyone, lead, or auto')
  return value
}

function limitOf(body: JsonBody, maxLogLimit: number): number {
  if (body.limit === undefined) return Math.min(DEFAULT_OPEN_LIMIT, maxLogLimit)
  const limit = positiveInteger(body.limit, 'limit')
  if (limit > maxLogLimit) throw statusError(400, `limit must be at most ${maxLogLimit}`)
  return limit
}

async function listRooms(req: IncomingMessage, res: ServerResponse, deps: RoomsDeps, url: URL) {
  const gateway = deps.core.gateway
  let caps: GroupsCapabilitiesResult
  try {
    caps = await capabilities(gateway)
  } catch (error) {
    // A pre-rooms Hermes answers method-not-found. That is a feature answer, not a bridge
    // outage: the room picker can hide itself instead of showing a transient gateway error.
    if (/method not found|unknown method|not implemented/i.test(String((error as Error)?.message ?? error))) {
      deps.json(res, 200, {
        available: false,
        driver: false,
        reason: String((error as Error)?.message ?? error),
        seatableProfiles: [],
        methods: [],
        features: [],
        maxLogLimit: 0,
        rooms: [],
        nextOffset: null,
      })
      return
    }
    throw error
  }
  requireMethod(caps, 'groups.list')
  const rawLimit = url.searchParams.get('limit')
  const rawOffset = url.searchParams.get('offset')
  const limit = rawLimit == null ? 40 : positiveInteger(Number(rawLimit), 'limit')
  const offset = rawOffset == null ? 0 : nonNegativeInteger(Number(rawOffset), 'offset')
  if (limit > 100) throw statusError(400, 'limit must be at most 100')
  const includeDisbanded = url.searchParams.get('includeDisbanded') === '1' || url.searchParams.get('include_disbanded') === '1'
  const loadRooms = async () => {
    const result = await gateway.rpc<{ rooms?: Room[]; next_offset?: number | null }>('groups.list', {
      limit,
      offset,
      ...(includeDisbanded ? { include_disbanded: true } : {}),
    }, 60_000)
    const rooms = await Promise.all((result.rooms ?? []).map(async room => {
      try {
        const state = await gateway.rpc<{ driver_status?: RoomDriverStatus | null }>('groups.state', {
          room_id: room.room_id,
          ...(includeDisbanded ? { include_disbanded: true } : {}),
        }, 10_000)
        return shapeRoom(room, state.driver_status)
      } catch {
        return shapeRoom(room)
      }
    }))
    return {
      available: caps.driver === true,
      driver: caps.driver === true,
      seatableProfiles: caps.seatable_profiles ?? [],
      methods: caps.methods ?? [],
      features: caps.features ?? [],
      maxLogLimit: caps.max_log_limit ?? 500,
      rooms,
      nextOffset: result.next_offset ?? null,
    }
  }
  const cache = deps.core.readCache
  const payload = cache && offset === 0 && !includeDisbanded
    ? await cache.get(`rooms:${limit}`, 5_000, 45_000, loadRooms)
    : await loadRooms()
  deps.json(res, 200, payload)
}

async function createRoom(req: IncomingMessage, res: ServerResponse, deps: RoomsDeps) {
  const body = await parseBody(req, deps)
  const gateway = deps.core.gateway
  const caps = await capabilities(gateway)
  requireDriver(caps)
  requireMethod(caps, 'groups.create')
  const name = validateRoomName(body.name)
  const specs = parseMemberSpecs(body.members)
  checkSeatable(specs, caps)
  const roomId = `room-${randomUUID()}`
  const created = await gateway.rpc<{ room: Room }>('groups.create', {
    room_id: roomId,
    name,
    members: rosterInputs(specs),
  }, 60_000)
  deps.json(res, 200, { room: shapeRoom(created.room), seatableProfiles: caps.seatable_profiles ?? [] })
}

async function openRoom(req: IncomingMessage, res: ServerResponse, deps: RoomsDeps) {
  const body = await parseBody(req, deps)
  const gateway = deps.core.gateway
  const roomId = roomIdOf(body)
  const caps = await capabilities(gateway)
  requireMethod(caps, 'groups.state')
  requireMethod(caps, 'groups.log')
  const maxLogLimit = Math.max(1, numOf(caps.max_log_limit, 500))
  const limit = limitOf(body, maxLogLimit)
  const sinceSeq = body.sinceSeq ?? body.since_seq
  const beforeSeq = body.beforeSeq ?? body.before_seq
  if (sinceSeq !== undefined && beforeSeq !== undefined) throw statusError(400, 'Use either sinceSeq or beforeSeq, not both')
  const since = sinceSeq === undefined ? undefined : nonNegativeInteger(sinceSeq, 'sinceSeq')
  const before = beforeSeq === undefined ? undefined : positiveInteger(beforeSeq, 'beforeSeq')
  const statusOnly = body.statusOnly === true

  const state = await gateway.rpc<{ room: Room; driver_status?: RoomDriverStatus | null; context?: RoomContext | null; change_events?: boolean | null }>('groups.state', {
    room_id: roomId,
    include_disbanded: true,
  }, 60_000)
  const room = state.room
  const latestFromState = numOf(room.latest_seq, 0)
  let mode: 'forward' | 'backward' | 'latest' = 'latest'
  let events: RoomEvent[] = []
  let cursor = latestFromState
  let latestSeq = latestFromState
  let hasMore = false
  let hasOlder = false

  if (!statusOnly) {
    if (since !== undefined) {
      mode = 'forward'
      const page = await readRoomLogForward(gateway, roomId, since, limit, maxLogLimit)
      events = page.events
      cursor = page.cursor
      latestSeq = Math.max(latestSeq, page.latestSeq)
      hasMore = page.hasMore
      hasOlder = since > 0
    } else {
      const beforeExclusive = before ?? (latestFromState + 1)
      mode = before === undefined ? 'latest' : 'backward'
      const page = await readRoomLogBackward(gateway, roomId, beforeExclusive, limit, maxLogLimit)
      events = page.events
      // The head cursor remains the room head on a scrollback read; newestSeq names the page.
      cursor = latestFromState
      hasMore = page.hasOlder
      hasOlder = page.hasOlder
    }
  }

  const rows = statusOnly ? [] : projectRoomEvents(events, room)
  const pendingActions = projectPendingActions(state.driver_status, room)
  rows.push(...roomApprovalRows(pendingActions, room))
  const oldestSeq = numOf(events[0]?.seq, 0) || null
  const newestSeq = numOf(events[events.length - 1]?.seq, 0) || null
  deps.json(res, 200, {
    room: shapeRoom(room, state.driver_status),
    context: state.context ?? null,
    driver: state.driver_status ?? null,
    changeEvents: state.change_events === true,
    capabilities: {
      driver: caps.driver === true,
      methods: caps.methods ?? [],
      features: caps.features ?? [],
      maxLogLimit,
    },
    rows,
    presence: projectPresence(state.driver_status, room),
    pendingActions,
    paging: {
      mode,
      cursor,
      latestSeq,
      oldestSeq,
      newestSeq,
      hasMore,
      hasOlder,
      hasNewer: newestSeq != null && newestSeq < latestSeq,
      limit,
    },
  })
}

async function uploadOneAttachment(
  gateway: RoomsRpcGateway,
  roomId: string,
  item: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'attachment'
  const mime = typeof item.mime === 'string' && item.mime.trim() ? item.mime.trim() : 'application/octet-stream'
  const dataBase64 = typeof item.dataBase64 === 'string'
    ? item.dataBase64
    : typeof item.data_base64 === 'string'
      ? item.data_base64
      : ''
  if (!dataBase64) throw statusError(400, 'attachment dataBase64 is required')
  const uploadId = typeof item.uploadId === 'string' && item.uploadId.trim()
    ? item.uploadId.trim()
    : typeof item.upload_id === 'string' && item.upload_id.trim()
      ? item.upload_id.trim()
      : `upload-${randomUUID()}`
  const kind = attachmentKindForMime(mime, item.kind)
  return gateway.rpc<Record<string, unknown>>('groups.attachment.upload', {
    room_id: roomId,
    upload_id: uploadId,
    kind,
    name,
    mime,
    data_base64: dataBase64,
  }, 60_000)
}

async function uploadRoomAttachment(req: IncomingMessage, res: ServerResponse, deps: RoomsDeps) {
  const body = await parseBody(req, deps, MAX_ATTACHMENT_BODY_BYTES)
  const gateway = deps.core.gateway
  const roomId = roomIdOf(body)
  const caps = await capabilities(gateway)
  requireDriver(caps)
  requireMethod(caps, 'groups.attachment.upload')
  const attachment = await uploadOneAttachment(gateway, roomId, body)
  deps.json(res, 200, { ok: true, attachment })
}

async function downloadRoomAttachment(req: IncomingMessage, res: ServerResponse, deps: RoomsDeps, url: URL) {
  const gateway = deps.core.gateway
  const roomId = url.searchParams.get('roomId')?.trim() || ''
  const eventIdParam = url.searchParams.get('eventId')?.trim() || ''
  const attachmentId = url.searchParams.get('attachmentId')?.trim() || ''
  if (!roomId || !eventIdParam || !attachmentId) throw statusError(400, 'roomId, eventId, and attachmentId are required')
  const caps = await capabilities(gateway)
  requireMethod(caps, 'groups.attachment.download')
  const result = await gateway.rpc<{
    data_base64?: string
    mime?: string
    name?: string
  }>('groups.attachment.download', {
    room_id: roomId,
    event_id: eventIdParam,
    attachment_id: attachmentId,
  }, 60_000)
  if (!result.data_base64) throw statusError(404, 'attachment not found')
  const bytes = Buffer.from(result.data_base64, 'base64')
  const mime = typeof result.mime === 'string' && result.mime ? result.mime : 'application/octet-stream'
  const safeName = (typeof result.name === 'string' && result.name ? result.name : 'attachment').replace(/["\r\n]/g, '_')
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': String(bytes.length),
    'Content-Disposition': `inline; filename="${safeName}"`,
    'Cache-Control': 'private, max-age=300',
  })
  res.end(bytes)
}

async function sendRoom(req: IncomingMessage, res: ServerResponse, deps: RoomsDeps) {
  const body = await parseBody(req, deps, MAX_ATTACHMENT_BODY_BYTES)
  const gateway = deps.core.gateway
  const roomId = roomIdOf(body)
  const clientEventId = eventId(body.eventId ?? body.event_id, 'eventId')
  const text = typeof body.text === 'string' ? body.text : ''
  const rawAttachments = Array.isArray(body.attachments) ? body.attachments : []
  if (!text.trim() && rawAttachments.length === 0) throw statusError(400, 'text or attachments must not be empty')
  if (utf8Length(text) > MAX_USER_TEXT_BYTES) throw statusError(400, 'text is too large')
  const caps = await capabilities(gateway)
  requireDriver(caps)
  requireMethod(caps, 'groups.send')
  const manifest: Record<string, unknown>[] = []
  if (rawAttachments.length > 0) {
    requireMethod(caps, 'groups.attachment.upload')
    for (const raw of rawAttachments) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw statusError(400, 'invalid attachment entry')
      const entry = raw as Record<string, unknown>
      if (typeof entry.attachment_id === 'string' && entry.attachment_id.trim()) {
        manifest.push(entry)
      } else {
        manifest.push(await uploadOneAttachment(gateway, roomId, entry))
      }
    }
  }
  try {
    const result = await gateway.rpc<{
      event: RoomEvent
      client_event_id?: string | null
      accepted?: boolean
      driver_started?: boolean
    }>('groups.send', {
      room_id: roomId,
      event_id: clientEventId,
      payload: {
        thread_id: roomId,
        text,
        ...(manifest.length > 0 ? { attachments: manifest } : {}),
      },
    }, 60_000)
    deps.json(res, 200, {
      ok: true,
      event: result.event,
      clientEventId: result.client_event_id ?? clientEventId,
      accepted: result.accepted !== false,
      driverStarted: result.driver_started === true,
    })
  } catch (error) {
    if (errorData(error)?.admitted === false) {
      // Pre-commit refusal: nothing of this Send is in the room. Return the exact words so
      // the caller can put them back in the composer instead of losing or duplicating them.
      deps.json(res, 400, {
        error: String((error as Error)?.message ?? error ?? 'message was not admitted'),
        admitted: false,
        ...(errorReason(error) ? { reason: errorReason(error) } : {}),
        text,
        eventId: clientEventId,
      })
      return
    }
    throw error
  }
}

async function controlRoom(req: IncomingMessage, res: ServerResponse, deps: RoomsDeps) {
  const body = await parseBody(req, deps)
  const gateway = deps.core.gateway
  const roomId = roomIdOf(body)
  const action = body.action
  if (action !== 'stop' && action !== 'continue' && action !== 'retry' && action !== 'approve') {
    throw statusError(400, 'action must be stop, continue, retry, or approve')
  }
  const caps = await capabilities(gateway)
  requireDriver(caps)
  requireMethod(caps, `groups.${action}`)

  if (action === 'stop') {
    const cancelId = optionalIdentifier(body.cancelId ?? body.cancel_id, 'cancelId') ?? randomUUID()
    const result = await gateway.rpc<{ cancelled: number }>('groups.stop', { room_id: roomId, cancel_id: cancelId }, 60_000)
    deps.json(res, 200, { ok: true, cancelled: result.cancelled ?? 0, cancelId })
    return
  }

  if (action === 'continue') {
    const discussionEventId = identifier(body.discussionEventId ?? body.discussion_event_id, 'discussionEventId')
    const result = await gateway.rpc<{ continued?: boolean; event: RoomEvent }>('groups.continue', {
      room_id: roomId,
      discussion_event_id: discussionEventId,
    }, 60_000)
    deps.json(res, 200, { ok: true, continued: result.continued === true, event: result.event })
    return
  }

  if (action === 'retry') {
    const taskId = identifier(body.taskId ?? body.task_id, 'taskId')
    const memberId = optionalIdentifier(body.memberId ?? body.member_id, 'memberId')
    const generation = body.executionGeneration ?? body.execution_generation
    const result = await gateway.rpc<Record<string, unknown>>('groups.retry', {
      room_id: roomId,
      task_id: taskId,
      ...(memberId ? { member_id: memberId } : {}),
      ...(generation !== undefined ? { execution_generation: positiveInteger(generation, 'executionGeneration') } : {}),
    }, 60_000)
    deps.json(res, 200, { ok: true, ...result })
    return
  }

  const memberId = identifier(body.memberId ?? body.member_id, 'memberId')
  const taskId = identifier(body.taskId ?? body.task_id, 'taskId')
  const requestId = identifier(body.requestId ?? body.request_id ?? body.promptId, 'requestId')
  const generation = positiveInteger(body.executionGeneration ?? body.execution_generation, 'executionGeneration')
  const choice = body.choice
  if (choice !== 'once' && choice !== 'session' && choice !== 'always' && choice !== 'deny') {
    throw statusError(400, 'choice must be once, session, always, or deny')
  }
  const result = await gateway.rpc<Record<string, unknown>>('groups.approve', {
    room_id: roomId,
    member_id: memberId,
    task_id: taskId,
    execution_generation: generation,
    choice,
    request_id: requestId,
  }, 60_000)
  deps.json(res, 200, { ok: true, ...result })
}

async function updateMembers(req: IncomingMessage, res: ServerResponse, deps: RoomsDeps) {
  const body = await parseBody(req, deps)
  const gateway = deps.core.gateway
  const roomId = roomIdOf(body)
  const caps = await capabilities(gateway)
  requireDriver(caps)
  requireMethod(caps, 'groups.members.update')
  const specs = parseMemberSpecs(body.members)
  const clientEventId = body.eventId || body.event_id ? eventId(body.eventId ?? body.event_id, 'eventId') : randomUUID()

  const readState = () => gateway.rpc<{ room: Room }>('groups.state', { room_id: roomId }, 60_000)
  const buildForState = (room: Room) => {
    const peers = (room.members ?? []).filter(member => (member.target as { kind?: unknown } | undefined)?.kind === 'peer')
    if (peers.length) throw statusError(400, 'Rooms with bots on other gateways cannot be edited here yet')
    const existingProfiles = new Set((room.members ?? []).map(member => memberString(member, 'profile').toLowerCase()))
    checkSeatable(specs, caps, existingProfiles)
    return rosterInputs(specs, room.members ?? [])
  }

  let state = await readState()
  let members = buildForState(state.room)
  const update = (revision: number, roster: RoomMemberInput[]) => gateway.rpc<{ room: Room }>('groups.members.update', {
    room_id: roomId,
    event_id: clientEventId,
    expected_revision: revision,
    members: roster,
  }, 60_000)
  let result: { room: Room }
  try {
    result = await update(numOf(state.room.revision), members)
  } catch (error) {
    if (!isRevisionConflict(error)) throw error
    // The roster read is the fence. Re-read once, rebuild identities from the newer roster
    // (so a concurrent edit cannot be overwritten), then retry the same idempotency key.
    state = await readState()
    members = buildForState(state.room)
    result = await update(numOf(state.room.revision), members)
  }
  deps.json(res, 200, { room: shapeRoom(result.room), revision: numOf(result.room.revision) })
}

async function renameRoom(req: IncomingMessage, res: ServerResponse, deps: RoomsDeps) {
  const body = await parseBody(req, deps)
  const gateway = deps.core.gateway
  const roomId = roomIdOf(body)
  const name = validateRoomName(body.name)
  const clientEventId = body.eventId || body.event_id ? eventId(body.eventId ?? body.event_id, 'eventId') : randomUUID()
  const caps = await capabilities(gateway)
  requireMethod(caps, 'groups.rename')
  const result = await gateway.rpc<{ room: Room }>('groups.rename', { room_id: roomId, event_id: clientEventId, name }, 60_000)
  deps.json(res, 200, { room: shapeRoom(result.room), eventId: clientEventId })
}

async function contextRoom(req: IncomingMessage, res: ServerResponse, deps: RoomsDeps) {
  const body = await parseBody(req, deps)
  const gateway = deps.core.gateway
  const roomId = roomIdOf(body)
  if (typeof body.purpose !== 'string' || body.purpose.length > MAX_PURPOSE_CHARS) throw statusError(400, `purpose must be a string of at most ${MAX_PURPOSE_CHARS} characters`)
  if (typeof body.notes !== 'string' || utf8Length(body.notes) > MAX_NOTES_BYTES) throw statusError(400, `notes must be a string of at most ${MAX_NOTES_BYTES} bytes`)
  const routing = routingOf(body.routing)
  const leadMemberId = optionalIdentifier(body.leadMemberId ?? body.lead_member_id, 'leadMemberId')
  if (routing === 'lead' && !leadMemberId) throw statusError(400, 'lead routing needs leadMemberId')
  const clientEventId = body.eventId || body.event_id ? eventId(body.eventId ?? body.event_id, 'eventId') : randomUUID()
  const caps = await capabilities(gateway)
  requireMethod(caps, 'groups.context')
  const params: Record<string, unknown> = {
    room_id: roomId,
    event_id: clientEventId,
    purpose: body.purpose,
    notes: body.notes,
  }
  if (routing) params.routing = routing
  if (leadMemberId) params.lead_member_id = leadMemberId
  const result = await gateway.rpc<{ context: RoomContext; event: RoomEvent }>('groups.context', params, 60_000)
  deps.json(res, 200, { context: result.context, event: result.event, eventId: clientEventId })
}

async function disbandRoom(req: IncomingMessage, res: ServerResponse, deps: RoomsDeps) {
  const body = await parseBody(req, deps)
  const gateway = deps.core.gateway
  const roomId = roomIdOf(body)
  const cancelId = optionalIdentifier(body.cancelId ?? body.cancel_id, 'cancelId')
  const caps = await capabilities(gateway)
  requireDriver(caps)
  requireMethod(caps, 'groups.disband')
  const result = await gateway.rpc<Record<string, unknown>>('groups.disband', {
    room_id: roomId,
    ...(cancelId ? { cancel_id: cancelId } : {}),
  }, 120_000)
  deps.json(res, 200, { ok: true, ...result })
}

/**
 * Server-sent invalidation events for room list/open views. Only the gateway's
 * groups.changed payload crosses this endpoint; room contents still come from open.
 */
function streamRoomChanges(req: IncomingMessage, res: ServerResponse, deps: RoomsDeps) {
  const gateway = deps.core.gateway
  if (typeof gateway.onEvent !== 'function') throw statusError(409, 'This bridge gateway connection cannot stream room changes')
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'access-control-allow-origin': '*',
  })
  res.write('retry: 1000\n\n')
  const off = gateway.onEvent(event => {
    if (event?.type !== 'groups.changed') return
    const payload = event.payload && typeof event.payload === 'object' ? event.payload : {}
    try {
      res.write(`event: groups.changed\ndata: ${JSON.stringify(payload)}\n\n`)
    } catch {
      cleanup()
    }
  })
  const heartbeat = setInterval(() => {
    try { res.write(': heartbeat\n\n') } catch { cleanup() }
  }, 25_000)
  ;(heartbeat as { unref?: () => void }).unref?.()
  let closed = false
  function cleanup() {
    if (closed) return
    closed = true
    clearInterval(heartbeat)
    try { off() } catch { /* listener removal is best-effort during socket teardown */ }
  }
  req.on('close', cleanup)
  res.on('error', cleanup)
}

/**
 * Handle one /api/rooms* request. Returns false for every other path so server.ts can keep
 * its existing fallthrough order. Authentication stays in server.ts before this handler.
 */
export async function handleRooms(req: IncomingMessage, res: ServerResponse, path: string, deps: RoomsDeps): Promise<boolean> {
  if (path !== '/api/rooms' && !path.startsWith('/api/rooms/')) return false
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
    if (path === '/api/rooms' && req.method === 'GET') {
      await listRooms(req, res, deps, url)
    } else if (path === '/api/rooms' && req.method === 'POST') {
      await createRoom(req, res, deps)
      deps.core.readCache?.invalidate('rooms')
    } else if (path === '/api/rooms/events' && req.method === 'GET') {
      streamRoomChanges(req, res, deps)
    } else if (path === '/api/rooms/open' && req.method === 'POST') {
      await openRoom(req, res, deps)
    } else if (path === '/api/rooms/send' && req.method === 'POST') {
      await sendRoom(req, res, deps)
      deps.core.readCache?.invalidate('rooms')
    } else if (path === '/api/rooms/attachment/upload' && req.method === 'POST') {
      await uploadRoomAttachment(req, res, deps)
    } else if (path === '/api/rooms/attachment' && req.method === 'GET') {
      await downloadRoomAttachment(req, res, deps, url)
    } else if (path === '/api/rooms/control' && req.method === 'POST') {
      await controlRoom(req, res, deps)
      deps.core.readCache?.invalidate('rooms')
    } else if (path === '/api/rooms/members' && req.method === 'POST') {
      await updateMembers(req, res, deps)
      deps.core.readCache?.invalidate('rooms')
    } else if (path === '/api/rooms/rename' && req.method === 'POST') {
      await renameRoom(req, res, deps)
      deps.core.readCache?.invalidate('rooms')
    } else if (path === '/api/rooms/context' && req.method === 'POST') {
      await contextRoom(req, res, deps)
      deps.core.readCache?.invalidate('rooms')
    } else if (path === '/api/rooms/disband' && req.method === 'POST') {
      await disbandRoom(req, res, deps)
      deps.core.readCache?.invalidate('rooms')
    } else {
      deps.json(res, 404, { error: 'not found' })
    }
  } catch (error) {
    if (httpStatusFor(error) >= 500) invalidateRoomsCapabilities(deps.core.gateway)
    sendError(res, deps.json, error)
  }
  return true
}
