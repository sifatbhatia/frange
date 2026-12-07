/**
 * Live hosted-room smoke test. Creates its own coach+proofer room, never touches an
 * existing one, exercises the narrow /api/rooms surface, prints the projection it
 * produces, and disbands only the room it created.
 *
 * Run from apps/bridge with:  npx tsx scripts/rooms-smoke.mjs
 *
 * If server.ts has been wired, the script uses the real /api/rooms routes. On a bridge
 * built before that wiring it starts a tiny local HTTP harness around handleRooms and
 * proxies gateway RPCs through the running bridge's /api/rpc, so the event-sourced room
 * behaviour being exercised is still the real gateway/bridge transport.
 */
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { handleRooms } from '../src/rooms.js'

const configPath = path.join(os.homedir(), '.hermes-companion', 'bridge.json')
const config = JSON.parse(readFileSync(configPath, 'utf8'))
const bridgeUrl = process.env.BRIDGE_URL || config.url || 'http://127.0.0.1:8787'
const token = process.env.BRIDGE_TOKEN || config.token

let failures = 0
function check(name, condition, detail = '') {
  if (condition) console.log(`PASS ${name}`)
  else {
    failures += 1
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const excerpt = (value, length = 120) => String(value ?? '').replace(/\s+/g, ' ').slice(0, length)

async function request(url, method, body) {
  const response = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let data = null
  try { data = await response.json() } catch { /* handled by callers through status */ }
  return { status: response.status, body: data }
}

async function proxiedRpc(method, params = {}, timeoutMs = 60_000) {
  const answer = await request(`${bridgeUrl}/api/rpc`, 'POST', { method, params, timeoutMs })
  if (answer.status !== 200) throw new Error(answer.body?.error || `bridge RPC ${method} failed with HTTP ${answer.status}`)
  return answer.body.result
}

function readBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', chunk => {
      data += chunk
      if (data.length > maxBytes) {
        reject(new Error('body too large'))
        req.destroy()
      }
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}
function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
  res.end(JSON.stringify(body))
}

async function startHarness() {
  const gateway = { rpc: proxiedRpc }
  const core = { gateway }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    if (req.headers.authorization !== `Bearer ${token}`) {
      json(res, 401, { error: 'unauthorized' })
      return
    }
    if (await handleRooms(req, res, url.pathname, { core, readBody, json })) return
    json(res, 404, { error: 'not found' })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return { server, url: `http://127.0.0.1:${port}` }
}

async function main() {
  const health = await request(`${bridgeUrl}/health`, 'GET')
  check('running bridge is healthy', health.status === 200 && health.body?.ok === true, JSON.stringify(health.body))

  let apiBase = bridgeUrl
  let harness = null
  const directProbe = await request(`${bridgeUrl}/api/rooms`, 'GET')
  if (directProbe.status === 404) {
    harness = await startHarness()
    apiBase = harness.url
    console.log('INFO /api/rooms is not wired in the running bridge; using the handleRooms smoke harness')
  } else {
    console.log('INFO using the running bridge /api/rooms routes')
  }

  const api = {
    list: () => request(`${apiBase}/api/rooms`, 'GET'),
    create: body => request(`${apiBase}/api/rooms`, 'POST', body),
    open: body => request(`${apiBase}/api/rooms/open`, 'POST', body),
    send: body => request(`${apiBase}/api/rooms/send`, 'POST', body),
    control: body => request(`${apiBase}/api/rooms/control`, 'POST', body),
    members: body => request(`${apiBase}/api/rooms/members`, 'POST', body),
    rename: body => request(`${apiBase}/api/rooms/rename`, 'POST', body),
    context: body => request(`${apiBase}/api/rooms/context`, 'POST', body),
    disband: body => request(`${apiBase}/api/rooms/disband`, 'POST', body),
  }

  let roomId = null
  try {
    const badCreate = await api.create({ name: 'bad smoke room', members: ['not a profile', 'coach'] })
    check('create rejects a profile that is not an identifier/seatable bot', badCreate.status === 400, `HTTP ${badCreate.status}: ${excerpt(badCreate.body?.error)}`)

    const missingEvent = await api.send({ roomId: 'room-missing', text: 'hello' })
    check('send requires a client-minted uuid eventId', missingEvent.status === 400, `HTTP ${missingEvent.status}`)

    const badControl = await api.control({ roomId: 'room-missing', action: 'rpc' })
    check('control rejects anything outside the narrow action set', badControl.status === 400, `HTTP ${badControl.status}`)

    const listedBefore = await api.list()
    check('GET /api/rooms answers with capability and room list', listedBefore.status === 200 && Array.isArray(listedBefore.body?.rooms), `HTTP ${listedBefore.status}`)
    console.log(`INFO seatable profiles: ${(listedBefore.body?.seatableProfiles || []).join(', ') || '(none advertised)'}`)
    console.log(`INFO room methods advertised: ${(listedBefore.body?.methods || []).filter(x => x.startsWith('groups.')).join(', ')}`)
    check('coach and proofer are seatable', ['coach', 'proofer'].every(profile => (listedBefore.body?.seatableProfiles || []).includes(profile)))

    const name = `bridge smoke ${new Date().toISOString()}`
    const created = await api.create({ name, members: ['coach', 'proofer'] })
    check('create coach+proofer room', created.status === 200 && typeof created.body?.room?.roomId === 'string', `HTTP ${created.status}: ${excerpt(created.body?.error)}`)
    roomId = created.body?.room?.roomId
    if (!roomId) throw new Error('smoke room was not created')
    console.log(`INFO created room ${roomId}`)
    check('create derives lowercase handles', ['coach', 'proofer'].every(handle => created.body.room.members.some(member => member.handle === handle && member.memberId === handle)))
    check('create returns deterministic per-member color indexes', created.body.room.members.every(member => Number.isInteger(member.colorIndex) && member.colorIndex >= 0 && member.colorIndex < 8))

    const initial = await api.open({ roomId, limit: 20 })
    check('open newly-created room', initial.status === 200, `HTTP ${initial.status}: ${excerpt(initial.body?.error)}`)
    console.log(`INFO initial change_events flag: ${initial.body?.changeEvents}`)
    check('initial open reports paging metadata', initial.body?.paging && Number.isInteger(initial.body.paging.cursor), JSON.stringify(initial.body?.paging))

    const eventId = randomUUID()
    const text = 'Reply with exactly: ROOM_OK then pass'
    const sent = await api.send({ roomId, eventId, text })
    check('send commits a user message', sent.status === 200 && sent.body?.ok === true, `HTTP ${sent.status}: ${excerpt(sent.body?.error)}`)
    check('send forces thread_id to the room id', sent.body?.event?.payload?.thread_id === roomId, JSON.stringify(sent.body?.event?.payload))
    check('send echoes the idempotency event id', sent.body?.clientEventId === eventId, sent.body?.clientEventId)

    let cursor = initial.body?.paging?.cursor ?? 0
    let memberRow = null
    let settledRow = null
    let lastPage = null
    const deadline = Date.now() + 240_000
    while (Date.now() < deadline && !settledRow) {
      await sleep(2_000)
      const page = await api.open({ roomId, sinceSeq: cursor, limit: 100 })
      if (page.status !== 200) {
        console.log(`INFO poll failed temporarily: HTTP ${page.status} ${excerpt(page.body?.error)}`)
        continue
      }
      lastPage = page.body
      const rows = page.body.rows || []
      memberRow = memberRow || rows.find(row => row.role === 'assistant' && row.speaker?.memberId === 'coach') || null
      settledRow = rows.find(row => row.kind === 'room.activity' && /settled|bounded/.test(String(row.detail || row.summary || ''))) || null
      if ((page.body.paging?.cursor ?? cursor) > cursor) cursor = page.body.paging.cursor
      if (rows.length) console.log(`INFO polled ${rows.length} projected row(s); cursor=${cursor}`)
    }
    check('a live coach member answer is projected with attribution', !!memberRow, 'timed out after 240s')
    if (memberRow) {
      console.log(`INFO member row: speaker=${memberRow.speaker?.displayName} handle=${memberRow.speaker?.handle} color=${memberRow.speaker?.colorIndex} text=${excerpt(memberRow.content)}`)
    }
    check('room rounds reach a terminal activity event', !!settledRow, 'timed out after 240s')
    if (settledRow) console.log(`INFO settled row: seq=${settledRow.seq} ${settledRow.summary} ${excerpt(settledRow.detail)}`)

    const stopped = await api.control({ roomId, action: 'stop' })
    check('stop control answers through the narrow API', stopped.status === 200 && stopped.body?.ok === true, `HTTP ${stopped.status}: ${excerpt(stopped.body?.error)}`)
    await sleep(1_500)

    const renamed = await api.rename({ roomId, name: `${name} renamed` })
    check('rename room', renamed.status === 200 && renamed.body?.room?.name?.endsWith('renamed'), `HTTP ${renamed.status}: ${excerpt(renamed.body?.error)}`)

    const contexted = await api.context({ roomId, purpose: 'Bridge API smoke test', notes: 'Created and removed by scripts/rooms-smoke.mjs.', routing: 'everyone' })
    check('set room context', contexted.status === 200 && contexted.body?.context?.purpose === 'Bridge API smoke test', `HTTP ${contexted.status}: ${excerpt(contexted.body?.error)}`)

    const members = await api.members({ roomId, members: ['coach', 'proofer'] })
    check('members.update accepts an unchanged full-roster replacement', members.status === 200 && members.body?.room?.members?.length === 2, `HTTP ${members.status}: ${excerpt(members.body?.error)}`)

    const finalOpen = await api.open({ roomId, limit: 100 })
    check('final open succeeds', finalOpen.status === 200, `HTTP ${finalOpen.status}: ${excerpt(finalOpen.body?.error)}`)
    const rows = finalOpen.body?.rows || []
    check('projection contains the user row', rows.some(row => row.role === 'user' && String(row.content || '').includes('ROOM_OK')))
    check('projection keeps stop/rename/context machinery as system rows', rows.some(row => row.role === 'system' && /Stop requested/.test(row.summary || '')) && rows.some(row => row.role === 'system' && /renamed|settings updated/i.test(row.summary || '')))
    check('open exposes live presence and pending-action blocks', Array.isArray(finalOpen.body?.presence) && Array.isArray(finalOpen.body?.pendingActions))
    console.log(`INFO final change_events flag: ${finalOpen.body?.changeEvents}`)
    console.log(`INFO final paging: ${JSON.stringify(finalOpen.body?.paging)}`)

    const latestWindow = await api.open({ roomId, limit: 3 })
    const latestRows = latestWindow.body?.rows || []
    check('latest window returns a bounded page', latestWindow.status === 200 && (latestWindow.body?.paging?.limit ?? 0) === 3, `HTTP ${latestWindow.status}`)
    const oldest = latestWindow.body?.paging?.oldestSeq
    if (oldest && oldest > 1) {
      const older = await api.open({ roomId, beforeSeq: oldest, limit: 3 })
      const olderNewest = older.body?.paging?.newestSeq ?? 0
      check('beforeSeq scrollback returns only older events', older.status === 200 && olderNewest < oldest, `older newest=${olderNewest}, boundary=${oldest}, HTTP ${older.status}`)
      check('scrollback marks newer history', older.body?.paging?.hasNewer === true, JSON.stringify(older.body?.paging))
    } else {
      console.log('INFO not enough events to exercise beforeSeq scrollback')
    }

    const rawLog = await proxiedRpc('groups.log', { room_id: roomId, since_seq: 0, limit: 500, include_disbanded: true })
    const counts = {}
    for (const event of rawLog.events || []) counts[event.kind] = (counts[event.kind] || 0) + 1
    console.log(`INFO raw event kinds: ${JSON.stringify(counts)}`)
    console.log(`INFO raw latest_seq=${rawLog.latest_seq} cursor=${rawLog.cursor} has_more=${rawLog.has_more}`)
    const toolEvent = (rawLog.events || []).find(event => event.kind === 'turn.tools')
    if (toolEvent) console.log(`INFO first turn.tools payload keys: ${Object.keys(toolEvent.payload || {}).sort().join(',')}`)

    console.log('\nTRANSCRIPT PROJECTION')
    for (const row of rows) {
      if (row.role === 'user') console.log(`USER    seq=${row.seq ?? '-'} ${excerpt(row.content)}`)
      else if (row.role === 'assistant' && row.toolCalls) console.log(`APPROVAL id=${row.id} ${excerpt(row.toolCalls[0]?.function?.arguments)}`)
      else if (row.role === 'assistant') console.log(`MEMBER  seq=${row.seq ?? '-'} ${row.speaker?.displayName || '?'}#${row.speaker?.colorIndex ?? '?'} ${excerpt(row.content)}`)
      else console.log(`SYSTEM  seq=${row.seq ?? '-'} [${row.tone || 'room'}] ${row.summary || ''}${row.detail ? ` — ${excerpt(row.detail, 90)}` : ''}`)
    }
    if (!rows.length) console.log('(no rows)')
  } finally {
    if (roomId) {
      try {
        await api.control({ roomId, action: 'stop' })
      } catch { /* best effort cleanup */ }
      const disbanded = await api.disband({ roomId })
      check('disband only the smoke room', disbanded.status === 200 && disbanded.body?.ok === true, `HTTP ${disbanded.status}: ${excerpt(disbanded.body?.error)}`)
      console.log(`INFO disbanded smoke room ${roomId}`)
    }
    if (harness) await new Promise(resolve => harness.server.close(resolve))
  }

  console.log(failures ? `\nSMOKE FAIL (${failures})` : '\nSMOKE PASS')
  process.exit(failures ? 1 : 0)
}

main().catch(error => {
  console.error('SMOKE ERROR', error)
  process.exit(1)
})
