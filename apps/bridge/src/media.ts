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
import { execFile } from 'node:child_process'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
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
let registryFile: string | null = null
let cacheDir: string | null = null

/** Registry entries survive bridge restarts, so media links in stored history keep serving. */
function persistRegistry() {
  if (!registryFile) return
  try {
    const rows = [...registry.entries()].slice(-2000)
    writeFileSync(registryFile, JSON.stringify(rows))
  } catch { /* next register retries */ }
}

export function configureMedia(token: string, dataDir?: string) {
  secret = token
  if (!dataDir) return
  registryFile = path.join(dataDir, 'media-registry.json')
  cacheDir = path.join(dataDir, 'media-cache')
  try {
    const rows = JSON.parse(readFileSync(registryFile, 'utf8')) as [string, MediaEntry][]
    for (const [id, entry] of rows) if (entry?.path) registry.set(id, entry)
  } catch { /* first run */ }
  try {
    mkdirSync(cacheDir, { recursive: true })
    // Cache files are re-fetchable in spirit but not in practice: drop them after two weeks.
    const cutoff = Date.now() - 14 * 24 * 3600 * 1000
    for (const name of readdirSync(cacheDir)) {
      const file = path.join(cacheDir, name)
      try { if (statSync(file).mtimeMs < cutoff) rmSync(file) } catch { /* keep */ }
    }
  } catch { /* cache stays unavailable; blobs are skipped */ }
  rootsCache = null
}

function register(entry: MediaEntry): string {
  const id = createHmac('sha256', secret).update(entry.path).digest('base64url').slice(0, 22)
  if (!registry.has(id)) registry.set(id, entry)
  while (registry.size > 2000) registry.delete(registry.keys().next().value!)
  persistRegistry()
  return id
}

const EXT_FOR_MIME: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg',
  'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/flac': 'flac',
  'application/pdf': 'pdf', 'text/plain': 'txt', 'text/markdown': 'md', 'application/json': 'json',
  'video/mp4': 'mp4', 'video/webm': 'webm',
}

/**
 * Bytes an agent streamed (image/audio/resource content blocks) become a file in the
 * bridge's own cache — the only allowlisted folder under the otherwise denied data dir —
 * registered like any delivered file. Returns the markdown to drop into the chat text.
 */
export function saveMediaBlob(bytes: Buffer, name: string, mime: string): { md: string; id: string } | null {
  if (!cacheDir || bytes.length === 0 || bytes.length > MAX_BYTES) return null
  const clean = name.replace(/[\\/:*?"<>|[\]()*_`]/g, '').trim() || 'file'
  const base = clean.includes('.') ? clean : `${clean}.${EXT_FOR_MIME[mime] ?? 'bin'}`
  try {
    mkdirSync(cacheDir, { recursive: true })
    const file = path.join(cacheDir, `${randomUUID().slice(0, 8)}-${base}`)
    writeFileSync(file, bytes)
    const entry: MediaEntry = { path: file, name: base, mime, size: bytes.length }
    const id = register(entry)
    const url = `frange-media:${id}?n=${encodeURIComponent(base)}&t=${encodeURIComponent(mime)}&s=${bytes.length}`
    return { md: mime.startsWith('image/') ? `![${base}](${url})` : `[${base}](${url})`, id }
  } catch { return null }
}

export function mediaEntry(id: string): MediaEntry | undefined { return registry.get(id) }

/** Validate and register a local file path, returning its media id, `frange-media:` URL, and `/api/media/<id>` path. */
export function registerMediaPath(rawPath: string): { id: string; url: string; apiPath: string } | null {
  const safe = validateMediaPath(rawPath)
  if (!safe) return null
  const name = path.basename(safe.path)
  const mime = MIME_BY_EXT[path.extname(safe.path).slice(1).toLowerCase()] ?? 'application/octet-stream'
  const id = register({ path: safe.path, name, mime, size: safe.size })
  const url = `frange-media:${id}?n=${encodeURIComponent(name)}&t=${encodeURIComponent(mime)}&s=${safe.size}`
  return { id, url, apiPath: `/api/media/${id}` }
}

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
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA?.trim() || path.join(homedir(), 'AppData', 'Local')
    roots.push(path.join(localAppData, 'hermes'))
  }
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
  // The bridge's own blob cache: files here were written by the bridge itself from
  // agent-streamed bytes. Allowlisted before the denylist, so the rest of the data
  // dir (bridge.json, transcripts) stays unservable.
  if (cacheDir) allowed.push(cacheDir)
  // The agent scratch project lives inside the data dir too. It holds the documents
  // agents produce — exactly what sending files means — and no credentials.
  if (cacheDir) allowed.push(path.join(path.dirname(cacheDir), 'workspace'))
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
 * Tags naming a real file that validation refuses (protected/oversized) become a quiet
 * "not shared" note; tags with no file behind them stay as written (usually prose).
 * Protected spans (code, quotes, JSON strings) are untouched.
 */
export function rewriteMedia(text: string): string {
  if (!text || !text.includes('MEDIA:')) return text
  const masked = maskMediaScanText(text)
  const repls: Re[] = []
  const knownSpans: Span[] = []
  for (const m of masked.matchAll(MEDIA_TAG_CLEANUP_RE)) {
    const raw = m.groups!.path
    const span: Span = [m.index, m.index + m[0].length]
    const exists = !raw.includes('MEDIA:') && existingRegularFile(normalizeMediaTagPath(raw))
    if (exists) knownSpans.push(span)
    const safe = validateMediaPath(raw)
    if (safe) repls.push({ s: span[0], e: span[1], md: markdownFor(safe).md })
    // A real file that fails validation (protected location, oversized) was a genuine
    // delivery attempt — show a quiet note rather than the raw machine tag.
    else if (exists) {
      const name = path.basename(normalizeMediaTagPath(raw)).replace(/[[\]()*_`]/g, '') || 'file'
      repls.push({ s: span[0], e: span[1], md: `_${name} — protected file, not shared_` })
    }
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
    } else if (!raw.includes('MEDIA:') && existingRegularFile(raw)) {
      // Same quiet note as above: the file is real but validation refused it.
      const name = path.basename(raw).replace(/[[\]()*_`]/g, '') || 'file'
      repls.push({ s: m.index, e: m.index + m[0].length, md: `_${name} — protected file, not shared_` })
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

// ── Markdown links to local files ────────────────────────────────────────────
//
// Coding agents reference the files they produce in markdown: `![chart](out/chart.png)`,
// `[report](file:///C:/proj/report.pdf)`. When the target is a local file that passes
// media validation (relative targets resolve against the agent's working directory),
// the target becomes a `frange-media:` URL so every app renders it inline. Links that
// are not local validated files — web URLs, missing files, denied paths — stay as written.

const MD_LINK_RE = /(!?)\[([^\]\n]*)\]\((<[^>\n]*>|[^)\s]+)(?:\s+"[^"\n]*")?\)/g
const SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/

/** Null when the target is not a local file reference (web url, data uri, another scheme). */
function localTargetPath(rawTarget: string, cwd?: string): string | null {
  let t = rawTarget.trim()
  if (t.startsWith('<') && t.endsWith('>')) t = t.slice(1, -1)
  if (!t) return null
  const scheme = SCHEME_RE.exec(t)
  if (scheme) {
    if (/^file$/i.test(scheme[1])) {
      t = t.slice(scheme[0].length)
      while (t.startsWith('/')) t = t.slice(1)
      // file:///C:/x keeps the drive slash prefix above; posix paths need it back.
      if (!/^[A-Za-z]:/.test(t)) t = `/${t}`
    } else if (!/^[A-Za-z]$/.test(scheme[1]) || t.length < 3 || (t[2] !== '/' && t[2] !== '\\')) {
      return null // https:, data:, mailto:, frange-media:, … — not a bare drive letter either
    }
  }
  try { t = decodeURIComponent(t) } catch { /* malformed % — treat literally */ }
  const expanded = expanduser(t)
  if (path.isAbsolute(expanded) || /^[A-Za-z]:[\\/]/.test(expanded)) return expanded
  if (!cwd) return null
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(t)) return null
  return path.resolve(cwd, expanded)
}

export function rewriteLocalMarkdownLinks(text: string, cwd?: string): string {
  if (!text || !text.includes('](')) return text
  const masked = maskProtectedSpans(text)
  let out = ''
  let pos = 0
  let changed = false
  for (const m of masked.matchAll(MD_LINK_RE)) {
    const safe = validateMediaPath(localTargetPath(m[3], cwd) ?? '')
    if (!safe) continue
    const entry: MediaEntry = {
      path: safe.path,
      name: path.basename(safe.path),
      mime: MIME_BY_EXT[path.extname(safe.path).slice(1).toLowerCase()] ?? 'application/octet-stream',
      size: safe.size,
    }
    const id = register(entry)
    const url = `frange-media:${id}?n=${encodeURIComponent(entry.name)}&t=${encodeURIComponent(entry.mime)}&s=${safe.size}`
    out += text.slice(pos, m.index) + `${m[1]}[${m[2]}](${url})`
    pos = m.index + m[0].length
    changed = true
  }
  if (!changed) return text
  return out + text.slice(pos)
}

/** Put delivered image embeds on their own lines for the native markdown renderers.
 * Do not touch examples inside code or quoted text. The padding also matters when
 * the image is emitted in a separate streaming delta from the surrounding prose. */
export function presentMediaImages(text: string): string {
  if (!text.includes('frange-media:')) return text
  const masked = maskProtectedSpans(text)
  const image = /!\[[^\]\n]*\]\(frange-media:[^)\s]+\)/g
  let out = ''
  let pos = 0
  for (const m of masked.matchAll(image)) {
    const before = text.slice(pos, m.index)
    const after = text.slice(m.index + m[0].length)
    out += before + (before.endsWith('\n\n') ? '' : '\n\n') + text.slice(m.index, m.index + m[0].length)
    if (!after.startsWith('\n\n')) out += '\n\n'
    pos = m.index + m[0].length
  }
  return pos ? out + text.slice(pos) : text
}

const DATA_IMAGE_RE = /!\[([^\]\n]*)\]\(data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)\)/g

/**
 * Inline images (`![alt](data:image/png;base64,…)`) — Hermes embeds screenshots this way —
 * become cached files: no client renders data: URLs, and megabytes of base64 do not belong
 * in every history load. Named by content, so reopening a thread reuses the same file and id.
 * SVG stays out (it can carry script).
 */
/** Recent conversions: reopening or polling a thread would otherwise decode and hash every image again. */
const DATA_IMAGE_MEMO = new Map<string, { b64: string; md: string }>()

/** Whole-message results for big embeds: masking a multi-megabyte reply costs ~0.1-0.4 s, and an open
 * thread is re-read on every poll. A hit is confirmed by full string equality. */
const DATA_TEXT_MEMO = new Map<string, { text: string; out: string }>()

export function rewriteDataImages(text: string): string {
  if (!cacheDir || !text.includes('](data:image/')) return text
  const textKey = text.length > 100_000 ? `${text.length}:${text.slice(0, 256)}:${text.slice(-256)}` : ''
  const hit = textKey ? DATA_TEXT_MEMO.get(textKey) : undefined
  if (hit && hit.text === text) return hit.out
  const out = rewriteDataImagesUncached(text)
  if (textKey && out !== text) {
    DATA_TEXT_MEMO.set(textKey, { text, out })
    while (DATA_TEXT_MEMO.size > 16) DATA_TEXT_MEMO.delete(DATA_TEXT_MEMO.keys().next().value!)
  }
  return out
}

function rewriteDataImagesUncached(text: string): string {
  if (!cacheDir) return text
  const masked = maskProtectedSpans(text)
  let out = ''
  let pos = 0
  for (const m of masked.matchAll(DATA_IMAGE_RE)) {
    const b64 = text.slice(m.index + m[0].length - 1 - m[3].length, m.index + m[0].length - 1)
    const label = text.slice(m.index + 2, m.index + 2 + m[1].length)
    const memoKey = `${m[2]}:${b64.length}:${b64.slice(0, 128)}:${b64.slice(-128)}`
    const memo = DATA_IMAGE_MEMO.get(memoKey)
    if (memo && memo.b64 === b64 && existsSync(mediaEntry(/frange-media:([A-Za-z0-9_-]{22})/.exec(memo.md)?.[1] ?? '')?.path ?? '')) {
      out += text.slice(pos, m.index) + `![${label}]` + memo.md
      pos = m.index + m[0].length
      continue
    }
    const bytes = Buffer.from(b64, 'base64')
    if (bytes.length === 0 || bytes.length > MAX_BYTES) continue
    const mime = m[2]
    const name = `image-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${EXT_FOR_MIME[mime]}`
    try {
      mkdirSync(cacheDir, { recursive: true })
      const file = path.join(cacheDir, name)
      if (!existsSync(file)) writeFileSync(file, bytes)
      const id = register({ path: file, name, mime, size: bytes.length })
      const target = `(frange-media:${id}?n=${encodeURIComponent(name)}&t=${encodeURIComponent(mime)}&s=${bytes.length})`
      DATA_IMAGE_MEMO.set(memoKey, { b64, md: target })
      while (DATA_IMAGE_MEMO.size > 32) DATA_IMAGE_MEMO.delete(DATA_IMAGE_MEMO.keys().next().value!)
      out += text.slice(pos, m.index) + `![${label}]` + target
      pos = m.index + m[0].length
    } catch { /* Leave the original embed if the cache cannot be written. */ }
  }
  return pos ? out + text.slice(pos) : text
}

const WITHHELD_IMAGE_RE = /!\[([^\]\n]+)\]\(\[image preview withheld:[^\]]*\]\)/gi

/**
 * Recover historical messages where Hermes's display-bounds withheld a large inline data:image
 * whose original file still sits in a Hermes `cache/generated/images/` directory (e.g.
 * `![openai_codex_...]([image preview withheld: display size limit; ...])`).
 */
export function rewriteWithheldGeneratedImages(text: string): string {
  if (!text || !text.includes('image preview withheld')) return text
  const masked = maskProtectedSpans(text)
  const exts = ['webp', 'png', 'jpg', 'jpeg', 'gif']
  const roots = hermesRoots()
  let out = ''
  let pos = 0
  let changed = false
  for (const m of masked.matchAll(WITHHELD_IMAGE_RE)) {
    const stem = text.slice(m.index + 2, m.index + 2 + m[1].length).trim()
    if (!stem || /[\\/:*?"<>|]/.test(stem) || stem.includes('..')) continue
    let found: { path: string; size: number } | null = null
    outer: for (const root of roots) {
      const dir = path.join(root, 'cache', 'generated', 'images')
      for (const ext of exts) {
        const candidate = path.join(dir, `${stem}.${ext}`)
        const safe = validateMediaPath(candidate)
        if (safe) { found = safe; break outer }
      }
    }
    if (!found) continue
    const name = path.basename(found.path)
    const mime = MIME_BY_EXT[path.extname(found.path).slice(1).toLowerCase()] ?? 'image/png'
    const id = register({ path: found.path, name, mime, size: found.size })
    const url = `frange-media:${id}?n=${encodeURIComponent(name)}&t=${encodeURIComponent(mime)}&s=${found.size}`
    out += text.slice(pos, m.index) + `![${stem}](${url})`
    pos = m.index + m[0].length
    changed = true
  }
  return changed ? out + text.slice(pos) : text
}

/** MEDIA: tags, inline data images and local markdown links in one pass, as streamed agent text needs. */
export function rewriteAgentMedia(text: string, cwd?: string): string {
  // Inline images first: they shrink megabytes of base64 to one link before the other passes scan the text.
  return presentMediaImages(rewriteLocalMarkdownLinks(rewriteMedia(rewriteDataImages(rewriteWithheldGeneratedImages(text))), cwd))
}

// ── Streaming window ─────────────────────────────────────────────────────────

/**
 * The position where an incomplete markdown link/image starts, or -1: scanning
 * forward, a `[`/`![` whose closing `](target)` has not finished before the end
 * of the buffer may still be growing across deltas. Newlines end the link text,
 * so brackets in ordinary prose never hold anything back.
 */
function mdLinkHoldStart(buf: string): number {
  let i = 0
  while (i < buf.length) {
    if (buf[i] === '\\') { i += 2; continue }
    const isImage = buf.startsWith('![', i)
    if (buf[i] !== '[' && !isImage) { i++; continue }
    const start = i
    const open = isImage ? i + 1 : i
    let close = -1
    for (let j = open + 1; j < buf.length; j++) {
      if (buf[j] === '\n') break
      if (buf[j] === ']') { close = j; break }
    }
    if (close === -1) {
      // No closing bracket yet. If a newline already ended the text it can never be
      // a link; otherwise the bracket may still be streaming in — hold from it.
      const rest = buf.slice(open + 1)
      if (!rest.includes('\n') && rest.length < 200) return start
      i = open + 1
      continue
    }
    if (close + 1 >= buf.length) return start // the '(' may still be streaming in
    if (buf[close + 1] !== '(') { i = close + 1; continue }
    // Inside the target: complete only at its ')' before any newline.
    let end = -1
    for (let j = close + 2; j < buf.length; j++) {
      if (buf[j] === '\n') break
      if (buf[j] === ')') { end = j; break }
    }
    if (end === -1) {
      const rest = buf.slice(close + 2)
      const maxHold = rest.startsWith('data:image/') ? 16_000_000 : 2000
      if (!rest.includes('\n') && rest.length < maxHold) return start
      i = close + 2
      continue
    }
    i = end + 1
  }
  return -1
}

/**
 * Split accumulated stream text into a safe-to-emit prefix and a held tail: the
 * tail starts at the last `MEDIA:` (plus up to 3 emphasis chars before it) or at an
 * unfinished markdown link — either may still be growing across deltas.
 */
export function mediaEmitWindow(buf: string): [string, string] {
  let hold = -1
  const upper = buf.toUpperCase()
  const i = upper.lastIndexOf('MEDIA:')
  if (i !== -1 && buf.indexOf('\n', i) === -1) {
    hold = i
    for (let k = 0; k < 3 && hold > 0 && '`"\'*_'.includes(buf[hold - 1]); k++) hold--
  }
  // A gateway may split the marker itself across deltas ("ME" + "DIA:").
  // Keep any trailing prefix until it is complete or the next delta disproves it.
  for (let n = 5; n > 0; n--) {
    if (upper.endsWith('MEDIA:'.slice(0, n))) {
      const start = buf.length - n
      if (hold === -1 || start < hold) hold = start
      break
    }
  }
  const link = mdLinkHoldStart(buf)
  if (link !== -1 && (hold === -1 || link < hold)) hold = link
  if (hold === -1) return [buf, '']
  return [buf.slice(0, hold), buf.slice(hold)]
}

// ── Lossless WebP on-the-fly cache + Serving ────────────────────────────────

const LOSSLESS_TRANSCODE_MIMES = new Set(['image/png', 'image/bmp', 'image/tiff'])
const LOSSLESS_MIN_BYTES = 64 * 1024
const LOSSLESS_MIN_SAVINGS = 0.12
const transcodeInflight = new Map<string, Promise<string | null>>()
let ffmpegAvailable: boolean | null = null

function clientAcceptsWebp(req: IncomingMessage): boolean {
  const accept = String(req.headers.accept ?? '').toLowerCase()
  if (!accept || accept.includes('*/*') || accept.includes('image/webp') || accept.includes('image/*')) return true
  return false
}

async function ensureLosslessWebp(srcPath: string, mtimeMs: number, origSize: number): Promise<string | null> {
  if (!cacheDir || ffmpegAvailable === false || origSize < LOSSLESS_MIN_BYTES) return null
  const key = createHash('sha256').update(`${srcPath}:${Math.trunc(mtimeMs)}:${origSize}`).digest('hex').slice(0, 20)
  const dst = path.join(cacheDir, `lossless-${key}.webp`)
  try {
    if (existsSync(dst)) {
      const st = statSync(dst)
      return st.size > 0 && st.size < origSize * (1 - LOSSLESS_MIN_SAVINGS) ? dst : null
    }
  } catch { /* fall through to encode */ }

  const pending = transcodeInflight.get(key)
  if (pending) return pending

  const job = new Promise<string | null>(resolve => {
    try { mkdirSync(cacheDir!, { recursive: true }) } catch { resolve(null); return }
    const tmp = `${dst}.${randomUUID().slice(0, 8)}.tmp.webp`
    execFile(
      'ffmpeg',
      ['-y', '-loglevel', 'error', '-i', srcPath, '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '2', '-q:v', '40', tmp],
      { timeout: 15_000, windowsHide: true },
      err => {
        if (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') ffmpegAvailable = false
          try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
          resolve(null)
          return
        }
        ffmpegAvailable = true
        try {
          const st = statSync(tmp)
          if (st.size > 0 && st.size < origSize * (1 - LOSSLESS_MIN_SAVINGS)) {
            renameSync(tmp, dst)
            resolve(dst)
          } else {
            rmSync(tmp, { force: true })
            resolve(null)
          }
        } catch {
          try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
          resolve(null)
        }
      },
    )
  }).finally(() => transcodeInflight.delete(key))

  transcodeInflight.set(key, job)
  return job
}

export async function serveMedia(req: IncomingMessage, res: ServerResponse, id: string) {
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
  let servePath = safe.path
  let serveSize = safe.size
  let serveMime = entry.mime
  let serveName = entry.name
  let mtimeMs = 0
  try { mtimeMs = Math.trunc(statSync(safe.path).mtimeMs) } catch { /* ignore */ }

  let variant = 'orig'
  const canLosslessWebp = LOSSLESS_TRANSCODE_MIMES.has(entry.mime) && safe.size >= LOSSLESS_MIN_BYTES && clientAcceptsWebp(req)
  if (canLosslessWebp && !req.headers.range) {
    const cachedWebp = await ensureLosslessWebp(safe.path, mtimeMs, safe.size)
    if (cachedWebp) {
      try {
        const wst = statSync(cachedWebp)
        servePath = cachedWebp
        serveSize = wst.size
        serveMime = 'image/webp'
        serveName = entry.name.replace(/\.[^.]+$/, '.webp')
        variant = 'lwebp'
      } catch { /* fall back to original */ }
    }
  }

  const etag = `"m-${mtimeMs}-${serveSize}-${variant}"`
  const headers: Record<string, string> = {
    'content-type': serveMime,
    'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(serveName)}`,
    'cache-control': 'private, max-age=86400, immutable',
    'etag': etag,
    'accept-ranges': 'bytes',
    ...(LOSSLESS_TRANSCODE_MIMES.has(entry.mime) ? { 'vary': 'Accept' } : {}),
  }

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers).end()
    return
  }

  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
  if (range) {
    const start = parseInt(range[1], 10)
    const end = range[2] ? Math.min(parseInt(range[2], 10), serveSize - 1) : serveSize - 1
    if (start >= serveSize || end < start) {
      res.writeHead(416, { 'content-range': `bytes */${serveSize}` }).end()
      return
    }
    res.writeHead(206, { ...headers, 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${serveSize}` })
    createReadStream(servePath, { start, end }).pipe(res)
    return
  }
  res.writeHead(200, { ...headers, 'content-length': String(serveSize) })
  createReadStream(servePath).pipe(res)
}
