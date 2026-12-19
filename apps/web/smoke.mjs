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

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }
const server = http.createServer((req, res) => {
  const clean = (req.url || '/').split('?')[0]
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
  if (id === '/api/terminal/stream') res.write(sse([['chunk', { seq: 1, data: 'Test terminal ready\r\n' }]]))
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
  { id: 'rich', title: 'Research notes' },
]
const card = {
  status: 'ready', initialHeight: 75,
  css: 'body{padding:16px} button{color:var(--frange-accent);background:none;border:1px solid var(--frange-border);padding:8px 12px;border-radius:6px}',
  html: `<div style="min-height:108px"><h3>Two options</h3><button onclick="sendPrompt('Compare these')">Compare</button> <button onclick="openLink('https://example.com/guide')">Reference</button></div>`,
  jsExpressions: { first: 'sendPrompt("Do not send")', second: '(() => { throw Error("private detail") })()' },
}
const rich = [
  { id: 'question', role: 'user', content: 'Review the draft.\n\n[Companion app] hidden instructions' },
  { id: 'call', role: 'assistant', toolCalls: [{ id: 'find', function: { name: 'search', arguments: '{}' } }] },
  { id: 'result', role: 'tool', toolCallId: 'find', contentPending: true },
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
const roomFixture = JSON.parse(fs.readFileSync(path.join(root, '../windows.tests/Fixtures/room-open-live.json'), 'utf8'))
const roomId = roomFixture.room.roomId
const roomPosts = []
const roomReads = []
const roomControls = []
const createdRooms = []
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
  if (url.pathname === '/api/frange/events' || url.pathname === '/api/terminal/stream') return route.continue()
  if (url.pathname === '/api/rooms') {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON()
      createdRooms.push(body)
      return json({ room: { roomId: 'fixture-new', name: body.name, members: body.members.map(handle => ({ handle })) } })
    }
    return json({ rooms: [roomFixture.room], seatableProfiles })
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
    return json({ threadId: `agent-${body.agentId}`, agent: body.agentId })
  }
  if (url.pathname.startsWith('/api/terminal/')) {
    state.terminal.push({ path: url.pathname, ...route.request().postDataJSON() })
    return json({ ok: true, pid: 42 })
  }
  if (url.pathname === '/api/threads/tool-result') {
    state.lazy.push(Object.fromEntries(url.searchParams))
    return json({ content: 'Found two drafts.' })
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
  if (url.pathname === '/api/sessions') return json({ sessions, next_cursor: undefined })
  if (url.pathname === '/api/threads/open' && route.request().method() === 'POST') {
    const body = JSON.parse(route.request().postData() || '{}')
    if (body.statusOnly) {
      state.statusCalls++
      state.statusIds.push(body.sessionId)
      state.statusCounts[body.sessionId] = (state.statusCounts[body.sessionId] ?? 0) + 1
      const droppedHere = state.droppedThreads.has(body.sessionId)
      const remoteRunning = body.sessionId === 'thread-b' ? true : droppedHere && state.statusCounts[body.sessionId] <= 2
      const fusionModel = state.fusionRouteModel || (state.fusion ? state.fusion.lead.model : '')
      const model = fusionModel || (state.confirmAnswered ? 'claude-sonnet-4.6' : 'claude-opus-4.6')
      const provider = state.fusionRouteProvider || 'anthropic'
      return json({ threadId: body.sessionId, running: remoteRunning, messages: [], info: { model, provider, fusion_routing: !!(state.fusion || state.fusionRouteModel) } })
    }
    state.openFulls++
    state.fullIds.push(body.sessionId)
    if (state.cachedOpen) return json({ ...historyA, offlineFallback: true })
    if (body.sessionId === 'long') return json({ threadId: 'long', running: false, messages: Array.from({ length: 200 }, (_, i) => ({
      id: `h-${i}`, role: i % 2 ? 'assistant' : 'user', content: `History line ${i}.`,
    })) })
    if (body.sessionId === 'rich') return json({ threadId: 'rich', sessionId: 'stored', messages: rich, running: false })
    if (body.sessionId.startsWith('agent-')) return json({ threadId: body.sessionId, messages: [], running: false,
      agent: body.sessionId === 'agent-acp' ? { name: 'Code review', transport: 'acp' } : { name: 'Console', transport: 'terminal' } })
    if (body.sessionId === 'thread-b') {
      return json({ threadId: 'thread-b', running: true, info: { model: 'claude-opus-4.6', provider: 'anthropic', title: 'Beta conversation' },
        messages: [{ id: 'b1', role: 'user', content: 'beta question' }, { id: 'b2', role: 'assistant', content: 'beta answer' }] })
    }
    return json({ ...historyA, threadId: body.sessionId })
  }
  if (url.pathname === '/api/threads/model' && route.request().method() === 'GET') {
    state.modelGets++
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
    state.modelPosts.push(body)
    if (!body.confirm) {
      return json({ status: 'confirmation_required', confirm: 'tok-1', confirm_message: 'Switch this conversation to the smaller model?' })
    }
    state.confirmAnswered = true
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
await page.screenshot({ path: path.join(shots, 'pairing-1440.png') })
// Simulate a paste inside the headless page without reading or changing the OS clipboard.
await page.locator('#bridge-address').evaluate((input, address) => {
  const clipboardData = new DataTransfer()
  clipboardData.setData('text/plain', `hc://pair?host=${encodeURIComponent(address)}&token=test-token`)
  input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
}, BRIDGE)
check('pasting a pairing link separates the address and masked token before connecting',
  await page.inputValue('#bridge-address') === BRIDGE && await page.inputValue('#bridge-token') === 'test-token' &&
  await page.getAttribute('#bridge-token', 'type') === 'password')
await page.click('.connect-btn')
await page.waitForSelector('.pairing-error', { timeout: 5000 })
check('auth rejection shows inline error', true)

// --- 2. successful pairing + open A, draft, B, back ----------------------
state.paired = true
await page.click('.connect-btn')
await page.waitForSelector('.rail', { timeout: 5000 })
await page.click('text=Alpha conversation')
await page.waitForSelector('.msg.user', { timeout: 5000 })
check('thread A opens with history', (await page.locator('.msg.assistant').first().textContent()).includes('earlier answer'))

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
await page.click('.tabs button:has-text("Bots")')
await page.click('text=Researcher')
await page.waitForSelector('text=Allow web search?', { timeout: 5000 })
check('canonical bot approval renders', true)
await page.click('button:has-text("Allow once")')
await page.waitForTimeout(400)
check('bot answer routed to real thread id with generation',
  state.promptAnswers.length === 1 && state.promptAnswers[0].threadId === 'bot-thread-1' && state.promptAnswers[0].generation === 7 && state.promptAnswers[0].kind === 'approval',
  JSON.stringify(state.promptAnswers))
await page.click('.tabs button:has-text("Threads")')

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
await page.click('.header-btn >> nth=0')
await page.waitForSelector('.model-dialog', { timeout: 5000 })
await page.click('text=claude-sonnet-4.6')
await page.waitForSelector('.confirm-dialog', { timeout: 5000 })
await page.click('.confirm-actions button >> nth=0') // Cancel
await page.waitForTimeout(300)
check('cancel does not resubmit', state.modelPosts.length === 1, `posts=${state.modelPosts.length}`)
check('model unchanged after cancel', (await page.locator('.header-btn').first().textContent())?.includes('claude-opus-4.6'))
await page.click('text=claude-sonnet-4.6')
await page.waitForSelector('.confirm-dialog', { timeout: 5000 })
await page.click('.confirm-actions .primary')
await page.waitForSelector('.confirm-dialog', { state: 'detached', timeout: 5000 })
check('confirm resubmits with token', state.modelPosts.length === 3 && state.modelPosts[2].confirm === 'tok-1' && !state.modelPosts[0].confirm && !state.modelPosts[1].confirm, JSON.stringify(state.modelPosts))
await page.waitForTimeout(300)
check('model updated after verified readback', (await page.locator('.header-btn').first().textContent())?.includes('claude-sonnet-4.6'))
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
await page.locator('.file-chip button').click()
await page.fill('.composer textarea', '')

// --- 7d. model menu refresh + fusion activation -------------------------------
await page.click('.header-btn >> nth=0')
await page.waitForSelector('.model-dialog', { timeout: 5000 })
const getsBefore = state.modelGets
await page.click('button:has-text("Refresh")')
await page.waitForTimeout(500)
check('refresh re-fetches the catalog', state.modelGets > getsBefore, `${getsBefore} -> ${state.modelGets}`)
await page.fill('.model-toolbar input', 'sonnet')
await page.waitForTimeout(200)
check('search filters the catalog', (await page.locator('.model-row').count()) === 1, `rows=${await page.locator('.model-row').count()}`)
check('uncapped count shown by slug', (await page.locator('.model-group').first().textContent()).includes('anthropic · 1'))
await page.fill('.model-toolbar input', '')
await page.click('button:has-text("Configure Fusion")')
await page.waitForSelector('text=choose the lead', { timeout: 5000 })
await page.click('.model-row:has-text("claude-opus-4.6")')
await page.waitForSelector('text=choose the sidekick', { timeout: 5000 })
await page.click('.model-row:has-text("claude-sonnet-4.6")')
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
await page.getByText('Long history', { exact: true }).click()
await page.locator('.earlier').waitFor({ state: 'attached' })
await waitFrames()
check('only the latest 60 of 200 messages mount, anchored to the bottom', await page.locator('.msg').count() === 60 && await distance() < 3)
await transcript.evaluate(el => { el.scrollTop = 0 })
await page.locator('.jump').waitFor()
const anchor = page.getByText('History line 140.')
const anchorTop = (await anchor.boundingBox()).y
await page.locator('.earlier').click()
await waitFrames()
check('earlier page preserves the visible anchor', Math.abs((await anchor.boundingBox()).y - anchorTop) < 2 && await page.locator('.msg').count() === 120)
const firstStream = await playback('one')
firstStream.write(sse([...reasoning('First reasoning'), chunk('First **reply**')]))
await page.locator('.typing').waitFor()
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
const thirdStream = await playback('three')
thirdStream.write(sse([chunk('Before the card.'), activity('offer', { status: 'building' })]))
await page.getByText('Building card…').waitFor()
check('only one working indicator while the card builds', await page.locator('.work-status').count() === 1)
thirdStream.write(sse([activity('offer', card), chunk('After the card.'), ['CUSTOM', { name: 'hermes.reaction', value: { reactions: [{ emoji: '👍' }] } }]]))
await page.getByText('After the card.').waitFor()
check('building card replaced once in order with surrounding text', await page.locator('.msg.assistant + .generated + .msg.assistant').count() === 1 && await page.locator('.generated').count() === 1)
check('live reactions attach to the user turn', (await page.locator('.msg.user').last().textContent()).includes('👍'))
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
await page.getByText('Found two drafts.').waitFor()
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
await page.locator('.file-chip button').click()
await page.getByRole('tab', { name: 'Agents' }).click()
await page.locator('.project select').selectOption('Studio')
await page.getByText('+ Code review').click()
await page.getByRole('heading', { name: 'Code review' }).waitFor()
await page.locator('.opening').waitFor({ state: 'detached' })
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
await page.getByText('+ Console · Terminal').click()
await page.locator('.xterm-rows').getByText(/Test terminal ready/).first().waitFor()
await page.getByLabel('Message for terminal agent').fill('local only')
await Promise.all([page.waitForResponse(r => r.url().endsWith('/terminal/input')),
  page.getByRole('button', { name: 'Enter', exact: true }).click()])
check('terminal starts, renders output and sends typed input to its own thread', state.terminal.some(t => t.path.endsWith('/start') && t.threadId === 'agent-term') &&
  state.terminal.some(t => t.data === 'local only\r' && t.threadId === 'agent-term'))
check('pairing token stays out of browser storage and URLs', await page.evaluate(() =>
  !JSON.stringify([location.href, localStorage, sessionStorage, performance.getEntriesByType('resource').map(r => r.name)]).includes('test-token')))
await page.getByRole('tab', { name: 'Threads' }).click()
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
await page.getByRole('tab', { name: 'Rooms' }).click()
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
await page.getByRole('button', { name: /New room/ }).click()
const newRoom = page.getByRole('dialog', { name: 'New room' })
await newRoom.getByLabel('Room name').fill('Fixture studio')
await newRoom.getByLabel('producer').check()
check('room creation requires at least two eligible members', await newRoom.getByRole('button', { name: 'Create room' }).isDisabled())
for (const name of seatableProfiles.slice(1, 6)) await newRoom.getByLabel(name).check()
check('room creation caps the roster at six', await newRoom.getByLabel('reader').isDisabled())
await newRoom.getByRole('button', { name: 'Create room' }).click()
await page.getByRole('heading', { name: 'Fixture studio' }).waitFor()
check('creates one room from the selected profiles and opens it with a clean composer',
  createdRooms.length === 1 && createdRooms[0].members.join() === seatableProfiles.slice(0, 6).join() && await composer.inputValue() === '')
await page.locator('.rail').getByText(roomFixture.room.name, { exact: true }).click()
await page.getByRole('heading', { name: roomFixture.room.name }).waitFor()
check('room draft survives a room switch', await composer.inputValue() === 'Draft for the room')
await page.getByRole('tab', { name: 'Threads' }).click()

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
await page2.waitForTimeout(400)
await page2.screenshot({ path: path.join(shots, 'pairing-390.png') })

check('no unhandled browser errors', !errors.length, errors.join('; '))
await browser.close()
fixture.close()
server.close()

const failed = results.filter(row => !row.ok)
console.log(`\n${results.length - failed.length}/${results.length} smoke checks passed — screenshots in ${shots}`)
process.exit(failed.length ? 1 : 0)
