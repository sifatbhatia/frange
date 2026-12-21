import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import jsQR from 'jsqr'
import { pairingMatrix } from './dist/qr.js'
import { Access } from './dist/access.js'
import { gateway } from './dist/gateway.js'

const auth = token => ({ authorization: `Bearer ${token}` })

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

async function fixture(t) {
  let now = Date.now()
  const access = new Access(() => {}, () => now)
  const master = randomBytes(32).toString('base64url')
  const requests = []
  const streams = new Set()
  const upstream = createServer(async (req, res) => {
    if (req.headers.authorization !== auth(master).authorization) return res.writeHead(401).end()
    const body = []
    for await (const part of req) body.push(part)
    requests.push({ path: req.url, cookie: !!req.headers.cookie, body: Buffer.concat(body).toString() })
    if (req.url === '/api/frange/events' || req.url === '/copilotkit/agent/hermes/run') {
      streams.add(res)
      res.once('close', () => streams.delete(res))
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: {"type":"RUN_STARTED"}\n\n')
      return
    }
    const data = { ok: true, gateway: true, rooms: [], bots: [], agents: [], threads: [], livePicker: true,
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

test('phone browser removes the invitation, waits for PC approval, then loads the workspace', { timeout: 30000 }, async t => {
  const { base, access, requests } = await fixture(t)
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
  assert.deepEqual(errors, [])
  assert.equal(await page.evaluate(() => localStorage.length), 0)
  access.revoke(1)
  await page.getByText(/Scan a new code/).waitFor({ timeout: 13000 })
})
