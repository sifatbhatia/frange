// Real-provider cancellation check. It starts one disposable thread, waits
// for its child, stops that thread, and records whether the child terminated.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = mkdtempSync(path.join(tmpdir(), 'frange-fusion-e2e-'))
const token = randomUUID(), port = 18788, base = `http://127.0.0.1:${port}`
const threadId = `fusion-e2e-stop-${randomUUID()}`
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
const checks = []
const check = (name, pass, detail) => checks.push({ name, pass, ...(detail ? { detail } : {}) })
const api = async (route, body, signal = AbortSignal.timeout(30000)) => {
  const res = await fetch(base + route, { method: 'POST', headers, body: JSON.stringify(body), signal })
  if (!res.ok) throw new Error(`${route}: HTTP ${res.status}`)
  return res
}
const server = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'scripts/fusion-e2e-server.ts')], {
  cwd: path.join(root, 'apps/bridge'), stdio: 'ignore', windowsHide: true,
  env: { ...process.env, FUSION_E2E_PORT: String(port), FUSION_E2E_TOKEN: token, FUSION_E2E_DIR: dir },
})
const controller = new AbortController()
let sessionId
try {
  let ready = false
  for (let i = 0; i < 60 && !ready; i++) {
    try { const res = await fetch(base + '/health', { signal: AbortSignal.timeout(3000) }); ready = res.ok && (await res.json()).gateway } catch {}
    if (!ready) await new Promise(r => setTimeout(r, 1000))
  }
  if (!ready) throw new Error('isolated bridge did not start')
  const input = { threadId, runId: randomUUID(), state: {}, tools: [], context: [], forwardedProps: {}, messages: [{ id: randomUUID(), role: 'user', content: 'Use delegate_task to delegate a task to one sidekick. Tell it to run the terminal command powershell -NoProfile -Command "Start-Sleep -Seconds 45" and then reply STOP_E2E_DONE. Do not do any other work.' }] }
  const res = await api('/copilotkit/agent/hermes/run', input, controller.signal)
  const reader = res.body.getReader(), decoder = new TextDecoder()
  let buffer = '', childSeen = false
  const deadline = Date.now() + 120000
  while (!childSeen && Date.now() < deadline) {
    let timeout
    const chunk = await Promise.race([reader.read(), new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('child start timed out')), Math.max(1, deadline - Date.now())) })]).finally(() => clearTimeout(timeout))
    if (chunk.done) break
    buffer += decoder.decode(chunk.value, { stream: true })
    const lines = buffer.split(/\r?\n/); buffer = lines.pop() ?? ''
    for (const line of lines) if (line.startsWith('data:')) {
      try { const event = JSON.parse(line.slice(5)); if (event.type === 'TOOL_CALL_START' && event.toolCallName === 'hermes_delegated_agent') childSeen = true } catch {}
    }
  }
  check('a real child started', childSeen)
  if (!childSeen) throw new Error('no child to stop')
  const registry = JSON.parse(readFileSync(path.join(dir, 'threads.json'), 'utf8'))
  sessionId = registry.find(row => row.threadId === threadId)?.sessionId
  await new Promise(r => setTimeout(r, 1000))
  const reopened = await (await api('/api/threads/open', { sessionId })).json()
  check('reopening exposes the running child', reopened.running === true && Array.isArray(reopened.info?.active_subagents) && reopened.info.active_subagents.length > 0)
  const stopped = await api('/api/threads/interrupt', { threadId })
  check('stop request accepted', stopped.ok)
  let terminal = false, status = ''
  const timelinePath = path.join(dir, 'event-timeline.jsonl')
  for (let i = 0; i < 30; i++) {
    const events = existsSync(timelinePath) ? readFileSync(timelinePath, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
    const done = events.find(event => event.session === sessionId && event.type === 'subagent.complete')
    if (done) { terminal = true; status = done.status ?? ''; break }
    await new Promise(r => setTimeout(r, 1000))
  }
  check('child actually stopped', terminal && ['interrupted', 'cancelled', 'stopped'].includes(status), status || 'no terminal event')
} catch (error) {
  check('execution', false, String(error.message))
} finally {
  controller.abort()
  server.kill()
  const timelinePath = path.join(dir, 'event-timeline.jsonl')
  const timeline = existsSync(timelinePath) ? readFileSync(timelinePath, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
  const artifact = path.join(root, 'artifacts/fusion-stop-e2e.json')
  mkdirSync(path.dirname(artifact), { recursive: true })
  writeFileSync(artifact, JSON.stringify({ completedAt: new Date().toISOString(), threadId, sessionId, checks, timeline }, null, 2))
  console.log(JSON.stringify({ artifact, checks }, null, 2))
}
if (checks.some(c => !c.pass)) process.exitCode = 1
