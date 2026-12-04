// Real-provider, isolated-session check for switching the answer route without
// changing the profile default. Failure cases: provider unavailable, wrong
// provider or model, lost conversation context, and missing completion.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = mkdtempSync(path.join(tmpdir(), 'frange-fusion-e2e-'))
const token = randomUUID(), port = 18789, base = `http://127.0.0.1:${port}`
const threadId = `fusion-e2e-switch-${randomUUID()}`
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
const checks = []
const check = (name, pass, detail) => { checks.push({ name, pass, ...(detail ? { detail } : {}) }); if (!pass) throw new Error(name) }
const post = async (route, body, timeout = 120000) => {
  const res = await fetch(base + route, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) })
  const text = await res.text(); if (!res.ok) throw new Error(`${route}: HTTP ${res.status}: ${text.slice(0, 300)}`)
  return text
}
const run = async content => {
  const input = { threadId, runId: randomUUID(), state: {}, tools: [], context: [], forwardedProps: {}, messages: [{ id: randomUUID(), role: 'user', content }] }
  const raw = await post('/copilotkit/agent/hermes/run', input, 240000)
  return raw.split(/\r?\n/).filter(line => line.startsWith('data:')).flatMap(line => { try { return [JSON.parse(line.slice(5).trim())] } catch { return [] } })
}
const server = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'scripts/fusion-e2e-server.ts')], {
  cwd: path.join(root, 'apps/bridge'), stdio: 'ignore', windowsHide: true,
  env: { ...process.env, FUSION_E2E_PORT: String(port), FUSION_E2E_TOKEN: token, FUSION_E2E_DIR: dir },
})
let sessionId
try {
  let ready = false
  for (let i = 0; i < 60 && !ready; i++) {
    try { const r = await fetch(base + '/health', { signal: AbortSignal.timeout(3000) }); ready = r.ok && (await r.json()).gateway } catch {}
    if (!ready) await new Promise(r => setTimeout(r, 1000))
  }
  check('isolated bridge starts', ready)
  await post('/api/threads/model', { threadId, model: 'deepseek-v4.1-flash-1017', provider: 'alibaba-token-plan' })
  let info = JSON.parse(await post('/api/rpc', { method: 'session.info', params: {}, threadId })).result
  check('sidekick route is selected for this session', info.model === 'deepseek-v4.1-flash-1017' && ['alibaba-token-plan', 'custom:alibaba-token-plan'].includes(info.provider), `${info.provider}/${info.model}`)
  const side = await run('Reply exactly SWITCH_E2E_ORANGE. Do not use tools or delegate.')
  check('sidekick answers', side.some(e => e.type === 'RUN_FINISHED') && /SWITCH_E2E_ORANGE/.test(side.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta).join('')))
  await post('/api/threads/model', { threadId, model: 'gpt-6.2-sol', provider: 'openai-codex' })
  info = JSON.parse(await post('/api/rpc', { method: 'session.info', params: {}, threadId })).result
  check('lead route is restored for this session', info.model === 'gpt-6.2-sol' && info.provider === 'openai-codex', `${info.provider}/${info.model}`)
  const lead = await run('What exact marker did you just say? Reply with that marker only. Do not use tools or delegate.')
  check('lead retains the conversation', lead.some(e => e.type === 'RUN_FINISHED') && /SWITCH_E2E_ORANGE/.test(lead.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta).join('')))
} catch (error) {
  checks.push({ name: 'execution', pass: false, detail: String(error.message) })
} finally {
  server.kill()
  const registryPath = path.join(dir, 'threads.json')
  sessionId = existsSync(registryPath) ? JSON.parse(readFileSync(registryPath, 'utf8')).find(row => row.threadId === threadId)?.sessionId : null
  const artifact = path.join(root, 'artifacts/fusion-switch-e2e.json')
  mkdirSync(path.dirname(artifact), { recursive: true })
  writeFileSync(artifact, JSON.stringify({ completedAt: new Date().toISOString(), threadId, sessionId, checks }, null, 2))
  console.log(JSON.stringify({ artifact, checks }, null, 2))
}
if (checks.some(c => !c.pass)) process.exitCode = 1
