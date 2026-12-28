/**
 * Playwright smoke for the browser app. Local fixtures only — nothing here ever pairs with,
 * sends to, or interrupts a real bridge. Run: node apps/web/smoke.mjs
 */
import { chromium } from 'playwright-core'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const dist = path.join(root, 'dist')
const shots = path.join(os.tmpdir(), 'interfrange-web')
fs.mkdirSync(shots, { recursive: true })

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' }
const server = http.createServer((req, res) => {
  const clean = decodeURIComponent((req.url || '/').split('?')[0])
  let file = path.join(dist, clean === '/' ? 'index.html' : clean)
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html')
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' })
  fs.createReadStream(file).pipe(res)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const appUrl = `http://127.0.0.1:${server.address().port}`

const results = []
const check = (name, condition, detail = '') => {
  results.push({ name, ok: !!condition, detail })
  console.log(`${condition ? 'ok' : 'FAIL'} — ${name}${condition ? '' : ` (${detail})`}`)
}

const sse = events => events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify(data ?? {})}\n`).join('\n') + '\n'

// A real, deliberately held response lets the test inspect and interact with
// partial replies. No live bridge is contacted, even if a route is missing.
const streams = new Map()
const terminalCursors = []
const fixture = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', appUrl)
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type')
  if (req.method === 'OPTIONS') return res.end()
  const id = new URL(req.url, appUrl).pathname
  if (req.headers.authorization !== 'Bearer test-token' || !['/copilotkit/agent/hermes/run', '/api/terminal/stream', '/api/frange/events'].includes(id)) {
    res.writeHead(404).end()
    return
  }
  req.resume()
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  res.write(': ready\n\n')
  streams.set(id, res)
  res.on('close', () => { if (streams.get(id) === res) streams.delete(id) })
  if (id === '/api/terminal/stream') {
    const cursor = Number(new URL(req.url, appUrl).searchParams.get('after'))
    terminalCursors.push(cursor)
    res.write(sse([['chunk', { seq: 1, data: 'Test terminal ready\r\n' }]]))
    if (cursor === 1) res.write(sse([['chunk', { seq: 2, data: 'Output after reconnect\r\n' }]]))
  }
  if (id.endsWith('/run')) res.write(sse([['RUN_STARTED', {}], ['CUSTOM', { name: 'hermes.thinking', value: { text: 'Reading notes' } }]]))
})
await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve))
const BRIDGE = `http://127.0.0.1:${fixture.address().port}`

// --- mock bridge state -------------------------------------------------
const state = {
  paired: false,
  runs: [],
  statusCalls: 0,
  modelPosts: [],
  confirmAnswered: false,
  openFulls: 0,
  steerPosts: [],
  promptAnswers: [],
  cachedOpen: false,
  droppedThreads: new Set(),
  uploads: [],
  uploadFails: false,
  fusionPosts: [],
  fusionConfirms: [],
  fusion: null,
  fusionRouteModel: '',
  fusionRouteProvider: '',
  modelGets: 0,
  statusCounts: {},
  statusIds: [],
  fullIds: [],
  inputs: [], frames: [], snapshots: 0, effort: 'low', agentStarts: [], terminal: [], interrupts: [], lazy: [],
}
const sessions = [
  { id: 'thread-a', title: 'Alpha conversation', last_active_at: Math.floor(Date.now() / 1000) - 120, running: false },
  { id: 'thread-b', title: 'Beta conversation', last_active_at: Math.floor(Date.now() / 1000) - 4000, running: false },
  { id: 'long', title: 'Long history' },
  { id: 'handoff', title: 'Handoff replay' },
  { id: 'rich', title: 'Research notes' },
  { id: 'spare', title: 'Unused fixture' },
]
const deletions = []
const scheduleChanges = []
let holdCatalog
const card = {
  status: 'ready', initialHeight: 75,
  css: 'body{padding:16px} button{color:var(--frange-accent);background:none;border:1px solid var(--frange-border);padding:8px 12px;border-radius:6px}',
  html: `<div style="min-height:108px"><h3>Two options</h3><button onclick="sendPrompt('Compare these')">Compare</button> <button onclick="openLink('https://example.com/guide')">Reference</button></div>`,
  jsExpressions: { first: 'sendPrompt("Do not send")', second: '(() => { throw Error("private detail") })()' },
}
const rich = [
  { id: 'question', role: 'user', content: 'Review the draft.\n\n[Companion app] hidden instructions' },
  { id: 'call', role: 'assistant', toolCalls: [
    { id: 'find', function: { name: 'web_search', arguments: '{"query":"Railway timetables and booking rules"}' } },
    { id: 'plan', function: { name: 'todo_list', arguments: '{"todos":[{"content":"Check the timetable","status":"pending"}]}' } },
    { id: 'read', function: { name: 'skill_view', arguments: '{"name":"field-notes","file_path":"references/journeys.md"}' } },
  ] },
  { id: 'result', role: 'tool', toolCallId: 'find', contentPending: true },
  { id: 'plan-result', role: 'tool', toolCallId: 'plan', content: '{"todos":[{"content":"Check the timetable","status":"completed"},{"content":"Compare the two routes","status":"in_progress"}]}' },
  { id: 'read-result', role: 'tool', toolCallId: 'read', content: '{"content":"# Planning a journey\\n\\nAllow enough time to change platforms."}' },
  { id: 'summary', role: 'assistant', content: '## Review\n\n**Two** changes:\n\n| File | Status |\n|:---|:---|\n| Notes | Updated |\n\n```ts\nconst done = true\n```\n\n[Notes](frange-media:file1?n=notes.txt&t=text%2Fplain)' },
  { id: 'card', role: 'activity', activityType: 'open-generative-ui', activityContent: card },
  { id: 'saved', role: 'activity', activityType: 'hermes-browser-live', activityContent: { title: 'Previous step', sessionId: 'test', active: false, snapshotUrl: '/api/media/saved' } },
]
const historyA = {
  threadId: 'thread-a', running: false,
  info: { model: 'claude-opus-4.6', provider: 'anthropic', title: 'Alpha conversation' },
  messages: [
    { id: 'h1', role: 'user', content: 'earlier question' },
    { id: 'h2', role: 'assistant', content: 'earlier answer' },
  ],
}
const handoff = JSON.parse(fs.readFileSync(path.join(root, '../windows.tests/Fixtures/thread-open-tool.json'), 'utf8'))
const roomFixture = JSON.parse(fs.readFileSync(path.join(root, '../windows.tests/Fixtures/room-open-live.json'), 'utf8'))
const roomId = roomFixture.room.roomId
const roomPosts = []
const roomReads = []
const roomControls = []
const createdRooms = []
let directoryState = 'ready'
let holdDirectory
let agentModel = 'local/a'
const seatableProfiles = ['producer', 'builder', 'designer', 'critic', 'editor', 'writer', 'reader']
let roomRequest = false
let roomWorking = false

let browser
try {
  browser = await chromium.launch({ headless: true })
} catch {
  browser = await chromium.launch({ channel: 'msedge', headless: true })
}

const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', error => { errors.push(error.message); console.log('pageerror:', error.message) })
page.setDefaultTimeout(8000)

// Route mocks — everything the bridge would answer.
await page.route(`${BRIDGE}/**`, async route => {
  const url = new URL(route.request().url())
  const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const authed = (route.request().headers().authorization || '') === 'Bearer test-token'

  if (url.pathname === '/health') return json({ ok: true, gateway: true })
  if (!authed) return json({ error: 'unauthorized' }, 401)
  if (url.pathname === '/api/automation') return json({ items: [
    { kind: 'cron', id: 'cron:review', profile: 'studio', title: 'Daily review', enabled: !scheduleChanges.length, status: scheduleChanges.length ? 'paused' : 'active', schedule: 'Every weekday' },
    { kind: 'kanban', id: 'kanban:notes:25', boardSlug: 'notes', title: 'Check references', status: 'todo' },
  ] })
  if (url.pathname === '/api/automation/cron') {
    const body = route.request().postDataJSON()
    if (!body.name || !['pause', 'resume'].includes(body.action) || Object.keys(body).some(key => !['name', 'profile', 'action'].includes(key))) {
      return json({ error: 'invalid cron action or parameters' }, 400)
    }
    scheduleChanges.push(body)
    return json({ source: 'cron' })
  }
  if (url.pathname === '/api/sessions/delete') {
    const { sessionId } = route.request().postDataJSON()
    deletions.push(sessionId)
    return json({ ok: sessionId === 'spare' })
  }
  if (url.pathname === '/api/frange/events' || url.pathname === '/api/terminal/stream') return route.continue()
  if (url.pathname === '/api/rooms') {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON()
      createdRooms.push(body)
      return json({ room: { roomId: 'fixture-new', name: body.name, members: body.members.map(handle => ({ handle })) } })
    }
    if (directoryState === 'failed') return json({ error: 'Unavailable' }, 502)
    if (holdDirectory) {
      const hold = holdDirectory
      holdDirectory = undefined
      hold.started()
      await hold.wait
      await json({ rooms: [], seatableProfiles })
      hold.finished()
      return
    }
    return json({ rooms: directoryState === 'empty' ? [] : [roomFixture.room], seatableProfiles })
  }
  if (url.pathname.startsWith('/api/rooms/')) {
    const body = route.request().postDataJSON()
    if (body.roomId === 'fixture-new' && url.pathname.endsWith('/open')) {
      return json({ room: { roomId: 'fixture-new', name: createdRooms[0].name }, rows: [], paging: { latestSeq: 0 } })
    }
    if (body.roomId !== roomId) return json({ error: 'Wrong room' }, 404)
    if (url.pathname.endsWith('/send')) {
      roomPosts.push(body)
      roomWorking = true
      return json({ ok: true, accepted: true })
    }
    if (url.pathname.endsWith('/control') && body.action === 'stop') {
      roomWorking = false
      return json({ ok: true })
    }
    if (url.pathname.endsWith('/control') && body.action === 'approve') {
      roomControls.push(body)
      roomRequest = false
      return json({ ok: true })
    }
    if (url.pathname.endsWith('/open')) {
      roomReads.push(body)
      const all = [...roomFixture.rows, ...roomPosts.map((post, i) => ({
        id: post.eventId, role: 'user', seq: roomFixture.paging.cursor + i + 1, content: post.text,
      }))]
      const latestSeq = all.at(-1).seq
      const rows = all.filter(row => row.seq > (body.sinceSeq ?? 0))
      if (roomRequest) rows.push({
        role: 'assistant', id: 'approval-req9', taskId: 'task9', speaker: { memberId: 'builder', displayName: 'Builder' },
        toolCalls: [{ function: { name: 'hermes_prompt_approval', arguments: JSON.stringify({
          request_id: 'req9', execution_generation: 4, description: 'Inspect draft?', choices: ['once', { value: 'deny' }],
        }) } }],
      })
      return json({ room: roomFixture.room, driver: { working: roomWorking, blocked: roomRequest },
        pendingActions: roomRequest ? [{ request_id: 'req9' }] : [], paging: { cursor: latestSeq, latestSeq },
        rows: body.statusOnly ? [] : rows })
    }
  }
  if (url.pathname === '/api/threads/interrupt') {
    state.interrupts.push(route.request().postDataJSON())
    return json({ ok: state.interrupts.length > 1 })
  }
  if (url.pathname === '/api/agents') return json({ projects: [{ name: 'Studio' }], agents: [
    { id: 'acp', name: 'Code review', available: true, transport: 'acp' },
    { id: 'term', name: 'Console', available: true, transport: 'terminal' },
  ] })
  if (url.pathname === '/api/agents/threads') {
    if (route.request().method() === 'GET') return json({ threads: [] })
    const body = route.request().postDataJSON()
    state.agentStarts.push(body)
    return json({ threadId: `agent-${body.agentId}`, agent: body.agentId, project: body.project || 'Scratch' })
  }
  if (url.pathname.startsWith('/api/terminal/')) {
    state.terminal.push({ path: url.pathname, ...route.request().postDataJSON() })
    return json({ ok: true, pid: 42 })
  }
  if (url.pathname === '/api/threads/tool-result') {
    state.lazy.push(Object.fromEntries(url.searchParams))
    return json({ content: JSON.stringify({ data: { web: [
      { title: 'Service timetable', url: 'https://example.org/trains', description: 'Direct trains and connections from the main station.' },
      { title: 'Changing a reservation', url: 'https://example.net/booking', description: 'How to move a booking to a later departure.' },
    ] } }) })
  }
  if (url.pathname === '/api/media/file1') return route.fulfill({ contentType: 'text/plain', body: 'saved notes' })
  if (url.pathname === '/api/browser/live/test/input') {
    state.inputs.push(route.request().postDataJSON())
    return json({ ok: true })
  }
  if (url.pathname === '/api/browser/live/test/frame' || url.pathname === '/api/media/saved') {
    if (url.pathname.endsWith('frame')) state.frames.push(Object.fromEntries(url.searchParams))
    else state.snapshots++
    return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="170"><rect width="640" height="170" fill="#191816"/><text x="30" y="92" font-size="22" fill="#8db8e8">Preview of the reading list</text></svg>',
      headers: { 'X-Browser-Seq': String(state.frames.length), 'Access-Control-Expose-Headers': 'X-Browser-Seq' } })
  }

  if (url.pathname === '/api/bots' && route.request().method() === 'GET') {
    if (!state.paired) return json({ error: 'unauthorized' }, 401)
    return json({ bots: [{ name: 'researcher', title: 'Researcher' }] })
  }
  if (url.pathname === '/api/bots/open' && route.request().method() === 'POST') {
    const body = route.request().postDataJSON()
    if (body.profile !== 'researcher') return json({ error: 'Wrong profile' }, 404)
    if (state.droppedThreads.has('bot-thread-1')) {
      if (body.statusOnly) {
        state.statusIds.push('bot:researcher')
        return json({ threadId: 'bot-thread-1', running: state.statusIds.filter(id => id === 'bot:researcher').length < 2, messages: [] })
      }
      return json({ threadId: 'bot-thread-1', running: false, messages: [
        { id: 'bot-response', role: 'assistant', content: 'Researcher finished remotely.' },
      ] })
    }
    return json({
      threadId: 'bot-thread-1', running: false,
      info: { model: 'claude-opus-4.6', provider: 'anthropic', title: 'Researcher' },
      messages: [],
      prompts: [{ kind: 'approval', prompt_id: 'bp-1', question: 'Allow web search?', choices: ['once', 'deny'], execution_generation: 7 }],
    })
  }
  if (url.pathname === '/api/threads/steer' && route.request().method() === 'POST') {
    const body = JSON.parse(route.request().postData() || '{}')
    state.steerPosts.push(body)
    if (state.steerPosts.length === 1) return json({ status: 'rejected', reason: 'The turn cannot take a note right now.' })
    return json({ status: 'queued' })
  }
  if (url.pathname === '/api/prompts/respond' && route.request().method() === 'POST') {
    state.promptAnswers.push(JSON.parse(route.request().postData() || '{}'))
    return json({ ok: true })
  }
  if (url.pathname === '/api/sessions') return json({ sessions: sessions.filter(item => !deletions.includes(item.id) &&
    item.title.toLowerCase().includes((url.searchParams.get('query') || '').toLowerCase())), next_cursor: undefined })
  if (url.pathname === '/api/threads/open' && route.request().method() === 'POST') {
    const body = JSON.parse(route.request().postData() || '{}')
    if (body.sessionId === 'agent-acp') return json({ threadId: body.sessionId, messages: [], running: false,
      info: { model: agentModel }, agent: { name: 'Code review', transport: 'acp' } })
    if (body.statusOnly) {
      state.statusCalls++
      state.statusIds.push(body.sessionId)
      state.statusCounts[body.sessionId] = (state.statusCounts[body.sessionId] ?? 0) + 1
      const droppedHere = state.droppedThreads.has(body.sessionId)
      const remoteRunning = body.sessionId === 'thread-b' ? true : droppedHere && state.statusCounts[body.sessionId] <= 2
      const fusionModel = state.fusionRouteModel || (state.fusion ? state.fusion.lead.model : '')
      const model = fusionModel || (state.confirmAnswered ? 'claude-sonnet-4.6' : 'claude-opus-4.6')
      const provider = state.fusionRouteProvider || 'anthropic'
      return json({ threadId: body.sessionId, running: remoteRunning, messages: [], info: { model, provider, reasoning_effort: state.effort, fusion_routing: !!(state.fusion || state.fusionRouteModel) } })
    }
    state.openFulls++
    state.fullIds.push(body.sessionId)
    if (state.cachedOpen) return json({ ...historyA, offlineFallback: true })
    if (body.sessionId === 'handoff') return json(handoff)
    if (body.sessionId === 'long') return json({ threadId: 'long', running: false, messages: Array.from({ length: 10000 }, (_, i) => ({
      id: `h-${i}`, role: i % 2 ? 'assistant' : 'user', content: `History line ${i}.`,
    })) })
    if (body.sessionId === 'rich') return json({ threadId: 'rich', sessionId: 'stored', messages: rich, running: false })
    if (body.sessionId.startsWith('agent-')) return json({ threadId: body.sessionId, messages: [], running: false,
      agent: { id: 'freebuff', name: 'Console', transport: 'terminal' } })
    if (body.sessionId === 'thread-b') {
      return json({ threadId: 'thread-b', running: true, info: { model: 'claude-opus-4.6', provider: 'anthropic', title: 'Beta conversation' },
        messages: [{ id: 'b1', role: 'user', content: 'beta question' }, { id: 'b2', role: 'assistant', content: 'beta answer' }] })
    }
    return json({ ...historyA, threadId: body.sessionId })
  }
  if (url.pathname === '/api/threads/model' && route.request().method() === 'GET') {
    if (url.searchParams.get('threadId') === 'agent-acp') return json({ model: agentModel, agentModels: [
      { value: 'local/a', name: 'Fast' }, { value: 'local/b-900k', name: 'Careful' },
    ] })
    state.modelGets++
    if (holdCatalog) await holdCatalog.promise
    return json({ model: 'claude-sonnet-4.6', provider: 'anthropic', reasoning_effort: state.effort,
      providers: [{ slug: 'anthropic', models: ['claude-opus-4.6', 'claude-sonnet-4.6'],
        capabilities: { 'claude-sonnet-4.6': { reasoning: true, reasoning_efforts: ['low', 'high'] } } }] })
  }
  if (url.pathname === '/api/threads/reasoning') {
    state.effort = route.request().postDataJSON().effort
    return json({ ok: true })
  }
  if (url.pathname === '/api/uploads' && route.request().method() === 'POST') {
    if (state.uploadFails) return json({ error: 'too large' }, 413)
    const body = JSON.parse(route.request().postData() || '{}')
    state.uploads.push(body)
    return json({ id: `up-${state.uploads.length}`, size: Buffer.from(body.base64 || '', 'base64').length })
  }
  if (url.pathname === '/api/threads/fusion' && route.request().method() === 'POST') {
    const body = JSON.parse(route.request().postData() || '{}')
    if (body.confirmRoute) {
      state.fusionConfirms.push(body)
      if (body.confirm !== 'rtok-1' || !body.model || !body.provider) return json({ error: 'invalid confirmation' }, 409)
      state.fusionRouteModel = body.model
      state.fusionRouteProvider = body.provider
      return json({ ok: true, route: body.confirmRoute, model: body.model, provider: body.provider })
    }
    state.fusionPosts.push(body)
    if (!body.confirm) {
      return json({ status: 'confirmation_required', confirm: 'ftok-enable', confirm_message: 'Enable Fusion routing for this conversation?' })
    }
    state.fusion = body.enabled ? { lead: body.lead, sidekick: body.sidekick } : null
    if (!state.fusion) state.fusionRouteModel = ''
    return json({ ok: true, enabled: body.enabled, lead: body.lead, sidekick: body.sidekick })
  }
  if (url.pathname === '/api/threads/model' && route.request().method() === 'POST') {
    const body = JSON.parse(route.request().postData() || '{}')
    if (body.threadId === 'agent-acp') {
      if (body.provider || body.reasoning || body.model !== 'local/b-900k') return json({ error: 'Unexpected model' }, 409)
      agentModel = body.model
      return json({ ok: true })
    }
    state.modelPosts.push(body)
    if (!body.confirm) {
      return json({ status: 'confirmation_required', confirm: 'tok-1', confirm_message: 'Switch this conversation to the smaller model?' })
    }
    state.confirmAnswered = true
    state.effort = body.reasoning
    return json({ ok: true, info: { model: body.model, provider: body.provider } })
  }
  if (url.pathname === '/copilotkit/agent/hermes/run' && route.request().method() === 'POST') {
    state.runs.push(JSON.parse(route.request().postData() || '{}'))
    const text = state.runs[state.runs.length - 1]?.messages?.[0]?.content
    const textString = typeof text === 'string' ? text : Array.isArray(text) ? text.map(part => part?.text ?? '').join('') : ''
    if (textString.startsWith('hold stream')) return route.continue()
    if (textString === 'reject message') return route.fulfill({ contentType: 'text/event-stream', body: sse([['RUN_ERROR', { message: 'Rejected by fixture.' }]]) })
    const dropped = textString.includes('drop')
    if (dropped) state.droppedThreads.add(state.runs[state.runs.length - 1]?.threadId)
    const first = !dropped
    let events
    if (textString.includes('fusion challenge')) {
      events = [
        ['RUN_STARTED', {}],
        ['RUN_ERROR', {
          code: 'FUSION_NOT_APPLIED',
          message: 'Fusion not applied: Fusion picked sidekick · side-m but Hermes needs confirmation before switching — confirm the switch, then send again. Message not sent.',
          fusionConfirmation: {
            route: 'sidekick', model: 'side-m', provider: 'side-p', confirm: 'rtok-1',
            confirm_message: 'Fusion wants to switch this turn to side-m on side-p. The full gateway warning: this changes which model answers, may cost differently, and applies to this turn only.',
          },
        }, true],
      ]
    } else if (textString.includes('fusion route')) {
      events = [
        ['RUN_STARTED', {}],
        ['CUSTOM', { name: 'hermes.fusion.route', value: { route: 'lead', model: 'lead-m', provider: 'lead-p' } }],
        ['TEXT_MESSAGE_CONTENT', { delta: 'routed answer' }],
        ['CUSTOM', { name: 'hermes.turn.metrics', value: { inputTokens: 100, outputTokens: 10, durationMs: 900, model: 'lead-m', provider: 'lead-p' } }],
        ['RUN_FINISHED', {}, true],
      ]
    } else if (first) {
      events = [
        ['RUN_STARTED', {}],
        ['TEXT_MESSAGE_CONTENT', { delta: 'héllo' }],
        ['TEXT_MESSAGE_CONTENT', { delta: ' — unicode 👋😀 café' }],
        ['CUSTOM', { name: 'hermes.turn.metrics', value: { inputTokens: 1200, outputTokens: 80, cacheReadTokens: 900, cacheHitPct: 75, durationMs: 2400 } }],
        ['RUN_FINISHED', {}, true],
      ]
    } else {
      events = [
        // Accepted, then the stream drops without any terminal event.
        ['RUN_STARTED', {}],
        ['TEXT_MESSAGE_CONTENT', { delta: 'partial' }],
      ]
    }
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse(events) })
  }
  if (url.pathname === '/api/rpc' && route.request().method() === 'POST') {
    const body = JSON.parse(route.request().postData() || '{}')
    if (body.method === 'complete.slash') return json({ result: { items: [{ text: '/status' }] } })
    if (body.method === 'slash.exec') return json({ result: { output: 'Local status: ready' } })
    if (body.method === 'subagent.list') {
      return json({ result: { subagents: [{ subagent_id: 'sub-1', goal: 'Research the topic', status: 'running', started_at: Math.floor(Date.now() / 1000) - 9, last_tool: 'web_search', model: 'claude-sonnet-4.6' }] } })
    }
    if (body.method === 'subagent.tail') {
      return json({ result: { subagent_id: 'sub-1', available: true, text: 'reading three sources…', truncated: false } })
    }
    return json({ result: {} })
  }
  return json({ error: 'not mocked' }, 404)
})

// --- 1. auth rejection ---------------------------------------------------
await page.goto(appUrl)
await page.evaluate(() => document.fonts.ready)
await page.waitForTimeout(2150) // The supplied opening ident draws the letters over 2.06 s.
check('animated lockup loads in the production bundle', await page.locator('.lockup img').evaluate(img => img.naturalWidth > 0))
await page.screenshot({ path: path.join(shots, 'pairing-1440.png') })
const pointsToError = field => page.locator(`#bridge-${field}`).evaluate(input => {
  const error = document.getElementById(input.getAttribute('aria-describedby'))
  return document.activeElement === input && input.getAttribute('aria-invalid') === 'true' &&
    error?.role === 'alert' && error.textContent.length > 0
})
await page.fill('#bridge-address', '')
await page.click('.connect-btn')
check('empty address receives focus and its validation message', await pointsToError('address'))
await page.fill('#bridge-address', BRIDGE)
check('editing the address clears its validation state', await page.locator('.pairing-error, [aria-invalid=true]').count() === 0)
await page.click('.connect-btn')
check('missing token receives focus without erasing the address', await pointsToError('token') &&
  await page.inputValue('#bridge-address') === BRIDGE)
await page.fill('#bridge-token', 'test-token')
check('editing the token clears its validation state', await page.locator('.pairing-error, [aria-invalid=true]').count() === 0)
await page.fill('#bridge-address', 'not a host')
await page.click('.connect-btn')
check('malformed address leaves the masked token intact', await pointsToError('address') &&
  await page.inputValue('#bridge-token') === 'test-token')
let remoteRequests = 0
await page.route('http://bridge.test:8788/**', route => { remoteRequests++; return route.abort() })
await page.fill('#bridge-address', 'http://bridge.test:8788')
await page.click('.connect-btn')
check('a local preview also requires HTTPS before contacting a remote bridge', remoteRequests === 0 &&
  await pointsToError('address') && (await page.locator('[role=alert]').textContent()).includes('HTTPS'))
// Simulate a paste inside the headless page without reading or changing the OS clipboard.
await page.locator('#bridge-address').evaluate((input, address) => {
  const clipboardData = new DataTransfer()
  clipboardData.setData('text/plain', `hc://pair?host=${encodeURIComponent(address)}&token=test-token`)
  input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
}, BRIDGE)
check('pasting a pairing link separates the address and masked token before connecting',
  await page.inputValue('#bridge-address') === BRIDGE && await page.inputValue('#bridge-token') === 'test-token' &&
  await page.getAttribute('#bridge-token', 'type') === 'password' &&
  (await page.locator('[role=status]').textContent()).includes('Check the bridge address'))
await page.click('.connect-btn')
await page.waitForSelector('.pairing-error', { timeout: 5000 })
check('auth rejection identifies the token, not the address', await pointsToError('token') &&
  !(await page.getAttribute('#bridge-address', 'aria-invalid')))
await page.route(`${BRIDGE}/health`, route => route.fulfill({ status: 503, body: '{}' }), { times: 1 })
await page.click('.connect-btn')
await page.getByRole('alert').filter({ hasText: /503/ }).waitFor()
check('a bridge outage keeps both fields intact and neither invalid', await page.locator('[aria-invalid=true]').count() === 0 &&
  await page.inputValue('#bridge-address') === BRIDGE && await page.inputValue('#bridge-token') === 'test-token')

// --- 2. successful pairing + open A, draft, B, back ----------------------
state.paired = true
await page.click('.connect-btn')
await page.waitForSelector('.rail', { timeout: 5000 })
await page.getByRole('button', { name: 'Start Console' }).waitFor()
const refreshRooms = page.getByRole('button', { name: 'Refresh rooms' })
directoryState = 'empty'
await refreshRooms.click()
await page.getByText('No rooms yet').waitFor()
directoryState = 'failed'
await refreshRooms.click()
await page.getByText('Could not refresh rooms').waitFor()
check('a failed directory is not reported as an empty room list', !await page.getByText('No rooms yet').count())
directoryState = 'ready'
await refreshRooms.click()
await page.locator('.rail').getByText(roomFixture.room.name, { exact: true }).waitFor()
await page.evaluate(() => document.querySelector('.empty-chat .lockup img').decode())
await page.screenshot({ path: path.join(shots, 'home-1440.png') })
check('one rail exposes history, rooms, bots and terminal agents without switching tabs',
  await page.locator('.rail').getByText('Alpha conversation').isVisible() && await page.locator('.rail').getByText('Researcher').isVisible() &&
  await page.locator('.rail').getByText(roomFixture.room.name, { exact: true }).isVisible())
const wave = page.getByRole('button', { name: 'Wave to Interfrange' })
const firstWave = await wave.textContent()
await wave.press('Enter')
const reply = wave.locator('span')
check('waving moves only the face and keeps keyboard focus', firstWave !== await wave.textContent() &&
  await wave.evaluate(el => el === document.activeElement) &&
  await reply.evaluate(el => getComputedStyle(el).animationName !== 'none'))
await page.emulateMedia({ reducedMotion: 'reduce' })
const secondWave = await wave.textContent()
await wave.press('Space')
check('reduced motion cancels travel but keeps the next wave without starting a turn',
  secondWave !== await wave.textContent() && !state.runs.length &&
  await reply.evaluate(el => !el.getAnimations().length && getComputedStyle(el).transform === 'none'))
await page.emulateMedia({ reducedMotion: 'no-preference' })
await page.getByRole('button', { name: 'Settings' }).click()
await page.getByRole('button', { name: '18 px' }).click()
await page.keyboard.press('Escape')
await page.getByRole('button', { name: 'Automation' }).click()
await page.getByText('Check references').waitFor()
await page.getByRole('button', { name: 'Pause', exact: true }).click()
check('automation requires confirmation', scheduleChanges.length === 0)
await page.getByRole('button', { name: 'Pause job' }).click()
await page.getByRole('button', { name: 'Resume', exact: true }).waitFor()
check('automation uses canonical job ID, scope and readback', scheduleChanges.length === 1 &&
  scheduleChanges[0].action === 'pause' && scheduleChanges[0].name === 'review' && scheduleChanges[0].profile === 'studio')
await page.keyboard.press('Escape')
await page.getByRole('button', { name: 'Select conversations' }).click()
await page.getByLabel('Unused fixture').check()
await page.getByRole('button', { name: 'Delete (1)' }).click()
await page.keyboard.press('Escape')
check('cancelled deletion keeps the selection without sending', !deletions.length && await page.getByLabel('Unused fixture').isChecked())
await page.getByRole('button', { name: 'Delete (1)' }).click()
await page.getByRole('button', { name: 'Delete permanently' }).click()
await page.getByText('Unused fixture').waitFor({ state: 'detached' })
check('only explicitly confirmed conversations are removed', deletions.length === 1 && deletions[0] === 'spare')
await page.getByRole('button', { name: 'Close sidebar' }).click()
await page.keyboard.press('Control+k')
await page.locator('.rail-search:focus').waitFor()
await page.locator('.rail-search').fill('alpha')
await page.locator('.rail').getByText('Beta conversation').waitFor({ state: 'detached' })
check('search reopens the collapsed rail and filters all collections', !await page.locator('.rail').getByText('Researcher').count())
await page.locator('.rail-search').fill('')
await page.locator('.rail').getByText('Beta conversation').waitFor()
await page.click('text=Alpha conversation')
await page.waitForSelector('.msg.user', { timeout: 5000 })
check('thread A opens with history', (await page.locator('.msg.assistant').first().textContent()).includes('earlier answer'))
check('text preference reaches the transcript', await page.locator('.msg.assistant').first().evaluate(el => getComputedStyle(el).fontSize === '18px'))
await page.getByRole('button', { name: 'Settings' }).click()
await page.getByRole('button', { name: '16 px' }).click()
await page.keyboard.press('Escape')

await page.fill('.composer textarea', 'draft for alpha')
await page.click('text=Beta conversation')
await page.waitForTimeout(400)
check('composer cleared in B', (await page.locator('.composer textarea').inputValue()) === '')
await page.fill('.composer textarea', 'beta note')
await page.click('text=Alpha conversation')
await page.waitForTimeout(400)
check('draft A restored after switching back', (await page.locator('.composer textarea').inputValue()) === 'draft for alpha')
await page.click('text=Beta conversation')
await page.waitForTimeout(400)
check('draft B scoped separately', (await page.locator('.composer textarea').inputValue()) === 'beta note')
await page.fill('.composer textarea', '')
await page.click('text=Alpha conversation')
await page.waitForTimeout(400)

// --- 2b. failed steer stays a control error; the turn keeps running -------
await page.click('text=Beta conversation')
await page.waitForSelector('.msg.assistant', { timeout: 5000 })
check('beta is remotely running', await page.locator('.send-btn.stop').count() === 1)
await page.fill('.composer textarea', 'hold on')
await page.click('button:has-text("Steer")')
await page.waitForSelector('text=cannot take a note', { timeout: 5000 })
check('failed steer surfaces control error', true)
check('failed steer leaves the turn running', await page.locator('.send-btn.stop').count() === 1)
check('failed steer hands the text back', (await page.locator('.composer textarea').inputValue()) === 'hold on')
await page.fill('.composer textarea', '')

// --- 2c. bot prompt routed to the real thread id ---------------------------
await page.click('text=Researcher')
await page.waitForSelector('text=Allow web search?', { timeout: 5000 })
check('canonical bot approval renders', true)
await page.click('button:has-text("Allow once")')
await page.waitForTimeout(400)
check('bot answer routed to real thread id with generation',
  state.promptAnswers.length === 1 && state.promptAnswers[0].threadId === 'bot-thread-1' && state.promptAnswers[0].generation === 7 && state.promptAnswers[0].kind === 'approval',
  JSON.stringify(state.promptAnswers))

// --- 3. send once, unicode round-trip ------------------------------------
await page.fill('.composer textarea', 'hello hermes')
const sendOnce = page.locator('.send-btn')
await sendOnce.click()
await sendOnce.click({ timeout: 700 }).catch(() => {}) // guard: second click must be a no-op
await page.waitForSelector('text=héllo — unicode 👋😀 café', { timeout: 5000 })
check('unicode assistant text renders exactly', true)
check('exactly one run posted', state.runs.length === 1, `runs=${state.runs.length}`)
check('metrics captured from CUSTOM event', true)

// --- 4. accepted drop → read-only recovery --------------------------------
await page.fill('.composer textarea', 'second message drop')
await page.locator('.send-btn').click()
await page.waitForSelector('text=watching the turn continue', { timeout: 5000 })
check('recovery banner appears after stream drop', true)
await page.locator('.recovering').waitFor({ state: 'detached', timeout: 13000 })
check('bot recovery polls the profile until stopped and reloads its own history',
  state.statusIds.filter(id => id === 'bot:researcher').length === 2 && await page.getByText('Researcher finished remotely.').count() === 1)
check('no automatic resend after drop', state.runs.length === 2, `runs=${state.runs.length}`)

// --- 4b. switching away mid-recovery leaks nothing ---------------------------
await page.fill('.composer textarea', 'third message drop')
await page.locator('.send-btn').click()
await page.waitForSelector('text=watching the turn continue', { timeout: 5000 })
await page.click('text=Beta conversation')
await page.waitForTimeout(500)
check('no alpha stream text leaks into beta', !(await page.locator('.transcript').textContent())?.includes('partial'))
check('beta transcript intact while alpha recovers', (await page.locator('.transcript').textContent()).includes('beta answer'))
check('no automatic resend after switching', state.runs.length === 3, `runs=${state.runs.length}`)
await page.click('text=Alpha conversation')
await page.waitForTimeout(400)

// --- 4c. new chats use unique client ids, follow-ups reuse them -------------
await page.click('text=New chat')
await page.waitForTimeout(300)
await page.fill('.composer textarea', 'first new thread')
await page.locator('.send-btn').click()
await page.waitForSelector('text=héllo — unicode 👋😀 café', { timeout: 5000 })
const firstNewId = state.runs[3]?.threadId
check('new thread id is a client-generated c- id', typeof firstNewId === 'string' && firstNewId.startsWith('c-'), String(firstNewId))
await page.fill('.composer textarea', 'follow up')
await page.locator('.send-btn').click()
await page.waitForTimeout(600)
check('follow-up reuses the same thread id', state.runs[4]?.threadId === firstNewId, `${state.runs[4]?.threadId} vs ${firstNewId}`)
await page.click('text=New chat')
await page.waitForTimeout(300)
check('second new chat starts with a clean composer', (await page.locator('.composer textarea').inputValue()) === '')
await page.fill('.composer textarea', 'another new thread')
await page.locator('.send-btn').click()
await page.waitForTimeout(600)
const secondNewId = state.runs[5]?.threadId
check('second new chat gets a different c- id', typeof secondNewId === 'string' && secondNewId.startsWith('c-') && secondNewId !== firstNewId, `${secondNewId} vs ${firstNewId}`)

// --- 4d. first send in a new chat recovers under the same c- id --------------
await page.click('text=New chat')
await page.waitForTimeout(300)
const runsBefore = state.runs.length
await page.fill('.composer textarea', 'newthread drop on first send')
await page.locator('.send-btn').click()
await page.waitForSelector('text=watching the turn continue', { timeout: 5000 })
const droppedNewId = state.runs[runsBefore]?.threadId
check('first send in new chat posted once with c- id', typeof droppedNewId === 'string' && droppedNewId.startsWith('c-') && state.runs.length === runsBefore + 1, `${droppedNewId} runs=${state.runs.length - runsBefore}`)
await page.locator('.recovering').waitFor({ state: 'detached', timeout: 13000 })
check('recovery polled the same c- id', state.statusIds.includes(droppedNewId), state.statusIds.slice(-4).join(','))
check('recovery pulled full history for the same c- id', state.fullIds.includes(droppedNewId), state.fullIds.slice(-3).join(','))

// --- 5. model confirm cancel, then success --------------------------------
await page.click('text=Alpha conversation')
await page.waitForSelector('.msg.user', { timeout: 5000 })
await page.locator('.composer .model-btn').click()
await page.waitForSelector('.model-dialog', { timeout: 5000 })
await page.getByTitle('claude-sonnet-4.6', { exact: true }).click()
await page.getByRole('button', { name: 'Low', exact: true }).click()
await page.waitForSelector('.confirm-dialog', { timeout: 5000 })
await page.click('.confirm-actions button >> nth=0') // Cancel
await page.waitForTimeout(300)
check('cancel does not resubmit', state.modelPosts.length === 1, `posts=${state.modelPosts.length}`)
check('model unchanged after cancel', await page.locator('.model-btn').getAttribute('title') === 'claude-opus-4.6')
await page.getByRole('button', { name: 'Low', exact: true }).click()
await page.waitForSelector('.confirm-dialog', { timeout: 5000 })
await page.click('.confirm-actions .primary')
await page.waitForFunction(() => !document.querySelector('.model-dialog'))
check('confirmation preserves reasoning effort', state.modelPosts.length === 3 && state.modelPosts.every(post => post.reasoning === 'low'))
await page.waitForSelector('.confirm-dialog', { state: 'detached', timeout: 5000 })
check('confirm resubmits with token', state.modelPosts.length === 3 && state.modelPosts[2].confirm === 'tok-1' && !state.modelPosts[0].confirm && !state.modelPosts[1].confirm, JSON.stringify(state.modelPosts))
await page.waitForTimeout(300)
check('model updated after verified readback', await page.locator('.model-btn').getAttribute('title') === 'claude-sonnet-4.6')
await page.keyboard.press('Escape')

// --- 6. activity rail + notes ----------------------------------------------
await page.fill('.composer textarea', 'final metrics turn')
await page.locator('.send-btn').click()
await page.waitForSelector('text=héllo — unicode 👋😀 café', { timeout: 5000 })
await page.click('text=Activity')
await page.waitForSelector('.activity', { timeout: 5000 })
await page.waitForSelector('text=Research the topic', { timeout: 6000 })
check('subagent roster renders', true)
await page.click('text=Research the topic')
await page.waitForSelector('text=reading three sources…', { timeout: 5000 })
check('subagent tail expands', true)
check('metrics row shows real values', await page.locator('.activity').textContent().then(t => t.includes('1200') && t.includes('75%')), await page.locator('.activity').textContent())
await page.fill('.notes textarea', 'remember the alpha context')
await page.waitForTimeout(200)
await page.screenshot({ path: path.join(shots, 'chat-1440.png') })
await page.click('.activity-close')
await page.click('text=Activity')
await page.waitForTimeout(300)
check('notes persist within the session', (await page.locator('.notes textarea').inputValue()) === 'remember the alpha context')
check('notes export button present', await page.locator('.export-btn').count() === 1)
await page.click('.activity-close')

// --- 7. cached read-only fallback -------------------------------------------
state.cachedOpen = true
await page.click('text=Beta conversation')
await page.waitForTimeout(300)
await page.click('text=Alpha conversation')
await page.waitForSelector('text=read-only', { timeout: 5000 })
check('cached fallback renders read-only banner', true)
check('composer disabled on cached snapshot', await page.locator('.composer textarea').isDisabled())
state.cachedOpen = false

// --- 7b. attachments: upload bytes and id reach the run ----------------------
state.uploads = []
await page.fill('.composer textarea', '')
await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello file') })
await page.waitForSelector('.file-chip', { timeout: 5000 })
check('file chip renders after picking', (await page.locator('.file-chip-name').textContent()) === 'notes.txt')
const originalMode = page.getByRole('button', { name: 'Send original: notes.txt' })
await originalMode.click()
check('send original is selectable for one attachment', await originalMode.getAttribute('aria-pressed') === 'true')
await page.fill('.composer textarea', 'with attachment')
const runsBeforeUpload = state.runs.length
await page.locator('.send-btn').click()
await page.waitForSelector('text=héllo — unicode 👋😀 café', { timeout: 5000 })
check('exactly one upload posted', state.uploads.length === 1, `uploads=${state.uploads.length}`)
check('upload carried exact base64 bytes', state.uploads[0]?.base64 === Buffer.from('hello file').toString('base64') && state.uploads[0]?.name === 'notes.txt' && state.uploads[0]?.mimeType === 'text/plain', JSON.stringify({ name: state.uploads[0]?.name, mime: state.uploads[0]?.mimeType }))
const uploadRun = state.runs[state.runs.length - 1]
const uploadParts = Array.isArray(uploadRun?.messages?.[0]?.content) ? uploadRun.messages[0].content : []
check('run content references the upload id', uploadParts.some(part => part?.source?.value === 'upload:up-1'), JSON.stringify(uploadParts).slice(0, 200))
check('text part survives alongside the file', uploadParts.some(part => part?.text === 'with attachment'))
check('chips clear after a successful send', (await page.locator('.file-chip').count()) === 0)

// --- 7c. upload failure: nothing sends, draft and chip stay -------------------
state.uploadFails = true
await page.locator('input[type=file]').setInputFiles({ name: 'big.zip', mimeType: 'application/zip', buffer: Buffer.from('zipbytes') })
await page.fill('.composer textarea', 'should not send')
const runsBeforeFail = state.runs.length
await page.locator('.send-btn').click()
await page.waitForSelector('.composer .error-text', { timeout: 5000 })
check('upload failure surfaces an accessible error', true)
check('no run posted after upload failure', state.runs.length === runsBeforeFail, `runs=${state.runs.length - runsBeforeFail}`)
check('draft retained after upload failure', (await page.locator('.composer textarea').inputValue()) === 'should not send')
check('chip retained after upload failure', (await page.locator('.file-chip').count()) === 1)
state.uploadFails = false
await page.getByRole('button', { name: /^Remove / }).click()
await page.fill('.composer textarea', '')

// --- 7d. model menu refresh + fusion activation -------------------------------
await page.locator('.composer .model-btn').click()
await page.waitForSelector('.model-dialog', { timeout: 5000 })
check('model search receives initial focus', await page.locator('.model-toolbar input:focus').count() === 1)
await page.locator('.reasoning-setting select').waitFor()
await page.screenshot({ path: path.join(shots, 'models-1440.png'), animations: 'disabled' })
const getsBefore = state.modelGets
await page.locator('.model-dialog').getByRole('button', { name: 'Refresh', exact: true }).click()
await page.waitForTimeout(500)
check('refresh re-fetches the catalog', state.modelGets > getsBefore, `${getsBefore} -> ${state.modelGets}`)
await page.fill('.model-toolbar input', 'sonnet')
await page.waitForTimeout(200)
check('search filters the catalog', (await page.locator('.model-row').count()) === 1, `rows=${await page.locator('.model-row').count()}`)
check('matching count and provider are shown', await page.locator('.model-meta [role="status"]').innerText() === '1 model' &&
  await page.locator('.model-row small').innerText() === 'Anthropic')
await page.keyboard.press('ArrowDown')
check('keyboard selects the visible result', await page.locator('.model-row:focus').getAttribute('title') === 'claude-sonnet-4.6')
await page.keyboard.press('Escape')
await page.locator('.model-dialog').waitFor({ state: 'detached' })
holdCatalog = Promise.withResolvers()
await Promise.all([
  page.waitForRequest(req => req.method() === 'GET' && req.url().includes('/api/threads/model?')),
  page.locator('.model-btn').click(),
])
await page.fill('.model-toolbar input', 'opus')
check('cached models are searchable before a slow refresh without claiming a verified selection',
  await page.locator('.model-row').count() === 1 && await page.locator('.model-row').getAttribute('title') === 'claude-opus-4.6' &&
  !await page.locator('.model-row[aria-current]').count() && await page.locator('.reasoning-setting select').isDisabled())
holdCatalog.resolve()
holdCatalog = undefined
await page.fill('.model-toolbar input', '')
await page.locator('.model-row[aria-current="true"]').waitFor()
await page.click('button:has-text("Configure Fusion")')
await page.waitForSelector('text=choose the lead', { timeout: 5000 })
await page.locator('.model-row[title="claude-opus-4.6"]').click()
await page.waitForSelector('text=choose the sidekick', { timeout: 5000 })
await page.locator('.model-row[title="claude-sonnet-4.6"]').click()
await page.waitForSelector('.confirm-dialog', { timeout: 5000 })
check('fusion enable challenges first', state.fusionPosts.length === 1 && !state.fusionPosts[0].confirm && state.fusionPosts[0].enabled === true
  && state.fusionPosts[0].lead?.model === 'claude-opus-4.6' && state.fusionPosts[0].sidekick?.model === 'claude-sonnet-4.6', JSON.stringify(state.fusionPosts))
await page.click('.confirm-actions .primary')
await page.waitForSelector('.model-dialog', { state: 'detached', timeout: 5000 })
check('fusion confirm retries the original pair with the token', state.fusionPosts.length === 2 && state.fusionPosts[1].confirm === 'ftok-enable'
  && state.fusionPosts[1].lead?.model === 'claude-opus-4.6' && state.fusionPosts[1].sidekick?.model === 'claude-sonnet-4.6', JSON.stringify(state.fusionPosts))

// --- 7e. runtime fusion challenge: explicit approval, no resend ----------------
await page.fill('.composer textarea', 'fusion challenge turn')
const runsBeforeChallenge = state.runs.length
await page.locator('.send-btn').click()
await page.waitForSelector('.fusion-confirm', { timeout: 5000 })
check('run attempted exactly once', state.runs.length === runsBeforeChallenge + 1)
check('full gateway warning displayed', (await page.locator('.fusion-warning').textContent()).includes('may cost differently'), await page.locator('.fusion-warning').textContent())
check('route summary rendered', (await page.locator('.fusion-line').textContent()).includes('sidekick · side-m · side-p'))
check('draft restored after refusal', (await page.locator('.composer textarea').inputValue()) === 'fusion challenge turn')
await page.click('.fusion-confirm .primary')
await page.waitForSelector('.fusion-confirm', { state: 'detached', timeout: 5000 })
check('confirm posts the exact challenge once', state.fusionConfirms.length === 1 && state.fusionConfirms[0].confirmRoute === 'sidekick'
  && state.fusionConfirms[0].model === 'side-m' && state.fusionConfirms[0].provider === 'side-p' && state.fusionConfirms[0].confirm === 'rtok-1',
  JSON.stringify(state.fusionConfirms))
check('no automatic resend after confirm', state.runs.length === runsBeforeChallenge + 1, `runs=${state.runs.length - runsBeforeChallenge}`)
check('message left unsent for explicit send', (await page.locator('.composer textarea').inputValue()) === 'fusion challenge turn')
await page.fill('.composer textarea', '')

// --- 7f. fusion route + reported metrics render per turn -----------------------
await page.fill('.composer textarea', 'fusion route turn')
await page.locator('.send-btn').click()
await page.waitForSelector('text=Fusion picked · lead · lead-m', { timeout: 5000 })
check('fusion pick notice renders', true)
check('reported model notice renders', await page.locator('text=Reported · lead-m').count() === 1)
await page.fill('.composer textarea', '')
await page.locator('.model-btn').click()
await page.getByRole('button', { name: 'Turn off Fusion' }).click()
await page.locator('.confirm-dialog').waitFor()
check('turning off Fusion also requires an explicit decision', !!state.fusion && state.fusionPosts.at(-1).enabled === false && !state.fusionPosts.at(-1).confirm)
await page.locator('.confirm-actions .primary').click()
await page.locator('.model-dialog').waitFor({ state: 'detached' })
check('verified Fusion disable returns to the active single model', !state.fusion && await page.locator('.model-btn').getAttribute('title') === 'claude-sonnet-4.6')

// --- 8. staged events, anchored history and late completions -----------------
const composer = page.locator('.composer textarea')
const transcript = page.locator('.transcript-wrap')
const waitFrames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
const distance = () => transcript.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)
const send = async text => { await composer.fill(text); await composer.press('Enter') }
async function playback(name) {
  await send(`hold stream ${name}`)
  await page.getByText('Reading notes', { exact: true }).waitFor()
  return streams.get('/copilotkit/agent/hermes/run')
}
const chunk = delta => ['TEXT_MESSAGE_CONTENT', { messageId: 'm1', delta }]
const reasoning = text => [['REASONING_MESSAGE_START', {}], ['REASONING_MESSAGE_CONTENT', { messageId: 'r1', delta: text }], ['REASONING_MESSAGE_END', {}]]
const activity = (messageId, content, activityType = 'open-generative-ui') => ['ACTIVITY_SNAPSHOT', { activityType, messageId, content }]
await page.getByText('Handoff replay', { exact: true }).click()
await page.locator('details.work summary').click()
await page.getByText('Proof 09 is packed.', { exact: true }).waitFor()
check('the Windows and web history fixture keeps the tool between the two replies',
  await transcript.locator('.assistant + details.work + .assistant').count() === 1 &&
  (await transcript.locator('.assistant').first().textContent()).includes('I will check the print queue.') &&
  (await transcript.locator('.assistant').last().textContent()).includes('You can collect proof 09.'))
state.cachedOpen = true
await page.getByText('Long history', { exact: true }).click()
await page.getByText(/showing the last copy/).waitFor()
state.cachedOpen = false
await page.getByText('History line 9999.', { exact: true }).waitFor({ state: 'attached' })
await page.locator('.earlier').waitFor({ state: 'attached' })
await waitFrames()
check('replacing a short offline copy mounts only the latest 60 of 10000 messages at the bottom',
  await page.locator('.msg').count() === 60 && await distance() < 3 && (await page.locator('.earlier').textContent()).includes('9940'))
await transcript.evaluate(el => { el.scrollTop = 0 })
await page.locator('.jump').waitFor()
const anchor = page.getByText('History line 9940.')
const anchorTop = (await anchor.boundingBox()).y
await page.locator('.earlier').click()
await waitFrames()
check('earlier page preserves the visible anchor', Math.abs((await anchor.boundingBox()).y - anchorTop) < 2 && await page.locator('.msg').count() === 120)
const firstStream = await playback('one')
const headerHeight = (await page.locator('.chat-header').boundingBox()).height
check('thinking stays outside the transcript', await page.locator('.chat-title [data-phase="working"]').count() === 1 &&
  !await transcript.locator('.work-status').count())
firstStream.write(sse([...reasoning('First reasoning'), chunk('First **reply**')]))
await page.locator('.typing').waitFor()
await page.screenshot({ path: path.join(shots, 'stream-1440.png') })
check('streaming keeps the same header height', await page.locator('.presence[data-phase="streaming"]').count() === 1 &&
  (await page.locator('.chat-header').boundingBox()).height === headerHeight)
await waitFrames()
check('sending follows the bottom and renders streamed Markdown', await distance() < 3 && await page.locator('.msg strong').innerText() === 'reply', `gap=${await distance()}`)
await transcript.evaluate(el => { el.scrollTop -= 600 })
await page.locator('.jump').waitFor()
const offset = await transcript.evaluate(el => el.scrollTop)
firstStream.write(sse([chunk(' more words'.repeat(160) + ' end of stream')]))
await page.getByText(/end of stream/).waitFor()
check('reply growth does not yank a reader back down', await transcript.evaluate(el => el.scrollTop) === offset)
await page.locator('.jump').click()
firstStream.write(sse([['RUN_FINISHED', {}]]))
await page.locator('.typing').waitFor({ state: 'detached' })
await waitFrames()
check('Latest resumes follow and terminal event clears the cursor without waiting for EOF', await distance() < 3)
const secondStream = await playback('two')
secondStream.write(sse([...reasoning('Second reasoning'), chunk('Second reply'), ['RUN_ERROR', { message: 'Controlled failure' }]]))
await page.getByText('Controlled failure').waitFor()
for (const fold of await page.locator('details.work summary').all()) await fold.click()
await page.getByText('Second reasoning', { exact: true }).waitFor()
check('reasoning stays with its own turn on reused ids', (await page.locator('.work-item.reasoning').allTextContents()).join('|') === 'First reasoning|Second reasoning')
check('failed replies end the writing indicator', await page.locator('.typing,.work-status,.stop').count() === 0)
check('failure never celebrates completion', !await page.locator('.presence').count())
const thirdStream = await playback('three')
thirdStream.write(sse([chunk('Before the card.'), activity('offer', { status: 'building' })]))
await page.getByText('Building card…').waitFor()
check('only one working indicator while the card builds', await page.locator('.work-status').count() === 1)
thirdStream.write(sse([activity('offer', card), chunk('After the card.'), ['CUSTOM', { name: 'hermes.reaction', value: { reactions: [{ emoji: '👍' }] } }]]))
await page.getByText('After the card.').waitFor()
check('building card replaced once in order with surrounding text', await page.locator('.msg.assistant + .generated + .msg.assistant').count() === 1 && await page.locator('.generated').count() === 1)
check('live reactions attach to the user turn', (await page.locator('.msg.user').last().textContent()).includes('👍'))
const scale = { type: 'scale', id: 'recording', label: 'Minutes', min: 5, max: 180, step: 5, initial: 45, unit: 'MB', rows: [] }
thirdStream.write(sse([activity('rates', { status: 'building', scale })]))
const slider = page.getByRole('slider', { name: 'Minutes' })
await slider.press('ArrowRight')
scale.rows.push({ label: 'PCM', rate: 11.52 })
thirdStream.write(sse([activity('rates', { status: 'building', scale })]))
await page.getByText('576.00 MB').waitFor()
scale.rows.push({ label: 'AAC', rate: 1.92 })
thirdStream.write(sse([activity('rates', { status: 'ready', scale })]))
await page.getByText('96.00 MB').waitFor()
check('a mid-stream choice and keyboard focus survive incoming rows and the final snapshot',
  await slider.inputValue() === '50' && await slider.evaluate(el => el === document.activeElement) && await page.locator('.comparison').count() === 1)
thirdStream.write(sse([activity('browser', { sessionId: 'test', active: true, title: 'Reading list' }, 'hermes-browser-live')]))
await page.getByRole('button', { name: 'Take over' }).waitFor()
await page.waitForResponse(r => r.url().includes('/frame?after=1&wait=1500'))
check('browser follows the previous frame sequence', state.frames.some(q => q.after === '1' && q.wait === '1500'))
await page.getByText('Take over').click()
await page.getByAltText('Expanded browser').click()
await page.getByLabel('Text for browser').fill('résumé')
await page.getByRole('button', { name: 'Type', exact: true }).click()
await Promise.all([page.waitForResponse(r => r.url().endsWith('/test/input') && r.request().postDataJSON().type === 'wheel'),
  page.getByRole('button', { name: 'Scroll down' }).click()])
check('browser input uses normalized coordinates, exact text and wheel events',
  Math.abs(state.inputs[0]?.nx - .5) < .01 && Math.abs(state.inputs[0]?.ny - .5) < .01 &&
  state.inputs[1]?.text === 'résumé' && state.inputs[2]?.deltaY > 0, JSON.stringify(state.inputs))
await page.getByRole('button', { name: 'Done', exact: true }).click()
await page.locator('.stop').click()
await page.getByText(/did not confirm the interruption/).waitFor()
thirdStream.write(sse([chunk('Still responding.')]))
await page.getByText('Still responding.').waitFor()
check('refused stop keeps the stream attached', await page.locator('.typing').count() === 1)
thirdStream.write(sse([activity('pending', { status: 'building' })]))
await page.getByText('Building card…').waitFor()
await send('Use the second version')
await page.getByText('Redirect', { exact: true }).waitFor()
const runCount = state.runs.length
await composer.press('Enter')
await page.getByText(/héllo — unicode/).waitFor()
check('confirmed redirect replaces the steer with exactly one new turn', state.runs.length === runCount + 1 && state.interrupts.length === 2 &&
  state.runs.at(-1).messages[0].content === 'Use the second version' && await page.getByText('Use the second version').count() === 1)
check('interrupt retires the unfinished card and browser controls permanently',
  await page.getByText('This card was not completed.').count() === 1 && !await page.getByText('Take over').count() &&
  !await page.locator('.work-status').count())

// --- 9. reopened cards, lazy files, keyboard, agent and terminal flows --------
await page.locator('.rail').getByText('Research notes').click()
await page.locator('.generated iframe').waitFor()
await page.getByText('Save notes.txt').waitFor()
check('Markdown, files and private note stripping on reopen', await page.locator('table').count() === 1 &&
  await page.locator('.code-block code').innerText() === 'const done = true' && !((await transcript.textContent()).includes('hidden instructions')))
check('tool output is deferred until expanded', state.lazy.length === 0)
await page.locator('details.work summary').click()
await page.getByText('Service timetable', { exact: true }).waitFor()
const work = page.locator('details.work')
check('tool summaries show sources, one task list and a readable excerpt', await work.locator('pre').count() === 0 &&
  await work.getByText('Check the timetable', { exact: true }).count() === 1 &&
  (await work.innerText()).includes('example.org') && (await work.innerText()).includes('In progress') &&
  (await work.innerText()).includes('Planning a journey Allow enough time'))
await work.screenshot({ path: path.join(shots, 'tool-views.png') })
const equalInk = await page.addStyleTag({ content: 'details.work .work-item * { color: var(--text) !important; }' })
await work.screenshot({ path: path.join(shots, 'tool-weights.png') })
await equalInk.evaluate(tag => tag.remove())
await work.getByRole('button', { name: 'Show raw details' }).nth(1).click()
check('the original request and result are still available separately', (await work.locator('pre').first().innerText()).includes('pending') &&
  (await work.locator('pre').last().innerText()).includes('completed'))
await work.getByRole('button', { name: 'Hide raw details' }).click()
check('lazy tools use the history session and real call id', state.lazy[0]?.sessionId === 'stored' && state.lazy[0]?.toolCallId === 'find')
const frame = page.frameLocator('iframe[title="Interactive reply"]')
await frame.getByRole('heading', { name: 'Two options' }).waitFor()
await page.getByText(/ran into a script error/).waitFor()
check('card is sandboxed, has CSP and exposes only the fixed script warning',
  await page.locator('.generated iframe').getAttribute('sandbox') === 'allow-scripts' &&
  (await frame.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).includes("default-src 'none'") &&
  !(await transcript.innerText()).includes('private detail'))
check('card height grows and startup script cannot send', Number(await page.locator('.generated iframe').getAttribute('height')) > 100 &&
  await page.locator('.generated button').count() === 0 && await composer.inputValue() === '')
await frame.getByText('Reference').click()
await page.locator('.generated a').waitFor()
check('card offers its https link outside the frame', await page.locator('.generated a').getAttribute('href') === 'https://example.com/guide')
await frame.getByText('Compare').click()
await page.getByText('Add to draft: Compare these').click()
check('card suggestion waits for explicit send', await composer.inputValue() === 'Compare these' && state.runs.length === runCount + 1)
await page.getByText('Expand', { exact: true }).click()
check('saved snapshots use registered media without controls', state.snapshots === 1 && await page.locator('.browser-dialog form').count() === 0)
await page.keyboard.press('Escape')
await page.screenshot({ path: path.join(shots, 'rich-1440.png') })
await page.setViewportSize({ width: 320, height: 720 })
await waitFrames()
check('rich content fits a 320px viewport', await transcript.evaluate(el => el.scrollWidth <= el.clientWidth))
await work.screenshot({ path: path.join(shots, 'tool-views-320.png') })
await page.screenshot({ path: path.join(shots, 'rich-320.png') })
await page.setViewportSize({ width: 1440, height: 900 })
await composer.fill('/sta')
await page.getByText('/status', { exact: true }).waitFor()
await composer.press('Tab')
await composer.press('Enter')
await page.getByText('Local status: ready').waitFor()
check('slash completions execute without posting a run', state.runs.length === runCount + 1)
await send('/model')
await page.locator('.reasoning-setting select').selectOption('high')
await page.waitForFunction(() => document.querySelector('.reasoning-setting select')?.value === 'high')
check('reasoning level reflected after readback', state.effort === 'high')
await page.locator('.reasoning-setting select').press('Escape')
await page.locator('input[type="file"]').setInputFiles({ name: 'review.txt', mimeType: 'text/plain', buffer: Buffer.from('exact file') })
await send('reject message')
await page.getByText('Rejected by fixture.').waitFor()
check('pre-acceptance rejection restores both draft and attachment', await composer.inputValue() === 'reject message' && await page.locator('.file-chip').count() === 1)
await page.getByRole('button', { name: /^Remove / }).click()
await page.locator('.project select').selectOption('Studio')
await page.getByRole('button', { name: 'Start Code review' }).click()
await page.getByRole('heading', { name: 'Code review' }).waitFor()
await page.locator('.opening').waitFor({ state: 'detached' })
await page.locator('.composer .model-btn').click()
await page.locator('.model-row[aria-current][title="local/a"]').filter({ hasText: 'Fast' }).waitFor()
await page.screenshot({ path: path.join(shots, 'agent-models.png'), animations: 'disabled' })
check('ACP offers only session models, without Hermes provider controls', await page.locator('.model-row').count() === 2 &&
  !await page.locator('.reasoning-setting, .model-footer').count())
await page.locator('.model-row').filter({ hasText: 'Careful' }).click()
await page.locator('.composer .model-btn').getByText('local/b-900k').waitFor()
await page.locator('.composer .model-btn').click()
await page.locator('.model-row[aria-current]').filter({ hasText: 'Careful' }).waitFor()
check('ACP selection survives reopening with its exact agent model ID', agentModel === 'local/b-900k')
await page.keyboard.press('Escape')
await page.emulateMedia({ reducedMotion: 'reduce' })
const agentStream = await playback('agent')
check('reduced motion disables the loading animation', await page.locator('.blocks').evaluate(el => getComputedStyle(el).animationName === 'none'))
check('agent creation uses named project; the run targets the new agent thread', state.agentStarts[0]?.project === 'Studio' && state.runs.at(-1).threadId === 'agent-acp')
agentStream.write(sse([chunk('Agent is writing')]))
await page.getByText('Agent is writing').waitFor()
await send('Replace this request')
await page.locator('.msg.assistant .prose').getByText(/héllo — unicode/).waitFor()
check('agent replacement interrupts once instead of steering', state.interrupts.at(-1)?.threadId === 'agent-acp' &&
  state.runs.at(-1)?.messages[0]?.content === 'Replace this request')
await page.getByRole('button', { name: 'Start Console' }).click()
await page.locator('.xterm-rows').getByText(/Test terminal ready/).first().waitFor()
const activeAgent = page.locator('.rail [aria-current="page"]')
check('untitled agent sessions identify the agent and workspace', await activeAgent.getByText('Console', { exact: false }).count() > 0 &&
  await activeAgent.locator('small').innerText() === 'Studio')
await page.getByLabel('Message for terminal agent').fill('local only')
check('Freebuff cannot replace an existing draft with /model', await page.getByText('/model', { exact: true }).isDisabled())
await Promise.all([page.waitForResponse(r => r.url().endsWith('/terminal/input')),
  page.getByRole('button', { name: 'Enter', exact: true }).click()])
check('terminal starts, renders output and sends typed input to its own thread', state.terminal.some(t => t.path.endsWith('/start') && t.threadId === 'agent-term') &&
  state.terminal.some(t => t.data === 'local only\r' && t.threadId === 'agent-term'))
streams.get('/api/terminal/stream').end()
await page.locator('.xterm-rows').getByText('Output after reconnect', { exact: true }).waitFor()
check('a dropped terminal resumes from its cursor without replaying output or input or restarting',
  terminalCursors.join() === '0,1' && await page.locator('.xterm-rows').getByText(/Test terminal ready/).count() === 1 &&
  state.terminal.filter(t => t.path.endsWith('/input')).length === 1 && state.terminal.filter(t => t.path.endsWith('/start')).length === 1)
await Promise.all([
  page.waitForResponse(res => res.url().endsWith('/terminal/resize') && res.request().postDataJSON().cols < 60),
  page.setViewportSize({ width: 390, height: 844 }),
])
await waitFrames()
check('mobile terminal fits and requests a narrower PTY', await page.getByRole('region', { name: 'Agent terminal' }).evaluate(el => el.scrollWidth === el.clientWidth) &&
  state.terminal.filter(t => t.path.endsWith('/resize')).at(-1)?.cols < 60)
await page.screenshot({ path: path.join(shots, 'terminal-390.png') })
await page.getByRole('button', { name: '/model' }).click()
check('Freebuff stages /model without submitting a command', await page.getByLabel('Message for terminal agent').inputValue() === '/model' &&
  state.terminal.filter(t => t.path.endsWith('/input')).length === 1)
for (const name of ['Enter', 'Down', 'Up', 'Esc']) {
  await Promise.all([page.waitForResponse(r => r.url().endsWith('/terminal/input')),
    page.getByRole('button', { name, exact: true }).click()])
}
check('Freebuff model controls use the attached terminal in order', state.terminal.filter(t => t.path.endsWith('/input')).slice(-4)
  .map(t => t.data).join('') === '/model\r\x1b[B\x1b[A\x1b')
await page.setViewportSize({ width: 1440, height: 900 })
check('pairing token stays out of browser storage and URLs', await page.evaluate(() =>
  !JSON.stringify([location.href, localStorage, sessionStorage, performance.getEntriesByType('resource').map(r => r.name)]).includes('test-token')))
await page.getByRole('button', { name: 'Stop', exact: true }).click()
await page.getByRole('button', { name: 'Start fresh' }).click()
await page.locator('.xterm-rows').getByText(/Test terminal ready/).first().waitFor()
check('terminal stop and fresh restart target the same thread', state.terminal.some(t => t.path.endsWith('/stop') && t.threadId === 'agent-term') &&
  state.terminal.some(t => t.path.endsWith('/restart') && t.threadId === 'agent-term' && t.resume === false))
await page.emulateMedia({ reducedMotion: 'no-preference' })

// --- 10. switch in the middle of a live tool call, not after EOF ---------------
await page.locator('.rail').getByText('Long history').click()
await page.locator('.earlier').waitFor({ state: 'attached' })
const outgoing = await playback('switch')
outgoing.write(sse([chunk('Start of tool turn'), ['TOOL_CALL_START', { toolCallId: 't1', toolCallName: 'lookup' }],
  ['TOOL_CALL_ARGS', { toolCallId: 't1', delta: '{"count":1}' }], ['TOOL_CALL_END', { toolCallId: 't1' }]]))
await page.getByText('Working — lookup').click()
const interruptsBeforeSwitch = state.interrupts.length
outgoing.write(sse([['TOOL_CALL_RESULT', { toolCallId: 't1', content: 'One match' }], chunk('After lookup')]))
await page.getByText('After lookup', { exact: true }).waitFor()
check('tool result stays between the two streamed segments', await page.locator('.msg.assistant + details.work + .msg.assistant').count() === 1 &&
  await page.getByText('One match', { exact: true }).count() === 1)
await page.locator('.rail').getByText(roomFixture.room.name, { exact: true }).click()
await page.getByRole('heading', { name: roomFixture.room.name }).waitFor()
await page.locator('.msg.assistant').first().waitFor()
if (!outgoing.destroyed) outgoing.end(sse([chunk('Late tool reply'), ['RUN_FINISHED', {}]]))
await waitFrames()
check('switch detaches without interrupting or transferring the previous reply',
  state.interrupts.length === interruptsBeforeSwitch && !/lookup|Late tool reply/.test(await transcript.innerText()) && !await page.locator('.typing').count())
check('room displays the real member names', (await page.locator('.msg.assistant .msg-label span').allTextContents()).includes(roomFixture.rows[1].speaker.displayName))
await send('Fixture room question')
await transcript.locator('.msg.user').filter({ hasText: 'Fixture room question' }).waitFor()
check('one send to the room log, then incremental refresh', roomPosts.length === 1 && roomPosts[0].eventId &&
  roomReads.at(-1).sinceSeq === roomFixture.paging.cursor && await transcript.getByText('Fixture room question').count() === 1)
await page.locator('.stop').click()
await page.locator('.stop').waitFor({ state: 'detached' })
check('room stop only changes the active room', !roomWorking && state.interrupts.length === interruptsBeforeSwitch)
roomRequest = true
await transcript.getByText('Builder · Inspect draft?').waitFor()
check('a pending room request refreshes without a log entry and offers only its own choices',
  await transcript.locator('.prompt-actions button').count() === 2 && roomControls.length === 0)
await transcript.getByRole('button', { name: 'Deny' }).click()
await transcript.locator('.prompt-card').waitFor({ state: 'detached' })
check('room decision is scoped to its room, member, task and execution, and retires after refresh',
  roomControls.length === 1 && roomControls[0].roomId === roomId && roomControls[0].requestId === 'req9' &&
  roomControls[0].executionGeneration === 4 && roomControls[0].memberId === 'builder' &&
  roomControls[0].taskId === 'task9' && roomControls[0].choice === 'deny')
await composer.fill('Draft for the room')
const held = Promise.withResolvers()
const resume = Promise.withResolvers()
const replied = Promise.withResolvers()
holdDirectory = { started: held.resolve, wait: resume.promise, finished: replied.resolve }
await refreshRooms.click()
await held.promise
await page.getByRole('button', { name: /New room/ }).click()
const newRoom = page.getByRole('dialog', { name: 'New room' })
await newRoom.getByLabel('Room name').fill('Fixture studio')
await newRoom.getByLabel('producer').check()
check('room creation requires at least two eligible members', await newRoom.getByRole('button', { name: 'Create room' }).isDisabled())
for (const name of seatableProfiles.slice(1, 6)) await newRoom.getByLabel(name).check()
check('room creation caps the roster at six', await newRoom.getByLabel('reader').isDisabled())
await newRoom.getByRole('button', { name: 'Create room' }).click()
await page.getByRole('heading', { name: 'Fixture studio' }).waitFor()
resume.resolve()
await replied.promise
await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
check('an older empty refresh cannot erase a newly created room',
  await page.locator('.rail').getByText('Fixture studio', { exact: true }).isVisible())
check('creates one room from the selected profiles and opens it with a clean composer',
  createdRooms.length === 1 && createdRooms[0].members.join() === seatableProfiles.slice(0, 6).join() && await composer.inputValue() === '')
await page.locator('.rail').getByText(roomFixture.room.name, { exact: true }).click()
await page.getByRole('heading', { name: roomFixture.room.name }).waitFor()
check('room draft survives a room switch', await composer.inputValue() === 'Draft for the room')

// --- 11. responsive ----------------------------------------------------------
state.cachedOpen = false
await page.click('text=Beta conversation')
await page.waitForTimeout(300)
check('room draft stays out of direct messages', await composer.inputValue() !== 'Draft for the room')
await page.click('text=Alpha conversation')
await page.waitForTimeout(400)
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(400)
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
check('no horizontal overflow at 390px', overflow <= 1, `overflow=${overflow}`)
await page.click('.menu-btn')
await page.waitForSelector('.rail.open', { timeout: 5000 })
await page.screenshot({ path: path.join(shots, 'rail-390.png'), animations: 'disabled' })
await page.click('text=Beta conversation')
await page.waitForTimeout(400)
check('mobile navigation works', !(await page.locator('.rail.open').count()))
await page.click('.menu-btn')
await page.waitForSelector('.rail.open')
await page.keyboard.press('Escape')
await page.waitForTimeout(300)
check('escape closes the sidebar', !(await page.locator('.rail.open').count()))
await page.click('.menu-btn')
await page.click('text=Alpha conversation')
await page.waitForTimeout(400)
await page.screenshot({ path: path.join(shots, 'chat-390.png') })

// pairing screen at 390
const page2 = await browser.newPage({ viewport: { width: 390, height: 844 } })
await page2.route(`${BRIDGE}/**`, route => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }))
await page2.goto(appUrl)
await page2.waitForTimeout(2150)
await page2.screenshot({ path: path.join(shots, 'pairing-390.png') })
await page2.emulateMedia({ reducedMotion: 'reduce' })
const help = page2.locator('.pairing-help summary')
const addressTop = (await page2.locator('#bridge-address').boundingBox()).y
await help.press('Enter')
check('pairing help opens in place without motion or moving the address',
  await page2.getByText('Copy pairing link', { exact: true }).isVisible() &&
  await help.evaluate(el => el === document.activeElement && !el.querySelector('svg').getAnimations().length) &&
  (await page2.locator('#bridge-address').boundingBox()).y === addressTop)
await help.press('Space')
check('pairing help closes from the keyboard', !await page2.locator('.pairing-help p').first().isVisible())

check('no unhandled browser errors', !errors.length, errors.join('; '))
await browser.close()
fixture.close()
server.close()

const failed = results.filter(row => !row.ok)
console.log(`\n${results.length - failed.length}/${results.length} smoke checks passed — screenshots in ${shots}`)
process.exit(failed.length ? 1 : 0)
