/**
 * Hermes `MEDIA:<path>` file tags → `frange-media:` links served by the bridge.
 *
 * Port of gateway/platforms/base.py (hermes-agent): the tag regexes
 * (MEDIA_TAG_CLEANUP_RE / MEDIA_EXTENSIONLESS_TAG_RE), the protected-span masking
 * (fenced code, inline code, blockquotes, JSON string values, terminal <|eos|>)
 * and validate_media_delivery_path in its default non-strict mode — anything
 * deliverable is a regular file not under the credential/system denylist.
 *
 * Valid tags are rewritten to a standalone markdown image/link whose URL is
 * `frange-media:<id>`; the id is an unguessable HMAC of the real path, served by
 * `GET /api/media/<id>`. Tags that fail validation stay as text, like Hermes.
 */
import { createHmac } from 'node:crypto'
import { createReadStream, readdirSync, realpathSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import path from 'node:path'

// ── Deliverable extensions + MIME (MEDIA_DELIVERY_EXTS) ──────────────────────

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', bmp: 'image/bmp', tiff: 'image/tiff', svg: 'image/svg+xml',
  mp4: 'video/mp4', mov: 'video/quicktime', avi: 'video/x-msvideo',
  mkv: 'video/x-matroska', webm: 'video/webm', '3gp': 'video/3gpp',
  mp3: 'audio/mpeg', m2a: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
  opus: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac',
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword', odt: 'application/vnd.oasis.opendocument.text',
  rtf: 'application/rtf', txt: 'text/plain', md: 'text/markdown', epub: 'application/epub+zip',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel',
  ods: 'application/vnd.oasis.opendocument.spreadsheet', csv: 'text/csv', tsv: 'text/tab-separated-values',
  json: 'application/json', xml: 'application/xml', yaml: 'application/yaml', yml: 'application/yaml',
  kmz: 'application/vnd.google-earth.kmz', kml: 'application/vnd.google-earth.kml+xml',
  geojson: 'application/geo+json', gpx: 'application/gpx+xml',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint', odp: 'application/vnd.oasis.opendocument.presentation',
  key: 'application/octet-stream',
  zip: 'application/zip', tar: 'application/x-tar', gz: 'application/gzip', tgz: 'application/gzip',
  bz2: 'application/x-bzip2', xz: 'application/x-xz', '7z': 'application/x-7z-compressed',
  rar: 'application/vnd.rar', apk: 'application/vnd.android.package-archive', ipa: 'application/octet-stream',
  html: 'text/html', htm: 'text/html',
}

const MEDIA_DELIVERY_EXTS = Object.keys(MIME_BY_EXT)
const EXT_ALT = [...MEDIA_DELIVERY_EXTS].sort((a, b) => b.length - a.length).join('|')

const CJK_TERMINATORS = '（）〈〉《》：，。；！？、“”‘’【】'
const TERMINAL_SENTINEL = '<|eos|>'
const MAX_BYTES = 100 * 1024 * 1024

const MEDIA_TAG_CLEANUP_RE = new RegExp(
  '[`"\'*_]{0,3}MEDIA:\\s*' +
  '(?<path>`[^`\\n]+?`|"[^"\\n]+?"|\'[^\'\\n]+?\'|' +
  '(?:~/|/|[A-Za-z]:[/\\\\])\\S+?(?:[^\\S\\n]+\\S+?)*?\\.(?:' + EXT_ALT + '))' +
  '(?:(?=[\\s`"\'*_,;:)\\]}\\[' + CJK_TERMINATORS + ']|MEDIA:|\\.(?:\\s|$)|$)[`"\'*_]{0,3}\\.?|' +
  '(?:\\\\[nrt])+(?=[\\s`"\'*_,;:)\\]}\\[' + CJK_TERMINATORS + ']|MEDIA:|$))',
  'gi')

const MEDIA_EXTENSIONLESS_TAG_RE = new RegExp(
  '[`"\'*_]{0,3}MEDIA:\\s*' +
  '(?<path>`[^`\\n]+`|"[^"\\n]+"|\'[^\'\\n]+\'|' +
  '(?:~/|/|[A-Za-z]:[/\\\\])[^\\s\\n`"\']+?)' +
  '(?=[`"\'\\s,;:)\\]}' + CJK_TERMINATORS + ']|MEDIA:|$)' +
  '[`"\'*_]{0,3}\\s*',
  'gi')

const FENCED_CODE_RE = /```[^\n]*\n[\s\S]*?```/g
const INLINE_CODE_RE = /`[^`\n]+`/g
const BLOCKQUOTE_RE = /^>.*$/gm
const JSON_STRING_VALUE_RE = /(?<=[:,{[])\s*"((?:[^"\\\n]|\\.)*)"/g
const JSON_MEDIA_PATH_RE = /MEDIA:\s*(?:~\/|\/|[A-Za-z]:[/\\])/

// ── Registry ─────────────────────────────────────────────────────────────────

export interface MediaEntry {
  /** Realpath on disk. */
  path: string
  name: string
  mime: string
  size: number
}

const registry = new Map<string, MediaEntry>()
let secret = ''

export function configureMedia(token: string) { secret = token }

function register(entry: MediaEntry): string {
  const id = createHmac('sha256', secret).update(entry.path).digest('base64url').slice(0, 22)
  registry.set(id, entry)
  return id
}

export function mediaEntry(id: string): MediaEntry | undefined { return registry.get(id) }

// ── Validation (validate_media_delivery_path, non-strict) ────────────────────

function normalizeMediaTagPath(raw: string): string {
  let p = String(raw ?? '').trim()
  if (p.length >= 2 && p[0] === p[p.length - 1] && '`"\''.includes(p[0])) p = p.slice(1, -1).trim()
  return p.replace(/^[`"']+/, '').replace(/[`"',.;:)\]}]+$/, '')
}

function expanduser(p: string): string {
  if (p === '~') return homedir()
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(homedir(), p.slice(2))
  return p
}

/** project-env basenames denied anywhere on disk (.env* / .envrc; superset of Hermes's list). */
function isEnvBasename(name: string): boolean {
  const n = name.toLowerCase()
  return n === '.env' || n === '.envrc' || n.startsWith('.env.')
}

function resolvePath(p: string): string | null {
  try { return realpathSync(p) } catch { return null }
}

function underOrEqual(child: string, parent: string): boolean {
  const rel = path.relative(parent, child)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

const SYSTEM_DENIED_PREFIXES = ['/etc', '/proc', '/sys', '/dev', '/root', '/boot', '/var/log', '/var/lib', '/var/run']
const DENIED_HOME_SUBPATHS = [
  '.ssh', '.aws', '.gnupg', '.kube', '.docker', '.config', '.azure', '.gcloud', 'Library/Keychains',
]
// Credential stores at a Hermes home root (base.py _ROOT_CREDENTIAL_PATHS + 'secrets').
const HERMES_CREDENTIAL_RELS = [
  '.env', '.op.env', 'auth.json', 'auth.lock', 'credentials', 'config.yaml', '.anthropic_oauth.json',
  'google_token.json', 'google_client_secret.json', 'google_oauth_pending.json',
  'auth/google_oauth.json', 'webhook_subscriptions.json',
  'bws_cache.json', 'bws_cache.enc.json', 'op_cache.json', 'photon-sidecar.json',
  'cache/bws_cache.json', 'cache/bws_cache.enc.json', 'cache/op_cache.json', 'runtime/photon-sidecar.json',
  'mcp-tokens', 'vault', 'secrets', 'pairing', 'platforms/pairing',
  'whatsapp/session', 'platforms/whatsapp/session', 'matrix/store', 'platforms/matrix/store',
  'backend_migration', 'webapp', 'sessions', 'browser-profile',
  'state.db', 'state.db-wal', 'state.db-shm', 'state.db-journal',
  'kanban.db', 'kanban.db-wal', 'kanban.db-shm', 'kanban.db-journal',
]
const HERMES_CACHE_SUBDIRS = ['images', 'audio', 'videos', 'documents', 'screenshots', 'generated']
const HERMES_LEGACY_CACHE_DIRS = ['image_cache', 'audio_cache', 'video_cache', 'document_cache', 'browser_screenshots']

interface Roots { denied: string[]; allowed: string[]; homes: string[] }
let rootsCache: Roots | null = null

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(dir, d.name))
  } catch { return [] }
}

/** Every Hermes home whose credential stores the denylist must cover (base.py _credential_home_roots). */
function hermesRoots(): string[] {
  const roots: string[] = []
  const env = process.env.HERMES_HOME?.trim()
  if (env) roots.push(env)
  roots.push(path.join(homedir(), '.hermes'))
  const out = [...roots]
  for (const r of roots) out.push(...listDirs(path.join(r, 'profiles')))
  return [...new Set(out)]
}

function mediaRoots(): Roots {
  if (rootsCache) return rootsCache
  const homes = new Set(
    [homedir(), process.env.HOME, process.env.USERPROFILE, process.env.HERMES_REAL_HOME]
      .filter((h): h is string => !!h))
  const credRoots = hermesRoots()
  const denied: string[] = [...SYSTEM_DENIED_PREFIXES]
  for (const h of homes) for (const sub of DENIED_HOME_SUBPATHS) denied.push(path.join(h, sub))
  for (const r of credRoots) {
    for (const rel of HERMES_CREDENTIAL_RELS) denied.push(path.join(r, ...rel.split('/')))
    denied.push(path.join(r, 'home'))
  }
  // The bridge's own config dir holds the bearer token — never servable.
  denied.push(path.join(homedir(), '.hermes-companion'))
  if (process.env.WINDIR) denied.push(process.env.WINDIR)
  const allowed: string[] = []
  for (const r of credRoots) {
    for (const d of HERMES_LEGACY_CACHE_DIRS) allowed.push(path.join(r, d))
    for (const d of HERMES_CACHE_SUBDIRS) allowed.push(path.join(r, 'cache', d))
    allowed.push(path.join(r, 'downloads', 'connectors'))
  }
  rootsCache = { denied, allowed, homes: [...homes] }
  return rootsCache
}

/**
 * Resolved path + size if the path is safe for delivery, else null.
 * Mirrors the non-strict branch: expanduser → absolute → realpath → regular file,
 * `.env*` basenames never, allowlist beats denylist, denylist blocks the rest.
 */
export function validateMediaPath(raw: string): { path: string; size: number } | null {
  const candidate = normalizeMediaTagPath(raw)
  if (!candidate) return null
  const expanded = expanduser(candidate)
  if (!path.isAbsolute(expanded)) return null
  const resolved = resolvePath(expanded)
  if (resolved === null) return null
  let size: number
  try {
    const st = statSync(resolved)
    if (!st.isFile() || st.size > MAX_BYTES) return null
    size = st.size
  } catch { return null }
  if (isEnvBasename(path.basename(resolved))) return null
  const { denied, allowed, homes } = mediaRoots()
  const resolvedHome = resolvePath(homedir())
  for (const root of allowed) {
    const rr = resolvePath(expanduser(root))
    if (rr !== null && underOrEqual(resolved, rr)) return { path: resolved, size }
  }
  for (const d of denied) {
    const rd = resolvePath(expanduser(d))
    if (rd !== null && underOrEqual(resolved, rd) && rd !== resolvedHome) return null
  }
  void homes
  return { path: resolved, size }
}

function existingRegularFile(raw: string): boolean {
  try { return statSync(expanduser(raw)).isFile() } catch { return false }
}

function pathLacksDeliverableExt(p: string): boolean {
  return !MIME_BY_EXT[path.extname(p).slice(1).toLowerCase()]
}

// ── Masking (_mask_protected_spans / _mask_json_string_media / sentinel) ─────

type Span = [number, number]

function blankSpans(text: string, spans: Span[]): string {
  const chars = text.split('')
  for (const [s, e] of spans) for (let i = s; i < e && i < chars.length; i++) if (chars[i] !== '\n') chars[i] = ' '
  return chars.join('')
}

function maskProtectedSpans(content: string): string {
  const spans: Span[] = [...content.matchAll(FENCED_CODE_RE)].map(m => [m.index, m.index + m[0].length])
  for (const m of content.matchAll(INLINE_CODE_RE)) {
    const start = m.index
    if (/MEDIA:\s*$/.test(content.slice(Math.max(0, start - 20), start))) continue
    // A whole tag in inline code is a real directive only if it validates (#35695).
    const inner = m[0].slice(1, -1).trim()
    if (inner.toUpperCase().startsWith('MEDIA:')) {
      const candidate = normalizeMediaTagPath(inner.slice(6))
      if (candidate && validateMediaPath(candidate)) continue
    }
    spans.push([start, start + m[0].length])
  }
  for (const m of content.matchAll(BLOCKQUOTE_RE)) spans.push([m.index, m.index + m[0].length])
  return blankSpans(content, spans)
}

function maskJsonStringMedia(content: string): string {
  if (!content.includes('"') || !content.includes('MEDIA:')) return content
  const spans: Span[] = []
  for (const m of content.matchAll(JSON_STRING_VALUE_RE)) {
    const inner = m[1]
    if (JSON_MEDIA_PATH_RE.test(inner)) {
      const start = m.index + m[0].length - inner.length - 1
      spans.push([start, start + inner.length])
    }
  }
  return blankSpans(content, spans)
}

function terminalSentinelStart(text: string): number {
  const end = text.trimEnd().length
  let start = end
  while (start >= TERMINAL_SENTINEL.length && text.slice(start - TERMINAL_SENTINEL.length, start) === TERMINAL_SENTINEL) {
    start -= TERMINAL_SENTINEL.length
  }
  return start < end ? start : -1
}

function maskMediaScanText(text: string): string {
  let masked = maskJsonStringMedia(maskProtectedSpans(text))
  const start = terminalSentinelStart(text)
  if (start >= 0) masked = blankSpans(masked, [[start, text.trimEnd().length]])
  return masked
}

// Extensionless/unknown-ext tag → validated on-disk (safe path, end offset) or null.
// Mirrors _match_extensionless_path: extend the bare match across ≤8 space-separated
// tokens (never past a newline or the next MEDIA:) until a candidate validates.
function matchExtensionlessPath(scanText: string, match: RegExpMatchArray, pathStart: number, pathEnd: number): { path: string; end: number } | null {
  const raw = normalizeMediaTagPath(match.groups!.path)
  if (!raw) return null
  let safe = validateMediaPath(raw)
  if (safe) return { path: safe.path, end: pathEnd }
  let segment = scanText.slice(pathStart)
  const nl = segment.indexOf('\n')
  if (nl !== -1) segment = segment.slice(0, nl)
  const nxt = segment.indexOf('MEDIA:', 1)
  const seg = nxt !== -1 ? segment.slice(0, nxt) : segment
  let pos = pathEnd - pathStart
  for (let i = 0; i < 8; i++) {
    const tok = /^[ \t]*[^ \t]+/.exec(seg.slice(pos))
    if (!tok) break
    const tokEnd = pos + tok[0].length
    safe = validateMediaPath(normalizeMediaTagPath(seg.slice(0, tokEnd)))
    if (safe) return { path: safe.path, end: pathStart + tokEnd }
    pos = tokEnd
  }
  return null
}

// ── Rewrite ──────────────────────────────────────────────────────────────────

function markdownFor(safe: { path: string; size: number }): { md: string; id: string } {
  const name = path.basename(safe.path).replace(/[[\]()*_`]/g, '') || 'file'
  const mime = MIME_BY_EXT[path.extname(safe.path).slice(1).toLowerCase()] ?? 'application/octet-stream'
  const entry: MediaEntry = { path: safe.path, name: path.basename(safe.path), mime, size: safe.size }
  const id = register(entry)
  const url = `frange-media:${id}?n=${encodeURIComponent(name)}&t=${encodeURIComponent(mime)}&s=${safe.size}`
  return { md: mime.startsWith('image/') ? `![${name}](${url})` : `[${name}](${url})`, id }
}

interface Re { s: number; e: number; md: string }

/**
 * Rewrite deliverable `MEDIA:` tags in `text` to standalone `frange-media:` lines.
 * Invalid tags stay as text; protected spans (code, quotes, JSON strings) are untouched.
 */
export function rewriteMedia(text: string): string {
  if (!text || !text.includes('MEDIA:')) return text
  const masked = maskMediaScanText(text)
  const repls: Re[] = []
  const knownSpans: Span[] = []
  for (const m of masked.matchAll(MEDIA_TAG_CLEANUP_RE)) {
    const raw = m.groups!.path
    const span: Span = [m.index, m.index + m[0].length]
    if (!raw.includes('MEDIA:') && existingRegularFile(normalizeMediaTagPath(raw))) knownSpans.push(span)
    const safe = validateMediaPath(raw)
    if (safe) repls.push({ s: span[0], e: span[1], md: markdownFor(safe).md })
  }
  for (const m of masked.matchAll(MEDIA_EXTENSIONLESS_TAG_RE)) {
    const raw = normalizeMediaTagPath(m.groups!.path)
    if (!raw || !pathLacksDeliverableExt(raw)) continue
    if (knownSpans.some(([s, e]) => s <= m.index && m.index < e)) continue
    // Offset of the path group: right after `MEDIA:` and its optional whitespace/quotes.
    const pathStart = m.index + m[0].indexOf(m.groups!.path, m[0].toUpperCase().indexOf('MEDIA:') + 6)
    const resolved = matchExtensionlessPath(masked, m, pathStart, pathStart + m.groups!.path.length)
    if (resolved) {
      const entry = { path: resolved.path, size: statSync(resolved.path).size }
      repls.push({ s: m.index, e: resolved.end, md: markdownFor(entry).md })
    }
  }
  if (!repls.length) return text
  // A terminal <|eos|> token closing the message is a control token, not content —
  // deleted only when a deliverable tag exists (mirrors _deliverable_tag_spans).
  const sentinel = terminalSentinelStart(text)
  if (sentinel >= 0) repls.push({ s: sentinel, e: text.trimEnd().length, md: '' })
  repls.sort((a, b) => a.s - b.s)
  // Replace from the end so earlier offsets stay valid; skip overlaps.
  let out = text
  let floor = text.length
  for (let i = repls.length - 1; i >= 0; i--) {
    const r = repls[i]
    if (r.e > floor) continue
    out = out.slice(0, r.s) + (r.md ? `\n\n${r.md}\n\n` : '') + out.slice(r.e)
    floor = r.s
  }
  return out
}

// ── Streaming window ─────────────────────────────────────────────────────────

/**
 * Split accumulated stream text into a safe-to-emit prefix and a held tail: the
 * tail starts at the last `MEDIA:` (plus up to 3 emphasis chars before it) that
 * has no newline after it — that tag may still be growing across deltas.
 */
export function mediaEmitWindow(buf: string): [string, string] {
  const i = buf.toUpperCase().lastIndexOf('MEDIA:')
  if (i === -1 || buf.indexOf('\n', i) !== -1) return [buf, '']
  let s = i
  for (let k = 0; k < 3 && s > 0 && '`"\'*_'.includes(buf[s - 1]); k++) s--
  return [buf.slice(0, s), buf.slice(s)]
}

// ── Serving ──────────────────────────────────────────────────────────────────

export function serveMedia(req: IncomingMessage, res: ServerResponse, id: string) {
  const entry = mediaEntry(id)
  if (!entry) {
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"unknown media"}')
    return
  }
  // Re-validate at request time: the file may have moved or the policy tightened.
  const safe = validateMediaPath(entry.path)
  if (!safe || safe.path !== entry.path) {
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"media unavailable"}')
    return
  }
  const headers: Record<string, string> = {
    'content-type': entry.mime,
    'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(entry.name)}`,
    'cache-control': 'private, max-age=3600',
    'accept-ranges': 'bytes',
  }
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
  if (range) {
    const start = parseInt(range[1], 10)
    const end = range[2] ? Math.min(parseInt(range[2], 10), safe.size - 1) : safe.size - 1
    if (start >= safe.size || end < start) {
      res.writeHead(416, { 'content-range': `bytes */${safe.size}` }).end()
      return
    }
    res.writeHead(206, { ...headers, 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${safe.size}` })
    createReadStream(safe.path, { start, end }).pipe(res)
    return
  }
  res.writeHead(200, { ...headers, 'content-length': String(safe.size) })
  createReadStream(safe.path).pipe(res)
}
