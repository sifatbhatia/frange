/**
 * Hosted-room projection and paging tests. The core fixture is the real event log captured
 * by scripts/rooms-smoke.mjs on 2026-12-07 (a live coach+proofer room); additional events
 * copy that envelope to cover failure, routing, tools, rounds, presence and approvals.
 * Run: npx tsx scripts/rooms.test.ts
 */
import { EventEmitter } from 'node:events'
import type { Room, RoomDriverStatus, RoomEvent } from '@hermes-companion/gateway/contract'
import {
  colorIndexForMember,
  handleRooms,
  projectPendingActions,
  projectPresence,
  projectRoomEvents,
  readRoomLogBackward,
  readRoomLogForward,
  roomApprovalRows,
  type RoomsDeps,
} from '../src/rooms.js'

let pass = 0, fail = 0
const t = (name: string, cond: boolean, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; console.log(`FAIL  ${name}  ${extra}`) }
}

const ROOM_ID = 'room-a6e02527-34ef-489b-851c-5b810ba7fa1f'
const USER_EVENT = 'user:488bda0f3558927b4128f0cdde7250e103d226f691fbe85c62b19fece07c2c4e'
const MEMBER_EVENT = 'dmessage:baaeaf6e71a83de8ae8e86d8015092826987c1e30e3365b3'

const room: Room = {
  room_id: ROOM_ID,
  name: 'bridge smoke 2026-12-07T08:32:13.614Z renamed',
  members: [
    { member_id: 'coach', profile: 'coach', handle: 'coach', target: { kind: 'local', profile: 'coach' } },
    { member_id: 'proofer', profile: 'proofer', handle: 'proofer', target: { kind: 'local', profile: 'proofer' } },
  ],
  authority_gateway_id: 'install:062c98fff7b445f69ecb1fdbee0a4183',
  authority_epoch: 1,
  revision: 1,
  created_at: 1796632327.0,
  updated_at: 1796632345.9,
  latest_seq: 9,
} as Room

// Verbatim essential fields from the live smoke log (seq 1..9). Event ids intentionally keep
// their real non-UUID gateway forms (`dmessage:`/`dterminal:`/`dactivity:`).
const smokeEvents: RoomEvent[] = [
  {
    room_id: ROOM_ID, seq: 1, event_id: USER_EVENT, kind: 'message.user',
    actor: { id: 'desktop', kind: 'user' }, authority_epoch: 1,
    payload: { text: 'Reply with exactly: ROOM_OK then pass', thread_id: ROOM_ID },
    created_at: 1796632333.779776, idempotent: false,
  },
  {
    room_id: ROOM_ID, seq: 2, event_id: MEMBER_EVENT, kind: 'message.member',
    actor: { id: 'coach', kind: 'member', profile: 'coach' }, authority_epoch: 1,
    payload: {
      discussion_event_id: USER_EVENT, member_id: 'coach', member_index: 0, round_index: 0,
      task_id: 'dtask:baaeaf6e71a83de8ae8e86d8015092826987c1e30e3365b3', text: 'ROOM_OK\n\n(pass)',
      thread_id: ROOM_ID, turn_id: 'd1.r0.p0.s1.m232a566d030083ff4e325f37',
    },
    created_at: 1796632339.4237566, idempotent: false,
  },
  {
    room_id: ROOM_ID, seq: 3, event_id: 'dterminal:baaeaf6e71a83de8ae8e86d8015092826987c1e30e3365b3', kind: 'turn.settled',
    actor: { id: 'install:062c98fff7b445f69ecb1fdbee0a4183', kind: 'gateway' }, authority_epoch: 1,
    payload: {
      discussion_event_id: USER_EVENT, member_id: 'coach', member_index: 0, message_event_id: MEMBER_EVENT,
      passed: false, round_index: 0, seen_through_seq: 1, task_id: 'dtask:baaeaf6e71a83de8ae8e86d8015092826987c1e30e3365b3',
      thread_id: ROOM_ID, turn_id: 'd1.r0.p0.s1.m232a566d030083ff4e325f37',
    },
    created_at: 1796632339.4266577, idempotent: false,
  },
  {
    room_id: ROOM_ID, seq: 4, event_id: 'dmessage:547b4e0c9f8178604803f5b97168ce32bbb863bddbb4aece', kind: 'message.member',
    actor: { id: 'proofer', kind: 'member', profile: 'proofer' }, authority_epoch: 1,
    payload: {
      discussion_event_id: USER_EVENT, member_id: 'proofer', member_index: 1, round_index: 0,
      task_id: 'dtask:547b4e0c9f8178604803f5b97168ce32bbb863bddbb4aece', text: 'ROOM_OK',
      thread_id: ROOM_ID, turn_id: 'd1.r0.p1.s2.mfa92237975d7ad473ae67466',
    },
    created_at: 1796632343.7046373, idempotent: false,
  },
  {
    room_id: ROOM_ID, seq: 5, event_id: 'dterminal:547b4e0c9f8178604803f5b97168ce32bbb863bddbb4aece', kind: 'turn.settled',
    actor: { id: 'install:062c98fff7b445f69ecb1fdbee0a4183', kind: 'gateway' }, authority_epoch: 1,
    payload: {
      discussion_event_id: USER_EVENT, member_id: 'proofer', member_index: 1,
      message_event_id: 'dmessage:547b4e0c9f8178604803f5b97168ce32bbb863bddbb4aece',
      passed: false, round_index: 0, seen_through_seq: 2, task_id: 'dtask:547b4e0c9f8178604803f5b97168ce32bbb863bddbb4aece',
      thread_id: ROOM_ID, turn_id: 'd1.r0.p1.s2.mfa92237975d7ad473ae67466',
    },
    created_at: 1796632343.7077415, idempotent: false,
  },
  {
    room_id: ROOM_ID, seq: 6, event_id: `dactivity:${USER_EVENT}:silent_round`, kind: 'room.activity',
    actor: { id: 'install:062c98fff7b445f69ecb1fdbee0a4183', kind: 'gateway' }, authority_epoch: 1,
    payload: { discussion_event_id: USER_EVENT, reason_code: 'silent_round', status: 'settled', thread_id: ROOM_ID },
    created_at: 1796632343.733096, idempotent: false,
  },
  {
    room_id: ROOM_ID, seq: 7, event_id: 'room-stop:dc8b5ca5cb3fc24bf9974195667411a0', kind: 'room.stop_requested',
    actor: { id: 'install:062c98fff7b445f69ecb1fdbee0a4183', kind: 'gateway' }, authority_epoch: 1,
    payload: { cancel_id: 'ff6727b2-0bed-4e4c-921c-cd2851d6b3b3' }, created_at: 1796632344.267032, idempotent: false,
  },
  {
    room_id: ROOM_ID, seq: 8, event_id: '46673a96-5748-4b47-afe1-6f4bc53b0e77', kind: 'room.renamed',
    actor: { id: 'room-control', kind: 'system' }, authority_epoch: 1,
    payload: { name: 'bridge smoke 2026-12-07T08:32:13.614Z renamed' }, created_at: 1796632345.8230412, idempotent: false,
  },
  {
    room_id: ROOM_ID, seq: 9, event_id: 'a0634509-2e75-4ab4-98f7-719bffed581a', kind: 'room.context_set',
    actor: { id: 'room-control', kind: 'system' }, authority_epoch: 1,
    payload: { lead_member_id: '', notes: 'Created and removed by scripts/rooms-smoke.mjs.', purpose: 'Bridge API smoke test', routing: 'everyone' },
    created_at: 1796632345.8662558, idempotent: false,
  },
] as RoomEvent[]

function event(seq: number, kind: string, payload: Record<string, unknown>, actor: RoomEvent['actor'] = { kind: 'gateway', id: 'install:test' }): RoomEvent {
  return {
    room_id: ROOM_ID,
    seq,
    event_id: `test:${seq}`,
    kind,
    actor,
    authority_epoch: 1,
    payload,
    created_at: 1796631800 + seq,
    idempotent: false,
  } as RoomEvent
}

function memberMessage(seq: number, member: string, round: number, text: string, discussion = USER_EVENT): RoomEvent {
  return event(seq, 'message.member', {
    discussion_event_id: discussion,
    member_id: member,
    member_index: member === 'coach' ? 0 : 1,
    round_index: round,
    task_id: `dtask:${seq}`,
    text,
    thread_id: ROOM_ID,
    turn_id: `d1.r${round}.p0.s1.m${seq}`,
  }, { kind: 'member', id: member, profile: member })
}

// ── Projection from the captured smoke log ───────────────────────────────────
{
  const rows = projectRoomEvents(smokeEvents, room)
  const user = rows.find(row => row.role === 'user')
  t('user event becomes a user row with text and thread', user?.content?.includes('ROOM_OK') === true && user.threadId === ROOM_ID, JSON.stringify(user))
  t('user row uses the event sequence as its stable id', user?.id === 'r1' && user.seq === 1 && user.eventId === USER_EVENT, JSON.stringify(user))

  const coach = rows.find(row => row.role === 'assistant')
  t('member event becomes an attributed assistant row', coach?.speaker?.memberId === 'coach' && coach.speaker.handle === 'coach' && coach.speaker.displayName === 'coach', JSON.stringify(coach?.speaker))
  t('member attribution includes a valid deterministic room color', coach?.speaker?.colorIndex === colorIndexForMember(ROOM_ID, 'coach') && Number.isInteger(coach.speaker.colorIndex), JSON.stringify(coach?.speaker))
  t('member row carries room task/turn/thread identity', coach?.taskId === 'dtask:baaeaf6e71a83de8ae8e86d8015092826987c1e30e3365b3' && coach.turnId?.startsWith('d1.r0') && coach.discussionEventId === USER_EVENT, JSON.stringify(coach))
  const proofer = rows.find(row => row.role === 'assistant' && row.speaker?.memberId === 'proofer')
  t('the second real smoke member keeps separate attribution', proofer?.speaker?.handle === 'proofer' && proofer.memberIndex === 1 && proofer.content === 'ROOM_OK' && proofer.speaker.colorIndex === colorIndexForMember(ROOM_ID, 'proofer'), JSON.stringify(proofer?.speaker))
  t('turn.settled bookkeeping is not a visible transcript row', !rows.some(row => row.kind === 'turn.settled'), rows.map(row => row.kind).join(','))

  const activity = rows.find(row => row.kind === 'room.activity')
  const stop = rows.find(row => row.kind === 'room.stop_requested')
  const renamed = rows.find(row => row.kind === 'room.renamed')
  const context = rows.find(row => row.kind === 'room.context_set')
  t('activity/stop/rename/context project as dim system rows', [activity, stop, renamed, context].every(row => row?.role === 'system' && row.tone === 'room'), rows.map(row => `${row.kind}:${row.role}:${row.tone}`).join('|'))
  t('settled activity has a human summary and detail expansion', activity?.summary === 'Discussion settled' && activity.detail?.includes('silent_round') === true, JSON.stringify(activity))
}

{
  const withActorName = smokeEvents.map(row => row.seq === 2
    ? { ...row, actor: { ...row.actor, display_name: 'Coach · Smoke Lane' } } as RoomEvent
    : row)
  const coach = projectRoomEvents(withActorName, room).find(row => row.role === 'assistant')
  t('per-event actor display_name wins when the roster lacks one', coach?.speaker?.displayName === 'Coach · Smoke Lane', JSON.stringify(coach?.speaker))
}

{
  const failed = event(11, 'turn.failed', {
    discussion_event_id: USER_EVENT,
    member_id: 'proofer',
    member_index: 1,
    round_index: 0,
    error: 'proofreader model exploded',
    reason_code: 'member_error',
    task_id: 'dtask:failed-proof',
    thread_id: ROOM_ID,
    turn_id: 'd1.r0.p1.s1.mfail',
  }, { kind: 'member', id: 'proofer', profile: 'proofer' })
  const row = projectRoomEvents([failed], room)[0]
  t('failed turn is an error row carrying member identity', row.role === 'system' && row.tone === 'error' && row.speaker?.memberId === 'proofer', JSON.stringify(row))
  t('failed turn carries task_id for retry', row.taskId === 'dtask:failed-proof' && row.retry?.taskId === 'dtask:failed-proof' && row.detail?.includes('proofreader model exploded') === true, JSON.stringify(row))
}

{
  const bounded = event(12, 'room.activity', { status: 'bounded', reason_code: 'round_limit', discussion_event_id: USER_EVENT, thread_id: ROOM_ID })
  const row = projectRoomEvents([bounded], room)[0]
  t('bounded activity carries the exact continue identity', row.continueDiscussion?.discussionEventId === USER_EVENT && row.continueDiscussion.threadId === ROOM_ID, JSON.stringify(row))
}

{
  const routed = event(13, 'room.routed', {
    discussion_event_id: USER_EVENT, thread_id: ROOM_ID, member_ids: ['coach'], everyone: false, fallback: false, round_index: 1,
  })
  const rows = projectRoomEvents([routed], room)
  t('routing kinds collapse to detail system rows', rows[0]?.role === 'system' && rows[0].tone === 'routing' && rows[0].summary.includes('coach') && rows[0].detail?.includes('member_ids') === true, JSON.stringify(rows[0]))
}

{
  const first = memberMessage(20, 'coach', 0, 'round zero')
  const second = memberMessage(21, 'coach', 1, 'round one')
  const rows = projectRoomEvents([first, second], room)
  const separatorIndex = rows.findIndex(row => row.tone === 'round')
  const firstIndex = rows.findIndex(row => row.eventId === 'test:20')
  const secondIndex = rows.findIndex(row => row.eventId === 'test:21')
  t('round separator appears only at a round transition', separatorIndex > firstIndex && separatorIndex < secondIndex && rows.filter(row => row.tone === 'round').length === 1, rows.map(row => `${row.tone}:${row.seq}`).join('|'))
  t('round separator is one-based for people and zero-based in detail', rows[separatorIndex]?.summary === 'Round 2' && rows[separatorIndex]?.roundIndex === 1, JSON.stringify(rows[separatorIndex]))
}

{
  const midRound = { ...memberMessage(22, 'proofer', 1, 'mid-round'), payload: { ...memberMessage(22, 'proofer', 1, 'mid-round').payload, member_index: 1 } } as RoomEvent
  const rows = projectRoomEvents([midRound], room)
  t('a page starting mid-round does not invent a separator', !rows.some(row => row.tone === 'round'), rows.map(row => `${row.tone}:${row.seq}`).join('|'))
  const silentFirstPass = event(23, 'turn.settled', {
    discussion_event_id: USER_EVENT, thread_id: ROOM_ID, member_id: 'coach', member_index: 0, round_index: 1,
    passed: true, message_event_id: null, task_id: 'dtask:silent-round', turn_id: 'd1.r1.p0.s1.m23', seen_through_seq: 22,
  })
  const passRows = projectRoomEvents([silentFirstPass], room)
  t('a silent first turn still anchors its round separator', passRows.some(row => row.tone === 'round' && row.roundIndex === 1), JSON.stringify(passRows))
}

{
  const message = memberMessage(30, 'coach', 0, 'used a tool')
  const tools = event(31, 'turn.tools', {
    message_event_id: 'test:30', member_id: 'coach', tools: [{ name: 'terminal', status: 'complete', duration_s: 1.2 }], omitted: 2,
  })
  const rows = projectRoomEvents([message, tools], room)
  const assistant = rows.find(row => row.role === 'assistant')
  t('turn.tools folds onto its member message', assistant?.toolRecords?.[0]?.name === 'terminal' && assistant.toolsOmitted === 2, JSON.stringify(assistant))
  t('matched turn.tools does not become a duplicate row', !rows.some(row => row.kind === 'turn.tools'), rows.map(row => row.kind).join(','))
  const orphanRows = projectRoomEvents([{ ...tools, seq: 32, event_id: 'test:32', payload: { ...tools.payload, message_event_id: 'missing' } } as RoomEvent], room)
  t('orphaned tool activity remains available as a detail row', orphanRows[0]?.role === 'system' && orphanRows[0].summary === 'Tool activity', JSON.stringify(orphanRows[0]))
}

// ── Presence and pending-action projection ───────────────────────────────────
const driverStatus = {
  running: true,
  working: true,
  blocked: false,
  counts: { running: 1 },
  member_activity: [{ member_id: 'coach', status: 'running', thread_id: ROOM_ID, round_index: 0, started_at: 1796631690, tool: 'terminal', progress_at: 1796631695 }],
  pending_actions: [{
    kind: 'approval', member_id: 'coach', task_id: 'dtask:approval', execution_generation: 7, request_id: 'approval-request-1',
    approval: { description: 'Run the test suite', command: 'npm test', choices: ['once', 'deny'] },
  }],
  last_error: null,
} as unknown as RoomDriverStatus

{
  const presence = projectPresence(driverStatus, room)
  t('driver member_activity becomes a live presence block', presence.length === 1 && presence[0].speaker?.handle === 'coach' && presence[0].label.includes('terminal'), JSON.stringify(presence))
  t('presence keeps timing/thread identity', presence[0].threadId === ROOM_ID && presence[0].startedAt === 1796631690 && presence[0].progressAt === 1796631695, JSON.stringify(presence))

  const pending = projectPendingActions(driverStatus, room)
  const approvalRows = roomApprovalRows(pending, room)
  t('pending approval enriches member identity', pending[0]?.speaker && (pending[0].speaker as { memberId?: string }).memberId === 'coach', JSON.stringify(pending[0]))
  t('pending approval becomes the canonical approval tool-call shape', approvalRows.length === 1 && approvalRows[0].toolCalls?.[0]?.function.name === 'hermes_prompt_approval', JSON.stringify(approvalRows[0]))
  const args = JSON.parse(approvalRows[0]?.toolCalls?.[0]?.function.arguments ?? '{}')
  t('approval args carry exact room retry/approval identity', args.canonical === true && args.room === true && args.promptId === 'approval-request-1' && args.member_id === 'coach' && args.task_id === 'dtask:approval' && args.execution_generation === 7 && args.command === 'npm test', JSON.stringify(args))
}

// ── Forward and backward paging ──────────────────────────────────────────────
function numberedEvents(count: number, seqs?: number[]): RoomEvent[] {
  const list = seqs ?? Array.from({ length: count }, (_, index) => index + 1)
  return list.map(seq => event(seq, 'room.activity', { status: 'settled', thread_id: ROOM_ID }))
}

class FakeLogGateway {
  calls: Array<{ since: number; limit: number }> = []
  constructor(private readonly events: RoomEvent[], private readonly byteCapEvents = 0) {}
  async rpc<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    if (method !== 'groups.log') throw new Error(`unexpected ${method}`)
    const since = Number(params?.since_seq ?? 0)
    const limit = Number(params?.limit ?? 100)
    this.calls.push({ since, limit })
    const latest = Math.max(0, ...this.events.map(row => Number(row.seq)))
    const after = this.events.filter(row => Number(row.seq) > since).sort((a, b) => Number(a.seq) - Number(b.seq))
    const count = Math.max(1, Math.min(limit, this.byteCapEvents || limit))
    const page = after.slice(0, count)
    const cursor = page.length ? Number(page[page.length - 1].seq) : since
    return { events: page, cursor, latest_seq: latest, has_more: cursor < latest, authority: { gateway_id: 'install:test', epoch: 1 } } as T
  }
}

{
  const gateway = new FakeLogGateway(numberedEvents(10))
  const first = await readRoomLogForward(gateway as never, ROOM_ID, 0, 3, 500)
  t('forward page one returns events after sinceSeq in order', first.events.map(row => row.seq).join(',') === '1,2,3', first.events.map(row => row.seq).join(','))
  t('forward page one cursor and hasMore are correct', first.cursor === 3 && first.latestSeq === 10 && first.hasMore === true, JSON.stringify(first))
  const second = await readRoomLogForward(gateway as never, ROOM_ID, first.cursor, 3, 500)
  t('forward paging resumes without overlap', second.events.map(row => row.seq).join(',') === '4,5,6', second.events.map(row => row.seq).join(','))
  const last = await readRoomLogForward(gateway as never, ROOM_ID, 10, 3, 500)
  t('caught-up forward polling is empty at the cursor', last.events.length === 0 && last.cursor === 10 && last.hasMore === false, JSON.stringify(last))
}

{
  const gateway = new FakeLogGateway(numberedEvents(10), 1)
  const page = await readRoomLogForward(gateway as never, ROOM_ID, 0, 3, 500)
  t('byte-split gateway pages are followed until the requested count', page.events.map(row => row.seq).join(',') === '1,2,3' && gateway.calls.length === 3, `${page.events.map(row => row.seq).join(',')} calls=${gateway.calls.length}`)
}

{
  const gateway = new FakeLogGateway(numberedEvents(10))
  const latest = await readRoomLogBackward(gateway as never, ROOM_ID, 11, 3, 500)
  t('latest backward window reads the newest three events', latest.events.map(row => row.seq).join(',') === '8,9,10' && latest.hasOlder === true, latest.events.map(row => row.seq).join(','))
  const older = await readRoomLogBackward(gateway as never, ROOM_ID, 8, 3, 500)
  t('beforeSeq scrollback reads strictly older events', older.events.map(row => row.seq).join(',') === '5,6,7' && older.hasOlder === true, older.events.map(row => row.seq).join(','))
  const oldest = await readRoomLogBackward(gateway as never, ROOM_ID, 2, 3, 500)
  t('oldest scrollback page reaches seq 1 and has no older page', oldest.events.map(row => row.seq).join(',') === '1' && oldest.hasOlder === false, JSON.stringify(oldest))
}

{
  const gateway = new FakeLogGateway(numberedEvents(0, [1, 2, 10]))
  const page = await readRoomLogBackward(gateway as never, ROOM_ID, 11, 3, 500)
  t('backward paging expands across defensive sequence gaps', page.events.map(row => row.seq).join(',') === '1,2,10', page.events.map(row => row.seq).join(','))
}

// ── HTTP-facing handler contracts that fixtures alone cannot prove ──────────
async function invoke(path: string, body: unknown, gateway: { rpc: (method: string, params?: Record<string, unknown>) => Promise<unknown> }) {
  const answer: { status: number; body: unknown } = { status: 0, body: null }
  const deps: RoomsDeps = {
    core: { gateway },
    readBody: async () => JSON.stringify(body),
    json: (_res, status, responseBody) => { answer.status = status; answer.body = responseBody },
  }
  const handled = await handleRooms({ url: path, method: 'POST', headers: { host: 'rooms.test' } } as never, {} as never, path, deps)
  return { handled, ...answer }
}

const allMethods = [
  'groups.capabilities', 'groups.list', 'groups.state', 'groups.log', 'groups.create', 'groups.rename', 'groups.members.update',
  'groups.context', 'groups.disband', 'groups.send', 'groups.stop', 'groups.continue', 'groups.retry', 'groups.approve',
]

class HandlerGateway {
  updateCalls: Array<Record<string, unknown>> = []
  stateCalls = 0
  constructor(private readonly mode: 'admitted' | 'revision') {}
  async rpc<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    if (method === 'groups.capabilities') {
      return { driver: true, seatable_profiles: ['coach', 'proofer'], methods: allMethods, features: [], max_log_limit: 500 } as T
    }
    if (method === 'groups.send' && this.mode === 'admitted') {
      throw Object.assign(new Error('message text is not admissible'), { data: { admitted: false, reason: 'invalid_payload' } })
    }
    if (method === 'groups.state') {
      this.stateCalls += 1
      return { room: { ...room, revision: this.stateCalls === 1 ? 1 : 2 } } as T
    }
    if (method === 'groups.members.update') {
      this.updateCalls.push(params ?? {})
      if (this.updateCalls.length === 1) throw new Error('This Group Chat changed. Reopen Manage members and try again.')
      return { room: { ...room, revision: 2 } } as T
    }
    throw new Error(`unexpected ${method}`)
  }
}

{
  const gateway = new HandlerGateway('admitted')
  const response = await invoke('/api/rooms/send', { roomId: ROOM_ID, eventId: '123e4567-e89b-42d3-a456-426614174000', text: 'restore these words' }, gateway)
  const body = response.body as { admitted?: boolean; text?: string; eventId?: string; error?: string }
  t('handler owns only /api/rooms paths', response.handled === true)
  t('pre-commit admitted:false returns the exact words and event id', response.status === 400 && body.admitted === false && body.text === 'restore these words' && body.eventId === '123e4567-e89b-42d3-a456-426614174000', `${response.status} ${JSON.stringify(body)}`)
}
{
  const other = await invoke('/api/not-rooms', {}, new HandlerGateway('admitted'))
  t('handler returns false outside /api/rooms', other.handled === false)
}

{
  const gateway = new HandlerGateway('revision')
  const response = await invoke('/api/rooms/members', { roomId: ROOM_ID, members: ['coach', 'proofer'] }, gateway)
  t('membership revision conflict is retried exactly once', response.status === 200 && gateway.updateCalls.length === 2, `${response.status} updates=${gateway.updateCalls.length} ${JSON.stringify(response.body)}`)
  t('membership retry uses the freshly-read revision', gateway.updateCalls[1]?.expected_revision === 2, JSON.stringify(gateway.updateCalls))
  t('membership update preserves existing server-owned identities', JSON.stringify((gateway.updateCalls[1]?.members as Array<{ member_id?: string }> | undefined)?.map(member => member.member_id)) === JSON.stringify(['coach', 'proofer']), JSON.stringify(gateway.updateCalls[1]?.members))
}

{
  class StreamGateway extends HandlerGateway {
    handlers: Array<(event: any) => void> = []
    removed = 0
    constructor() { super('admitted') }
    onEvent(handler: (event: any) => void) {
      this.handlers.push(handler)
      return () => { this.removed += 1 }
    }
  }
  const gateway = new StreamGateway()
  const req = Object.assign(new EventEmitter(), { url: '/api/rooms/events', method: 'GET', headers: { host: 'rooms.test' } })
  const writes: string[] = []
  let head: unknown = null
  const res = {
    writeHead(status: number, headers: unknown) { head = { status, headers } },
    write(chunk: string) { writes.push(chunk); return true },
    on() { return res },
  }
  const handled = await handleRooms(req as never, res as never, '/api/rooms/events', {
    core: { gateway }, readBody: async () => '', json: () => {},
  })
  t('rooms events endpoint is a narrow SSE stream', handled === true && (head as { status?: number })?.status === 200 && writes[0] === 'retry: 1000\n\n', JSON.stringify(head))
  gateway.handlers[0]?.({ type: 'sessions.changed', payload: {} })
  gateway.handlers[0]?.({ type: 'groups.changed', payload: { room_ids: [ROOM_ID], broadcast_id: '1:2' } })
  t('only groups.changed is forwarded as SSE', writes.length === 2 && writes[1].includes('event: groups.changed') && writes[1].includes(ROOM_ID) && !writes[1].includes('sessions.changed'), writes.join('|'))
  req.emit('close')
  t('closing SSE removes the gateway listener', gateway.removed === 1, String(gateway.removed))
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
