import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile, readdir } from 'node:fs/promises'
import { pipeline } from 'node:stream'
import { extname } from 'node:path'
import { Access } from './access.js'

const get = new Set([
  '/health', '/api/sessions', '/api/bots', '/api/rooms', '/api/rooms/events',
  '/api/threads/model', '/api/threads/tool-result', '/api/frange/events',
  '/api/agents', '/api/agents/threads', '/api/fusion/status', '/api/requests',
])
const post = new Set([
  '/api/bots/open', '/api/rooms', '/api/rooms/open', '/api/rooms/send', '/api/rooms/control',
  '/api/threads/open', '/api/threads/model', '/api/threads/reasoning', '/api/threads/fusion',
  '/api/threads/steer', '/api/threads/interrupt', '/api/prompts/respond', '/api/uploads',
  '/copilotkit/agent/hermes/run', '/api/files/read',
])
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
}

async function phoneFiles() {
  const root = new URL('./phone/', import.meta.url)
  const files = new Map<string, { type: string; content: Buffer }>()
  const paths = ['index.html', 'manifest.webmanifest', 'app-icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
    ...(await readdir(new URL('assets/', root))).map(name => `assets/${name}`)]
  for (const path of paths) {
    const type = mime[extname(path)]
    if (type) files.set(path === 'index.html' ? '/' : '/' + encodeURI(path),
      { type, content: await readFile(new URL(path, root)) })
  }
  return files
}

function reply(res: ServerResponse, status: number, body: object = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
}

interface Upstream { port: number; token: string }

// Use a fixed destination and construct a fresh request. Never forward client
// Host, cookies, forwarding headers, redirects, CORS or credentials verbatim.
function forward(req: IncomingMessage, res: ServerResponse, upstream: Upstream, signal: AbortSignal) {
  const size = Number(req.headers['content-length'] ?? 0)
  if (req.headers['transfer-encoding'] || !Number.isSafeInteger(size) || size < 0 ||
      (req.method === 'GET' && size !== 0)) return reply(res, 400)
  const max = req.url === '/api/uploads' ? 36 * 1024 ** 2 : 2 * 1024 ** 2
  if (size > max) return reply(res, 413)
  if (req.method === 'POST' && (!size || req.headers['content-type']?.split(';')[0] !== 'application/json'))
    return reply(res, 415)
  // Earlier hosts exposed /api/files/read before it required a known conversation.
  const upstreamPath = req.url === '/api/files/read' ? '/api/files/read-scoped' : req.url
  const remote = request({
    hostname: '127.0.0.1', port: upstream.port, method: req.method, path: upstreamPath,
    signal, agent: false, headers: {
      authorization: `Bearer ${upstream.token}`, accept: 'application/json, text/event-stream',
      ...(size ? { 'content-type': 'application/json', 'content-length': size } : {}),
    },
  }, response => {
    const status = response.statusCode ?? 502
    const type = response.headers['content-type']?.split(';')[0]
    if ((status >= 300 && status < 400) || !['application/json', 'text/event-stream'].includes(type ?? '')) {
      response.destroy()
      return reply(res, 502)
    }
    res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'X-Accel-Buffering': 'no' })
    res.flushHeaders()
    pipeline(response, res, () => remote.destroy())
  })
  remote.on('error', () => {
    if (res.headersSent || signal.aborted) res.destroy()
    else reply(res, 502)
  })
  // Abort after response headers too: a long-running SSE response must not
  // outlive the device grant even when the original request has finished.
  const abort = () => { remote.destroy(); res.destroy() }
  signal.addEventListener('abort', abort, { once: true })
  res.on('close', () => { signal.removeEventListener('abort', abort); remote.destroy() })
  remote.setTimeout(120_000, () => remote.destroy())
  req.pipe(remote)
}

export async function gateway(access: Access, upstream: Upstream) {
  if (!upstream.token) throw Error('No local pairing.')
  const files = await phoneFiles()
  let origin: URL | undefined
  let attempts = 0
  const server = createServer({ headersTimeout: 10_000, requestTimeout: 60_000, maxHeaderSize: 8192 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('X-Robots-Tag', 'noindex, nofollow')
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'")
    if (!origin || (origin.host !== req.headers.host &&
        !(origin.protocol === 'https:' && req.headers.host === `${origin.hostname}:443`)))
      return reply(res, 403)
    const raw = req.url ?? ''
    // Android cameras launch Chrome with a cross-site navigation. Only the
    // public, credential-free document may be entered from another app.
    const navigation = raw === '/' && req.method === 'GET' &&
      req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document'
    if (!navigation && ((req.headers.origin !== undefined && req.headers.origin !== origin.origin) ||
        (req.headers['sec-fetch-site'] && !['none', 'same-origin'].includes(req.headers['sec-fetch-site'])))
    ) return reply(res, 403)
    const file = files.get(raw)
    if (file && (req.method === 'GET' || req.method === 'HEAD')) {
      return res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': file.content.length }).end(file.content)
    }
    const token = /^Bearer ([\w-]{43,47})$/.exec(req.headers.authorization ?? '')?.[1]
    if (!token) return reply(res, 401)
    if (req.method === 'POST' && (raw === '/join' || raw === '/check')) {
      if (++attempts > 80) return reply(res, 429)
      if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0) return reply(res, 400)
      const result = raw === '/join' ? access.claim(token) : access.poll(token)
      return result ? reply(res, 200, result) : reply(res, 410)
    }
    const device = access.authorize(token)
    if (!device) return reply(res, 401)
    if (raw === '/leave' && req.method === 'POST') {
      access.revoke(device.id)
      return reply(res, 200, { ok: true })
    }
    const [path, query, extra] = raw.split('?')
    const allowed = req.method === 'GET' ? get : req.method === 'POST' ? post : undefined
    if (!allowed?.has(path) || extra !== undefined || raw.length > 4096 || raw.includes('#') || raw.includes('\\') ||
        (query && (req.method !== 'GET' || [...new URLSearchParams(query).keys()].some(k =>
          !['limit', 'offset', 'cursor', 'query', 'sessionId', 'toolCallId', 'threadId', 'refresh', 'roomId', 'since'].includes(k)))))
      return reply(res, 403)
    forward(req, res, upstream, device.shutdown.signal)
  })
  server.maxConnections = 64
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No local listener.')
  const target = `127.0.0.1:${address.port}`
  const clock = setInterval(() => { attempts = 0; access.sweep() }, 1000)
  return {
    target,
    bind(url: string) {
      if (origin || (url !== `http://${target}` && !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.opentunnel\.xyz\/?$/.test(url)))
        throw Error('Unexpected tunnel endpoint.')
      origin = new URL(url)
      return origin.origin
    },
    close() {
      origin = undefined
      clearInterval(clock)
      access.close()
      server.close()
      server.closeAllConnections()
    },
  }
}
