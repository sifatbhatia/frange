import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer, get } from 'node:http'
import { text } from 'node:stream/consumers'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import jsQR from 'jsqr'
import { pairingMatrix } from './dist/qr.js'
import { Access } from './dist/access.js'
import { gateway } from './dist/gateway.js'
import { routeName } from './dist/route.js'

const auth = token => ({ authorization: `Bearer ${token}` })

test('a Home Screen install keeps the same public label, not access, over restarts', async t => {
  const root = await mkdtemp(join(tmpdir(), 'interfrange-route-'))
  t.after(() => rm(root, { recursive: true }))
  const name = await routeName(root)
  assert.match(name, /^if-[a-f0-9]{20}$/)
  assert.equal(await routeName(root), name)
  assert.notEqual(await routeName(join(root, 'other')), name)
})

test('Windows matrix decodes at the actual 200px budget with four quiet modules', () => {
  const text = `https://if-${randomBytes(10).toString('hex')}.example.invalid/#join=${randomBytes(32).toString('base64url')}`
  const rows = pairingMatrix(text)
  const scale = Math.floor(200 / (rows.length + 8))
  const size = (rows.length + 8) * scale
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255)
  for (let y = 0; y < size; ++y) for (let x = 0; x < size; ++x) {
    if (rows[Math.floor(y / scale) - 4]?.[Math.floor(x / scale) - 4] !== '1') continue
    const pixel = (y * size + x) * 4
    pixels.fill(26, pixel, pixel + 3)
  }
  assert.ok(jsQR(pixels, size, size)?.data === text)
})

async function fixture(t, respond) {
  let now = Date.now()
  const access = new Access(() => {}, () => now)
  const master = randomBytes(32).toString('base64url')
  const requests = []
  const streams = new Set()
  const upstream = createServer(async (req, res) => {
    if (req.headers.authorization !== auth(master).authorization) return res.writeHead(401).end()
    const body = []
    for await (const part of req) body.push(part)
    const content = Buffer.concat(body).toString()
    requests.push({ path: req.url, cookie: !!req.headers.cookie, body: content })
    if (req.url === '/api/frange/events' || req.url === '/copilotkit/agent/hermes/run') {
      streams.add(res)
      res.once('close', () => streams.delete(res))
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: {"type":"RUN_STARTED"}\n\n')
      return
    }
    const data = respond?.(req, content) ?? { ok: true, gateway: true, rooms: [], bots: [], agents: [], threads: [], livePicker: true,
      sessions: [{ id: 'replay', title: 'Test conversation' }] }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'unused=true', 'Access-Control-Allow-Origin': '*' })
    res.end(JSON.stringify(data))
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  t.after(() => { upstream.close(); upstream.closeAllConnections() })
  const service = await gateway(access, { port: upstream.address().port, token: master })
  t.after(() => service.close())
  const base = service.bind(`http://${service.target}`)
  const read = (path, token, headers = {}) => fetch(base + path, { headers: { ...auth(token), ...headers } })
  const post = (path, token, body) => fetch(base + path, { method: 'POST', headers: {
    ...auth(token), 'content-type': 'application/json' }, body })
  async function enroll() {
    const { claim, code } = await (await post('/join', access.invite())).json()
    assert.ok(access.decide(code))
    return (await post('/check', claim)).json()
  }
  return { access, requests, streams, base, read, post, enroll, master, tick: ms => { now += ms; access.sweep() } }
}

test('Android external navigation can install the public shell but never access the API', async t => {
  const { base, enroll, requests } = await fixture(t)
  const headers = { 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' }
  // fetch overwrites Sec-Fetch-Mode with cors, unlike an Android VIEW intent.
  const navigate = async (path, extra = {}) => {
    const [response] = await once(get(base + path, { headers: { ...headers, ...extra } }), 'response')
    return { status: response.statusCode, body: await text(response) }
  }
  const page = await navigate('/')
  assert.equal(page.status, 200)
  assert.match(page.body, /rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon.png"/)
  const manifest = await (await fetch(base + '/manifest.webmanifest')).json()
  assert.equal(manifest.start_url, './')
  assert.equal(manifest.display, 'standalone')
  for (const [path, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) {
    const response = await fetch(base + '/' + path)
    assert.equal(response.headers.get('content-type'), 'image/png')
    const data = Buffer.from(await response.arrayBuffer())
    assert.equal(data.readUInt32BE(16), size)
    assert.equal(data.readUInt32BE(20), size)
    if (size !== 180) assert.ok(manifest.icons.some(i => i.src === './' + path && i.sizes === `${size}x${size}`))
  }
  const { token } = await enroll()
  assert.equal((await navigate('/api/bots', auth(token))).status, 403)
  assert.equal(requests.length, 0)
})

test('the PC must approve one timely claim and only that phone can finish', async t => {
  const { access, read, post, tick, requests, master } = await fixture(t)
  const expired = access.invite()
  tick(300_001)
  assert.equal((await post('/join', expired)).status, 410)
  const invite = access.invite()
  const replies = await Promise.all([post('/join', invite), post('/join', invite)])
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 410])
  const { claim, code } = await replies.find(r => r.ok).json()
  assert.equal((await post('/check', claim)).status, 200)
  assert.equal((await read('/api/bots', claim)).status, 401)
  assert.equal((await read('/api/bots', master)).status, 401)
  assert.equal(access.decide('deny'), false)
  assert.equal(access.decide(code), false)
  assert.equal((await post('/check', claim)).status, 410)
  const next = access.claim(access.invite())
  tick(90001)
  assert.ok(!access.decide(next.code))
  const last = access.claim(access.invite())
  assert.ok(access.decide(last.code))
  assert.equal((await post('/check', claim)).status, 410)
  assert.ok((await post('/check', last.claim)).ok)
  assert.equal((await post('/check', last.claim)).status, 410)
  assert.equal(requests.length, 0)
})

test('only selected routes pass; reconnect reads, upload and interrupt reach the fixture once', async t => {
  const { requests, read, post, enroll } = await fixture(t)
  const { token } = await enroll()
  for (const path of ['/api/pairing', '/api/restart', '/api/rpc', '/api/providers', '/api/bots?token=invalid']) {
    assert.equal((await read(path, token)).status, 403)
  }
  assert.equal((await read('/health', token, { origin: 'https://other.invalid' })).status, 403)
  assert.equal(requests.length, 0)
  const list = await read('/api/sessions?limit=1', token, { cookie: 'test=1' })
  assert.equal(list.status, 200)
  assert.equal(list.headers.get('set-cookie'), null)
  assert.equal(list.headers.get('access-control-allow-origin'), null)
  assert.equal(requests[0].cookie, false)
  const body = JSON.stringify({ data: randomBytes(98304).toString('base64') })
  assert.ok((await post('/api/uploads', token, body)).ok)
  assert.ok(requests[1].body === body)
  for (const path of ['threads/open', 'prompts/respond', 'threads/interrupt'])
    assert.ok((await post('/api/' + path, token, '{}')).ok)
  assert.equal(requests.length, 5)
})

test('an approved device can request a file only through the scoped host endpoint', async t => {
  const { requests, post, read, enroll } = await fixture(t)
  const { token } = await enroll()
  const body = JSON.stringify({ path: 'src/Sample File.ts', threadId: 'example-chat', line: 2 })
  assert.equal((await post('/api/files/read', 'invalid', body)).status, 401)
  assert.equal((await read('/api/files/read', token)).status, 403)
  assert.equal((await post('/api/files/read-scoped', token, body)).status, 403)
  assert.ok((await post('/api/files/read', token, body)).ok)
  assert.deepEqual(requests, [{ path: '/api/files/read-scoped', cookie: false, body }])
})

test('revocation and expiry cut off already-streaming replies and do not disconnect a second phone', { timeout: 8000 }, async t => {
  const { streams, access, read, post, enroll, tick } = await fixture(t)
  const a = await enroll(), b = await enroll()
  const event = await read('/api/frange/events', a.token)
  const run = await post('/copilotkit/agent/hermes/run', a.token, '{}')
  const other = await read('/api/frange/events', b.token)
  const readers = [event, run, other].map(res => res.body.getReader())
  for (const reader of readers) assert.ok((await reader.read()).value.length > 0)
  assert.equal(streams.size, 3)
  access.revoke(a.id)
  for (const reader of readers.slice(0, 2)) await assert.rejects(reader.read())
  assert.equal((await read('/api/bots', a.token)).status, 401)
  assert.equal((await read('/api/bots', b.token)).status, 200)
  await delay(80)
  assert.equal(streams.size, 1)
  tick(8 * 3600_000)
  await assert.rejects(readers[2].read())
  assert.equal((await read('/api/bots', b.token)).status, 401)
})

async function approvedPhone(t, { base, access, requests }) {
  const browser = await chromium.launch({ headless: true }).catch(() => chromium.launch({ channel: 'msedge', headless: true }))
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', e => errors.push(e.name))
  await page.goto(base)
  const invite = access.invite()
  await page.evaluate(value => { location.hash = 'join=' + value; location.reload() }, invite)
  await page.getByRole('button', { name: 'Request access' }).click()
  const code = await page.locator('.remote-number').textContent()
  assert.ok(page.url() === `${base}/`)
  assert.equal(requests.length, 0)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  assert.ok(access.decide(code))
  await page.locator('.app').waitFor()
  await page.getByText('Test conversation', { exact: true }).first().waitFor({ state: 'attached' })
  assert.ok(requests.some(r => r.path === '/api/bots'))
  t.after(() => assert.deepEqual(errors, []))
  assert.equal(await page.evaluate(() => localStorage.length), 0)
  return page
}

test('phone browser removes the invitation, waits for PC approval, then loads the workspace', { timeout: 30000 }, async t => {
  const service = await fixture(t)
  const page = await approvedPhone(t, service)
  const { access } = service
  access.revoke(1)
  await page.getByText(/Scan a new code/).waitFor({ timeout: 13000 })
})

test('phone rich Markdown opens a line through the scoped gateway', { timeout: 30000 }, async t => {
  const service = await fixture(t, req => {
    if (req.url === '/api/threads/open') return {
      threadId: 'fixture-thread', sessionId: 'replay', running: false,
      messages: [{ id: 'answer', role: 'assistant', content: 'Look at **[the sample](<src/Sample File.ts:2>)**.' }],
    }
    if (req.url === '/api/files/read-scoped') return {
      kind: 'code', name: 'Sample File.ts', displayPath: 'src/Sample File.ts', content: 'first\nsecond\nthird',
    }
  })
  const page = await approvedPhone(t, service)
  await page.getByRole('button', { name: 'Open sidebar' }).click()
  await page.getByRole('navigation', { name: 'Conversations' }).getByText('Test conversation', { exact: true }).click()
  await page.getByRole('button', { name: 'the sample' }).click()
  const dialog = page.getByRole('dialog', { name: 'Sample File.ts' })
  await dialog.getByText('second', { exact: true }).waitFor()
  const fileRequests = service.requests.filter(r => r.path === '/api/files/read-scoped')
  assert.deepEqual(fileRequests.map(r => JSON.parse(r.body)), [
    { path: 'src/Sample File.ts', line: 2, threadId: 'fixture-thread' },
  ])
  await dialog.getByRole('button', { name: 'Close' }).click()
  assert.equal(await dialog.count(), 0)
  await page.getByRole('button', { name: 'the sample' }).waitFor()
})

test('a clean Home Screen launch scans locally, rejects a different host and recovers after denial', { timeout: 30000 }, async t => {
  const { base, access, requests } = await fixture(t)
  const browser = await chromium.launch({ headless: true }).catch(() => chromium.launch({ channel: 'msedge', headless: true }))
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } })
  page.setDefaultTimeout(7000)
  let external = 0
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === base) return route.continue()
    external++
    return route.abort()
  })
  await page.goto(base)
  const scan = async link => {
    await page.evaluate(matrix => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 8 * (matrix.length + 8)
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = 'black'
      matrix.forEach((row, y) => [...row].forEach((bit, x) => {
        if (bit === '1') ctx.fillRect((x + 4) * 8, (y + 4) * 8, 8, 8)
      }))
      navigator.mediaDevices.getUserMedia = async () => {
        const stream = canvas.captureStream(10)
        window.cameraTrack = stream.getVideoTracks()[0]
        const timer = setInterval(() => {
          if (window.cameraTrack.readyState === 'ended') return clearInterval(timer)
          ctx.fillRect(0, 0, 1, 1)
        }, 80)
        return stream
      }
    }, pairingMatrix(link))
    await page.getByRole('button', { name: 'Scan pairing code' }).click()
    await page.waitForFunction(() => window.cameraTrack?.readyState === 'ended' && !document.querySelector('dialog[open]'))
  }
  await scan('https://other.invalid/#join=' + randomBytes(32).toString('base64url'))
  await page.getByText(/Use a code from this PC/).waitFor()
  await scan(base + '/#join=' + access.invite())
  await page.getByRole('button', { name: 'Request access' }).click()
  await page.locator('.remote-number').waitFor()
  access.decide('deny')
  await page.getByRole('button', { name: 'Scan pairing code' }).waitFor()
  assert.equal(requests.length, 0)
  assert.equal(external, 0)
  await page.evaluate(value => { location.hash = 'join=' + value }, access.invite())
  await page.getByRole('button', { name: 'Request access' }).click()
  assert.ok(access.decide(await page.locator('.remote-number').textContent()))
  await page.locator('.app').waitFor()
  assert.ok(page.url() === base + '/')
  assert.equal(external, 0)
})

test('phone keeps a room draft across an ACP switch and never needs private RPC', { timeout: 35000 }, async t => {
  let room, model = 'local/fast'
  const service = await fixture(t, (req, body) => {
    const url = new URL(req.url, 'http://fixture.invalid')
    if (url.pathname === '/api/rooms') {
      if (req.method === 'GET') return { rooms: room ? [room] : [], seatableProfiles: ['editor', 'reader'] }
      room = { name: JSON.parse(body).name, roomId: 'studio' }
      return { room }
    }
    if (url.pathname === '/api/rooms/open') return { room, rows: [], paging: { latestSeq: 0 } }
    if (url.pathname === '/api/agents/threads') return { threads: [
      { threadId: 'review', title: 'Review thread', agent: 'reviewer', transport: 'acp' },
      { threadId: 'console', title: 'Private console', agent: 'freebuff', transport: 'terminal' },
    ] }
    if (url.pathname === '/api/threads/model') {
      if (req.method === 'POST') { model = JSON.parse(body).model; return { ok: true } }
      if (url.searchParams.get('threadId') === 'review') return { model, agentModels: [
        { value: 'local/fast', name: 'Fast' }, { value: 'local/careful', name: 'Careful' },
      ] }
    }
    if (url.pathname === '/api/threads/open') {
      const { sessionId } = JSON.parse(body)
      return { threadId: sessionId, messages: [], running: false, info: { model },
        agent: sessionId === 'review' ? { name: 'Reviewer', transport: 'acp' } : undefined }
    }
  })
  const page = await approvedPhone(t, service)
  const rpc = []
  page.on('request', req => { if (new URL(req.url()).pathname === '/api/rpc') rpc.push(req.method()) })
  const button = name => page.getByRole('button', { name })
  const open = async name => {
    await button('Open sidebar').click()
    await button(name).click()
  }
  await open('New room')
  await page.getByLabel('Room name').fill('Studio')
  for (const name of ['editor', 'reader']) await page.getByLabel(name, { exact: true }).check()
  await button('Create room').click()
  await page.getByLabel('Room message').fill('Still editing')
  await open('Review thread')
  assert.equal(await page.getByText('Private console').count(), 0)
  await button('Choose a model').click()
  await page.locator('.model-row').filter({ hasText: 'Careful' }).click()
  await button('Choose a model: local/careful').waitFor()
  await open('Studio')
  assert.equal(await page.getByLabel('Room message').inputValue(), 'Still editing')
  await open('Review thread')
  await button('Choose a model: local/careful').waitFor()
  const posted = path => service.requests.filter(req => req.path === path && req.body).map(req => JSON.parse(req.body))
  assert.deepEqual(posted('/api/rooms'), [{ name: 'Studio', members: ['editor', 'reader'] }])
  assert.deepEqual(posted('/api/threads/model'), [{ threadId: 'review', model: 'local/careful' }])
  assert.ok(posted('/api/threads/open').some(body => body.sessionId === 'review' && body.statusOnly))
  await open('Test conversation')
  await button('Activity').click()
  await page.getByText(/private connection to view delegated tasks/).waitFor()
  await page.getByLabel('Notes', { exact: true }).waitFor()
  await button('Close activity').click()
  const composer = page.getByLabel('Message', { exact: true })
  await composer.fill('/status')
  await button('Send').click()
  assert.match(await page.getByRole('alert').innerText(), /private connection/i)
  assert.equal(await composer.inputValue(), '/status')
  await composer.fill('/model')
  await button('Send').click()
  await page.getByRole('dialog').waitFor()
  assert.deepEqual(rpc, [])
})
