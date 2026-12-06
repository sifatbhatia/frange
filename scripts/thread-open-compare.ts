// Parity and speed of thread history: a rendering session.resume (the old read) against ThreadService.history
// (the paged transcript), both in one throwaway bridge (own port, temp data dir) so the comparison is exact; then
// three timed opens over HTTP (the second and third reuse the row cache) next to one open on the live bridge.
//   npx tsx scripts/thread-open-compare.ts      (from apps/bridge)
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '../apps/bridge/src/server.js'
import { toAguiMessages } from '../apps/bridge/src/threads.js'

const live = { base: 'http://127.0.0.1:8787', token: JSON.parse(readFileSync(join(homedir(), '.hermes-companion', 'bridge.json'), 'utf8')).token as string }
const fresh = { base: 'http://127.0.0.1:18798', token: randomUUID() }
const { core, server } = startServer({ port: 18798, token: fresh.token, host: '127.0.0.1', dataDir: mkdtempSync(join(tmpdir(), 'frange-open-')) })

const call = async (b: typeof live, path: string, body?: unknown) => {
  const t = performance.now()
  const r = await fetch(b.base + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${b.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120_000) })
  const text = await r.text()
  return { ms: performance.now() - t, status: r.status, text }
}
const norm = (v: unknown) => JSON.stringify(v).replace(/frange-media:[A-Za-z0-9_-]+/g, 'frange-media:X')
const ms = (n: number) => n.toFixed(0).padStart(5)

try {
  for (let i = 0; i < 90; i++) {
    try { if ((await (await fetch(fresh.base + '/health')).json()).gateway) break } catch { /* starting */ }
    await new Promise(r => setTimeout(r, 1000))
  }
  const list = JSON.parse((await call(live, '/api/sessions?limit=60')).text)
  const sessions: Array<{ id?: string; session_id?: string; title?: string; message_count?: number }> = list.sessions ?? list.items ?? []
  const bySize = [...sessions].sort((a, b) => (b.message_count ?? 0) - (a.message_count ?? 0))
  const targets = [sessions.find(s => /QLO/i.test(s.title ?? '')), bySize[1], bySize[2], bySize[Math.floor(bySize.length / 2)], bySize[bySize.length - 1]]
  const seen = new Set<string>()
  for (const s of targets) {
    if (!s) continue
    const id = String(s.id ?? s.session_id)
    if (seen.has(id)) continue
    seen.add(id)
    const gateway = core.gateway
    const old = await gateway.rpc<{ session_id: string; messages?: never[] }>('session.resume', { session_id: id }, 60_000)
    const rows = await core.threads.history(gateway, old.session_id)
    const same = norm(toAguiMessages(old.messages ?? [])) === norm(toAguiMessages(rows))
    const before = await call(live, '/api/threads/open', { sessionId: id })
    const opens = []
    for (let i = 0; i < 3; i++) opens.push(await call(fresh, '/api/threads/open', { sessionId: id }))
    const stable = opens.every(o => o.status === 200 && norm(JSON.parse(o.text).messages) === norm(JSON.parse(opens[0].text).messages))
    if (!stable) {
      const a = JSON.parse(opens[0].text).messages as unknown[], b = JSON.parse(opens[1].text).messages as unknown[]
      const i = a.findIndex((m, k) => norm(m) !== norm(b[k]))
      console.log(`  first difference at message ${i} of ${a.length}/${b.length}:`)
      console.log('   open 1:', norm(a[i]).slice(0, 260))
      console.log('   open 2:', norm(b[i]).slice(0, 260))
    }
    console.log(`${JSON.stringify((s.title ?? '').slice(0, 30)).padEnd(34)} ${String(s.message_count).padStart(4)} msgs | rows ${String((old.messages ?? []).length).padStart(4)} vs ${String(rows.length).padStart(4)} same render: ${same} | live ${ms(before.ms)} ms | new ${opens.map(o => ms(o.ms)).join(' /')} ms, reopens identical: ${stable}`)
  }
} finally {
  server.close()
  process.exit(0)
}
