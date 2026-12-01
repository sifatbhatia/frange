/**
 * Serves the built web app (apps/mobile `expo export --platform web`) from the bridge, so the
 * desktop experience is "open the bridge URL": same origin, no CORS, installable as an app.
 */
import { createReadStream, existsSync, statSync } from 'node:fs'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IncomingMessage, ServerResponse } from 'node:http'

// CommonJS bundle (the single executable) has __filename; the ESM dev run has import.meta.url.
const here = typeof __filename === 'string' ? dirname(__filename) : dirname(fileURLToPath(import.meta.url))

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
}

/** The first existing web build: explicit env, a bundled copy, or the monorepo's export. */
export function findWebRoot(): string | null {
  const candidates = [process.env.HERMES_WEB_DIR, join(here, '..', 'web'), join(here, '..', '..', 'mobile', 'dist')]
  for (const c of candidates) {
    if (c && existsSync(join(c, 'index.html'))) return resolve(c)
  }
  return null
}

export function serveStatic(root: string, req: IncomingMessage, res: ServerResponse, pathname: string): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false
  let rel = normalize(decodeURIComponent(pathname))
  while (rel.startsWith('/') || rel.startsWith(sep)) rel = rel.slice(1)
  let file = resolve(root, rel)
  if (file !== root && !file.startsWith(root + sep)) return false
  const isAsset = extname(rel) !== ''
  if (!existsSync(file) || statSync(file).isDirectory()) {
    if (isAsset) return false
    file = join(root, 'index.html')
  }
  const type = TYPES[extname(file)] ?? 'application/octet-stream'
  const immutable = /[.-][0-9a-f]{8,}\./.test(file)
  res.writeHead(200, {
    'content-type': type,
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (req.method === 'HEAD') res.end()
  else createReadStream(file).pipe(res)
  return true
}
