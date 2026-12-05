// Hermes gateway benchmark through a throwaway bridge (own port, own data dir, the user's
// real gateway). Each run: a fresh Hermes session on one model, one short prompt, every
// timestamp from "Send" to the last word. Writes artifacts/hermes-bench-<label>.json and
// deletes its own sessions afterwards. Usage:
//   npx tsx scripts/hermes-bench.ts [runs=10] [label=baseline] [model match="DeepSeek V4.1 Flash"]
import { randomUUID } from 'node:crypto'
import { execSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer } from '../apps/bridge/src/server.js'

const RUNS = Number(process.argv[2] ?? 10)
const LABEL = process.argv[3] ?? 'baseline'
const MODEL = (process.argv[4] ?? 'DeepSeek V4.1 Flash').toLowerCase()
/** Provider whose name contains this (the user's test model lives under Alibaba). */
const PROVIDER = (process.argv[5] ?? 'alibaba-token-plan').toLowerCase()
const PROMPT = 'Reply with exactly the word: ok'
const RUN_TIMEOUT = 180_000
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = 18795, token = randomUUID(), base = `http://127.0.0.1:${port}`
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
const dataDir = mkdtempSync(path.join(tmpdir(), 'frange-bench-'))
const { core, server } = startServer({ port, token, host: '127.0.0.1', dataDir })

const now = () => performance.now()
/** Gateway events per session, with the time each arrived at the bridge. */
const timeline = new Map<string, { t: number; type: string }[]>()
core.gateway.onEvent(ev => {
  if (!ev.session_id) return
  const rows = timeline.get(ev.session_id) ?? []
  rows.push({ t: now(), type: String(ev.type) })
  timeline.set(ev.session_id, rows)
})

const api = async (route: string, body?: unknown) => {
  const r = await fetch(base + route, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120_000) })
  const text = await r.text()
  if (!r.ok) throw new Error(`${route}: HTTP ${r.status} ${text.slice(0, 200)}`)
  return text ? JSON.parse(text) : {}
}

/** The gateway process: whatever listens on the port its attach URL names. */
function gatewayStats(): { pid: number; mb: number; cpuSeconds: number } | null {
  try {
    const url = execSync('hermes gateway attach --json', { encoding: 'utf8', timeout: 60_000 })
    const port = Number(new URL(JSON.parse(url).url).port)
    const line = execSync('netstat -ano', { encoding: 'utf8' }).split(/\r?\n/).find(l => new RegExp(`127\\.0\\.0\\.1:${port}\\s.*LISTENING`).test(l))
    const pid = Number(line?.trim().split(/\s+/).pop())
    const ps = execSync(`powershell -NoProfile -Command "(Get-Process -Id ${pid}) | ForEach-Object { '{0} {1}' -f $_.WorkingSet64, $_.CPU }"`, { encoding: 'utf8' }).trim().split(' ')
    return { pid, mb: Math.round(Number(ps[0]) / 1048576), cpuSeconds: Number(ps[1]) }
  } catch { return null }
}

interface Run {
  ok: boolean; error?: string; sessionId?: string
  /** All times in ms from the moment the HTTP request was sent. */
  firstByte?: number; firstGatewayEvent?: number; firstGatewayDelta?: number; firstText?: number; finished?: number
  gatewayEventTypes?: string[]
  text?: string
  /** First arrival of each gateway event type, ms from the request. */
  firstByType?: Record<string, number>
}

async function pickModel(threadId: string): Promise<{ model: string; provider: string } | null> {
  const opts = await api(`/api/threads/model?threadId=${encodeURIComponent(threadId)}`)
  for (const p of opts.providers ?? []) {
    if (![p.slug, p.id, p.provider].some(v => String(v ?? '').toLowerCase() === PROVIDER)) continue
    for (const m of p.models ?? []) {
      const name = String(p.names?.[m] ?? m).toLowerCase()
      if (name === MODEL || name.replace(/-/g, ' ') === MODEL) return { model: m, provider: p.slug ?? p.id ?? p.provider }
    }
  }
  return null
}

async function oneRun(i: number, model: { model: string; provider: string } | null): Promise<Run> {
  const threadId = `bench-${LABEL}-${i}-${randomUUID().slice(0, 8)}`
  const record = await core.threads.ensure(threadId)
  if (model) await core.threads.mutate(threadId, 'model', model)
  const input = { threadId, runId: randomUUID(), state: {}, tools: [], context: [], forwardedProps: {}, messages: [{ id: randomUUID(), role: 'user', content: PROMPT }] }
  const run: Run = { ok: false, sessionId: record.sessionId }
  const t0 = now()
  try {
    const r = await fetch(`${base}/copilotkit/agent/hermes/run`, { method: 'POST', headers, body: JSON.stringify(input), signal: AbortSignal.timeout(RUN_TIMEOUT) })
    const reader = r.body!.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      run.firstByte ??= now() - t0
      buf += decoder.decode(value, { stream: true })
      let nl: number
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1)
        if (!line.startsWith('data:')) continue
        let ev: { type?: string; message?: string }
        try { ev = JSON.parse(line.slice(5)) } catch { continue }
        if (ev.type === 'TEXT_MESSAGE_CONTENT') run.firstText ??= now() - t0
        if (ev.type === 'RUN_FINISHED') { run.finished = now() - t0; run.ok = true }
        if (ev.type === 'RUN_ERROR') run.error = ev.message ?? 'RUN_ERROR'
        if (ev.type === 'TEXT_MESSAGE_CONTENT') run.text = (run.text ?? '') + String((ev as { delta?: string }).delta ?? '')
      }
    }
    if (!run.ok && !run.error) run.error = 'stream ended without RUN_FINISHED'
    // A finished turn with no words is not a success (a provider error printed as a note).
    if (run.ok && !run.text?.trim()) { run.ok = false; run.error = 'finished with no reply text' }
  } catch (e) { run.error = (e as Error).message }
  const events = timeline.get(record.sessionId) ?? []
  run.firstGatewayEvent = events[0] ? events[0].t - t0 : undefined
  const delta = events.find(e => e.type === 'message.delta' || e.type === 'reasoning.delta')
  run.firstGatewayDelta = delta ? delta.t - t0 : undefined
  run.gatewayEventTypes = [...new Set(events.map(e => e.type))]
  run.firstByType = {}
  for (const e of events) run.firstByType[e.type] ??= Math.round(e.t - t0)
  return run
}

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]) : null }
const summary = (runs: Run[], key: keyof Run) => {
  const xs = runs.map(r => r[key]).filter((x): x is number => typeof x === 'number')
  return { n: xs.length, p50: pct(xs, 0.5), p90: pct(xs, 0.9), min: xs.length ? Math.round(Math.min(...xs)) : null, max: xs.length ? Math.round(Math.max(...xs)) : null }
}

try {
  let ready = false
  for (let i = 0; i < 60 && !ready; i++) { try { ready = (await (await fetch(base + '/health')).json()).gateway === true } catch { /* starting */ } if (!ready) await new Promise(r => setTimeout(r, 1000)) }
  if (!ready) throw new Error('bench bridge did not reach the gateway')
  const before = gatewayStats()
  const probe = `bench-${LABEL}-probe-${randomUUID().slice(0, 8)}`
  await core.threads.ensure(probe)
  // The first model.options answer can arrive before every provider has listed its models.
  let model: { model: string; provider: string } | null = null
  for (let i = 0; i < 6 && !model; i++) { model = await pickModel(probe); if (!model) await new Promise(r => setTimeout(r, 3000)) }
  if (!model) {
    const o = await api(`/api/threads/model?threadId=${encodeURIComponent(probe)}`)
    for (const p of o.providers ?? []) {
      const ids = Object.fromEntries(Object.entries(p).filter(([, v]) => typeof v === 'string'))
      const ds = (p.models ?? []).filter((m: string) => /deepseek/i.test(m))
      if (ds.length) console.log('provider', JSON.stringify(ids), 'deepseek:', ds.join(', '))
    } throw new Error(`model "${MODEL}" not found; refusing to bench on the default model`) }
  console.log(`model: ${model.provider} / ${model.model}`)
  const runs: Run[] = []
  for (let i = 0; i < RUNS; i++) {
    const r = await oneRun(i, model)
    runs.push(r)
    console.log(`run ${i + 1}/${RUNS}: ${r.ok ? 'ok' : 'FAIL ' + r.error}  first event ${r.firstGatewayEvent?.toFixed(0)} ms, first delta ${r.firstGatewayDelta?.toFixed(0)} ms, first text ${r.firstText?.toFixed(0)} ms, done ${r.finished?.toFixed(0)} ms`)
  }
  const after = gatewayStats()
  const result = {
    label: LABEL, at: new Date().toISOString(), runs: RUNS, model, prompt: PROMPT,
    reliability: { ok: runs.filter(r => r.ok).length, failed: runs.filter(r => !r.ok).length, errors: runs.filter(r => r.error).map(r => r.error) },
    ms: {
      firstGatewayEvent: summary(runs, 'firstGatewayEvent'),
      firstGatewayDelta: summary(runs, 'firstGatewayDelta'),
      firstText: summary(runs, 'firstText'),
      finished: summary(runs, 'finished'),
    },
    gateway: { before, after },
    detail: runs,
  }
  mkdirSync(path.join(root, 'artifacts'), { recursive: true })
  const file = path.join(root, 'artifacts', `hermes-bench-${LABEL}.json`)
  writeFileSync(file, JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ file, reliability: result.reliability, ms: result.ms, gateway: result.gateway }, null, 2))
  // Leave no test sessions in the user's history.
  for (const rec of core.registry.list()) {
    try { await api('/api/sessions/delete', { sessionId: rec.sessionId }) } catch { /* best effort */ }
  }
} finally {
  server.close()
  process.exit(0)
}
