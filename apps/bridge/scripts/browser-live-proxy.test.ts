/**
 * The live-browser reverse proxy (:8787 -> Hermes :8788): takeover input is a POST with a body,
 * frames are GETs, and a client that goes away must release the upstream request.
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'

let upstream: http.Server
let front: http.Server
let frontUrl = ''
const seen: { method: string; url: string; auth: string; body: string }[] = []
let upstreamAborted = 0

before(async () => {
  upstream = http.createServer((req, res) => {
    let body = ''
    req.on('data', c => { body += c })
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', auth: String(req.headers.authorization ?? ''), body })
      if (req.url?.includes('/slow/')) {
        // A long-poll that never answers: only a client disconnect ends it.
        res.on('close', () => { if (!res.writableEnded) upstreamAborted += 1 })
        return
      }
      // Answer a little later than the request body ends, as a real browser action does.
      setTimeout(() => {
        if (req.method === 'POST') {
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, echoed: JSON.parse(body) }))
        } else {
          res.writeHead(200, { 'content-type': 'image/jpeg', etag: '"bf-7"', 'x-browser-seq': '7' }).end(Buffer.from('JPEG'))
        }
      }, 40)
    })
  })
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve))
  process.env.HERMES_FRANGE_URL = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`

  const { proxyBrowserLiveRequest } = await import('../src/browser-live.js')
  front = http.createServer((req, res) => proxyBrowserLiveRequest(req, res, req.url ?? '/', 'test-token'))
  await new Promise<void>(resolve => front.listen(0, '127.0.0.1', resolve))
  frontUrl = `http://127.0.0.1:${(front.address() as AddressInfo).port}`
})

after(() => {
  front.closeAllConnections()
  upstream.closeAllConnections()
  front.close()
  upstream.close()
})

test('takeover input (POST with a body) reaches Hermes and its answer comes back', async () => {
  const action = { type: 'click', nx: 0.25, ny: 0.5 }
  const res = await fetch(`${frontUrl}/api/browser/live/sess-1/input`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(action),
  })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { ok: true, echoed: action })
  const hit = seen.at(-1)!
  assert.equal(hit.method, 'POST')
  assert.equal(hit.url, '/api/browser/live/sess-1/input')
  assert.equal(hit.auth, 'Bearer test-token')
})

test('frames pass through with the headers the long-poll depends on', async () => {
  const res = await fetch(`${frontUrl}/api/browser/live/sess-1/frame?after=6&wait=1500`)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('etag'), '"bf-7"')
  assert.equal(res.headers.get('x-browser-seq'), '7')
  assert.equal(Buffer.from(await res.arrayBuffer()).toString(), 'JPEG')
  assert.equal(seen.at(-1)!.url, '/api/browser/live/sess-1/frame?after=6&wait=1500')
})

test('a viewer that disconnects mid long-poll releases the upstream request', async () => {
  const controller = new AbortController()
  const pending = fetch(`${frontUrl}/api/browser/live/slow/frame?after=7&wait=5000`, { signal: controller.signal })
  await new Promise(resolve => setTimeout(resolve, 80))
  controller.abort()
  await assert.rejects(pending)
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.equal(upstreamAborted, 1)
})
