/**
 * Live browser viewport activity builder + reverse proxy to Hermes native `:8788/api/browser/live/*`.
 *
 * Emits `hermes-browser-live` AG-UI activity snapshots during `browser_exec` (and related browser
 * tools) so Windows, Android, and iOS/macOS render a Hark-Pro-style inline browser viewport card
 * with live streaming frames, a floating status pill, and a full-screen interactive takeover modal.
 */
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { registerMediaPath } from './media.js'

const BROWSER_TOOLS = new Set([
  'browser_exec',
  'browser_cdp',
  'browser_navigate',
  'browser_click',
  'browser_type',
  'browser_snapshot',
  'browser_scroll',
  'browser_back',
  'browser_press',
  'browser_vision',
])

const STEP_COMMENT_RE = /^\s*#\s*(.+?)\s*$/
const URL_HINT_RE = /https?:\/\/[^\s'"`)\]>]+/i

export function isBrowserToolName(name: string | null | undefined): boolean {
  if (!name) return false
  const clean = name.replace(/^hermes_/, '').trim().toLowerCase()
  return BROWSER_TOOLS.has(clean)
}

export function extractBrowserLabel(codeOrArgs: unknown): string {
  if (typeof codeOrArgs === 'string') {
    for (const line of codeOrArgs.split(/\r?\n/).slice(0, 8)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const m = STEP_COMMENT_RE.exec(trimmed)
      if (m) return m[1].slice(0, 90)
      break
    }
    return 'Using browser…'
  }
  if (codeOrArgs && typeof codeOrArgs === 'object') {
    const obj = codeOrArgs as Record<string, unknown>
    if (typeof obj.code === 'string') return extractBrowserLabel(obj.code)
    if (typeof obj.url === 'string' && obj.url.trim()) return `Opening ${obj.url.trim().slice(0, 60)}`
    if (typeof obj.action === 'string' && obj.action.trim()) return `Browser: ${obj.action.trim()}`
  }
  return 'Using browser…'
}

export function extractBrowserUrlHint(codeOrArgs: unknown): string {
  if (typeof codeOrArgs === 'string') {
    const m = URL_HINT_RE.exec(codeOrArgs)
    return m ? m[0].slice(0, 240) : ''
  }
  if (codeOrArgs && typeof codeOrArgs === 'object') {
    const obj = codeOrArgs as Record<string, unknown>
    if (typeof obj.url === 'string' && obj.url.trim()) return obj.url.trim().slice(0, 240)
    if (typeof obj.code === 'string') return extractBrowserUrlHint(obj.code)
  }
  return ''
}

export interface BrowserLiveActivity {
  sessionId: string
  active: boolean
  interactive: boolean
  label: string
  url: string
  title: string
  success?: boolean
  width?: number
  height?: number
  frameUrl: string
  statusUrl: string
  inputUrl: string
  snapshotUrl?: string
}

function liveEndpoints(sessionId: string) {
  const enc = encodeURIComponent(sessionId || 'latest')
  return {
    frameUrl: `/api/browser/live/${enc}/frame`,
    statusUrl: `/api/browser/live/${enc}/status`,
    inputUrl: `/api/browser/live/${enc}/input`,
  }
}

export function buildBrowserStartActivity(sessionId: string, args: unknown): BrowserLiveActivity {
  const sid = sessionId || 'latest'
  return {
    sessionId: sid,
    active: true,
    interactive: true,
    label: extractBrowserLabel(args),
    url: extractBrowserUrlHint(args),
    title: '',
    ...liveEndpoints(sid),
  }
}

function tryParseJson(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  // Hermes wraps external tool outputs (including browser_exec) in
  // `<untrusted_tool_result source="...">...\n\n{...}\n</untrusted_tool_result>`.
  // Try the whole string first, then the outermost `{...}` slice.
  const candidates: string[] = []
  if (trimmed.startsWith('{')) candidates.push(trimmed)
  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = trimmed.slice(firstBrace, lastBrace + 1)
    if (sliced !== trimmed) candidates.push(sliced)
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      // Fall through to next candidate.
    }
  }
  return null
}

function candidateScreenshotDirs(): string[] {
  const homes = new Set<string>()
  if (process.env.HERMES_HOME?.trim()) homes.add(path.resolve(process.env.HERMES_HOME.trim()))
  if (process.env.LOCALAPPDATA?.trim()) homes.add(path.resolve(process.env.LOCALAPPDATA.trim(), 'hermes'))
  homes.add(path.resolve(os.homedir(), '.hermes'))
  const dirs: string[] = []
  for (const h of homes) {
    const primary = path.join(h, 'cache', 'screenshots')
    if (fs.existsSync(primary)) dirs.push(primary)
    const profilesDir = path.join(h, 'profiles')
    try {
      if (fs.existsSync(profilesDir)) {
        for (const entry of fs.readdirSync(profilesDir, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue
          const sub = path.join(profilesDir, entry.name, 'cache', 'screenshots')
          if (fs.existsSync(sub)) dirs.push(sub)
        }
      }
    } catch { /* ignore unreadable profile dir */ }
  }
  return dirs
}

/**
 * Hermes `tui_gateway` unwraps tool results down to `output` before emitting `tool.complete`
 * or transcript history rows, dropping the sibling `live_browser.snapshot_path` field.
 * `browser/live_view.py` deterministically persists each step's frame to
 * `<hermesHome>/cache/screenshots/browser_live_<safeSessionId>_<epochMs>.jpg` within tens of
 * milliseconds of the tool row's timestamp, so match it directly on disk.
 */
export function findPersistedBrowserSnapshot(sessionId: string, tsHint?: number): string {
  const sid = (sessionId || '').trim()
  if (!sid || sid === 'latest') return ''
  const safeId = sid.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32) || 'session'
  const prefix = `browser_live_${safeId}_`
  const targetMs = typeof tsHint === 'number' && Number.isFinite(tsHint)
    ? (tsHint < 1e12 ? Math.round(tsHint * 1000) : Math.round(tsHint))
    : null
  const maxDeltaMs = 15_000

  let bestPath = ''
  let bestDelta = Infinity
  let latestTs = -1

  for (const dir of candidateScreenshotDirs()) {
    let entries: string[]
    try {
      entries = fs.readdirSync(dir)
    } catch {
      continue
    }
    for (const name of entries) {
      if (!name.startsWith(prefix) || !name.endsWith('.jpg')) continue
      const tsStr = name.slice(prefix.length, -4)
      const fileTs = Number(tsStr)
      if (!Number.isFinite(fileTs)) continue
      const full = path.join(dir, name)
      if (targetMs !== null) {
        const delta = Math.abs(fileTs - targetMs)
        if (delta <= maxDeltaMs && delta < bestDelta) {
          bestDelta = delta
          bestPath = full
        }
      } else if (fileTs > latestTs) {
        latestTs = fileTs
        bestPath = full
      }
    }
  }
  return bestPath
}

export function buildBrowserCompleteActivity(
  sessionId: string,
  result: unknown,
  fallback?: { label?: string; url?: string; ts?: number },
): BrowserLiveActivity {
  const obj = tryParseJson(result)
  const meta = (obj?.live_browser && typeof obj.live_browser === 'object'
    ? obj.live_browser
    : null) as Record<string, unknown> | null
  const sid = (typeof meta?.session_id === 'string' && meta.session_id.trim())
    || sessionId
    || 'latest'
  const hasErrorText = (typeof result === 'string' && /could not be started|is not installed|timed out|failed/i.test(result))
    || (typeof obj?.error === 'string' && obj.error.trim().length > 0)
  const success = typeof meta?.success === 'boolean'
    ? meta.success
    : (typeof obj?.success === 'boolean' ? obj.success : !hasErrorText)
  const snapshotPath = (typeof meta?.snapshot_path === 'string' && meta.snapshot_path.trim())
    || (typeof obj?.screenshot_path === 'string' && obj.screenshot_path.trim())
    || (success ? findPersistedBrowserSnapshot(sid, fallback?.ts) : '')
  const registered = snapshotPath ? registerMediaPath(snapshotPath) : null
  const title = typeof meta?.title === 'string' ? meta.title.trim() : ''
  const url = (typeof meta?.url === 'string' && meta.url.trim()) || fallback?.url || ''
  const label = (typeof meta?.label === 'string' && meta.label.trim())
    || title
    || fallback?.label
    || 'Finished browsing'
  const width = typeof meta?.width === 'number' && meta.width > 0 ? meta.width : undefined
  const height = typeof meta?.height === 'number' && meta.height > 0 ? meta.height : undefined

  return {
    sessionId: sid,
    active: false,
    interactive: true,
    label,
    url,
    title,
    success,
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    ...liveEndpoints(sid),
    ...(registered ? { snapshotUrl: registered.apiPath } : {}),
  }
}

/**
 * Local socket pool for the loopback hop to `:8788`, so frame polls reuse connections instead of
 * dialing per request. Purely a connection pool: it adds no header and nothing is sent upstream.
 */
const upstreamPool = new http.Agent({ keepAlive: true, keepAliveMsecs: 15_000, maxSockets: 16, maxFreeSockets: 4 })

/**
 * Proxy `/api/browser/live/*` from Interfrange bridge (`:8787`) to native Hermes (`:8788`)
 * so desktop, Android, and iOS clients reach live frames & interactive takeover over one port.
 */
export function proxyBrowserLiveRequest(
  req: IncomingMessage,
  res: ServerResponse,
  pathWithQuery: string,
  token: string,
): void {
  const targetBase = (process.env.HERMES_FRANGE_URL?.trim() || 'http://127.0.0.1:8788').replace(/\/+$/, '')
  let upstream: URL
  try {
    upstream = new URL(pathWithQuery, `${targetBase}/`)
  } catch {
    res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"invalid browser live URL"}')
    return
  }

  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
  }
  if (req.headers['content-type']) headers['content-type'] = String(req.headers['content-type'])
  if (req.headers['if-none-match']) headers['if-none-match'] = String(req.headers['if-none-match'])
  if (req.headers.accept) headers.accept = String(req.headers.accept)

  const proxyReq = http.request(
    {
      hostname: upstream.hostname,
      port: upstream.port ? Number(upstream.port) : 8788,
      path: upstream.pathname + upstream.search,
      method: req.method || 'GET',
      headers,
      agent: upstreamPool,
      timeout: 25_000,
    },
    proxyRes => {
      const outHeaders: Record<string, string | string[]> = {}
      for (const [k, v] of Object.entries(proxyRes.headers)) {
        if (v !== undefined) outHeaders[k] = v
      }
      res.writeHead(proxyRes.statusCode ?? 502, outHeaders)
      proxyRes.pipe(res)
    },
  )

  proxyReq.on('error', err => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' }).end(
        JSON.stringify({ error: `Hermes live browser unreachable: ${err.message}` }),
      )
    } else {
      res.end()
    }
  })

  // Release the upstream request when the CLIENT goes away (a viewer closing mid long-poll).
  // This must watch the response, not the request: a request stream also emits 'close' as soon
  // as its body has been read, which for a POST is before Hermes has answered — cancelling there
  // turned every takeover input into a 502.
  res.on('close', () => {
    if (!res.writableEnded && !proxyReq.destroyed) proxyReq.destroy()
  })

  if (req.method === 'POST' || req.method === 'PUT') {
    req.pipe(proxyReq)
  } else {
    proxyReq.end()
  }
}
