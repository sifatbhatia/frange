// Real-provider end-to-end check. Failure cases: no child was started, a child
// is presented for an ordinary reply, missing/wrong route, child failure hidden,
// a missing result, a stalled stream, and test data leaking into the user's registry.
// The test creates a disposable bridge registry and leaves its uniquely named
// Hermes session available for inspecting the actual child provider and model.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = mkdtempSync(path.join(tmpdir(), 'frange-fusion-e2e-'))
const token = randomUUID()
const port = Number(process.env.FUSION_E2E_PORT || 18787)
const base = `http://127.0.0.1:${port}`
const threadId = `fusion-e2e-${randomUUID()}`
const artifact = path.join(root, 'artifacts', 'fusion-e2e.json')
writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({ agents: [{ id: 'fusion-e2e-acp', name: 'E2E agent', command: process.execPath, args: [path.join(root, 'apps/bridge/scripts/fake-acp-agent.mjs')] }] }))
const checks = []
const check = (name, pass, detail) => { checks.push({ name, pass, ...(detail ? { detail } : {}) }) }
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
const request = async (route, body) => {
  const response = await fetch(base + route, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(240000) })
  if (!response.ok) throw new Error(`${route}: HTTP ${response.status}`)
  return response
}
const turn = async (prompt, id = threadId) => {
  const input = { threadId: id, runId: randomUUID(), state: {}, tools: [], context: [], forwardedProps: {}, messages: [{ id: randomUUID(), role: 'user', content: prompt }] }
  const response = await request('/copilotkit/agent/hermes/run', input)
  const raw = await response.text()
  return raw.split(/\r?\n/).filter(line => line.startsWith('data:')).flatMap(line => {
    try { return [JSON.parse(line.slice(5).trim())] } catch { return [] }
  })
}
const child = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'scripts/fusion-e2e-server.ts')], {
  cwd: path.join(root, 'apps/bridge'), stdio: 'ignore', windowsHide: true,
  env: { ...process.env, FUSION_E2E_PORT: String(port), FUSION_E2E_TOKEN: token, FUSION_E2E_DIR: dir },
})
try {
  let online = false
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(base + '/health', { signal: AbortSignal.timeout(3000) }); if (r.ok && (await r.json()).gateway) { online = true; break } } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  check('isolated bridge starts', online)
  if (!online) throw new Error('isolated bridge did not start')
  const plain = await turn('Reply with exactly FUSION_E2E_PLAIN. Do not use tools or delegate.')
  check('plain reply completed', plain.some(e => e.type === 'RUN_FINISHED'))
  check('plain reply does not invent a child', !plain.some(e => e.toolCallName === 'hermes_delegated_agent'))
  check('plain reply does not claim a working subagent', !plain.some(e => e.name === 'hermes.subagent' && e.value?.phase === 'running'))
  check('workflow guidance does not claim automatic Fusion routing', plain.some(e => e.type === 'CUSTOM' && e.name === 'hermes.fusion' && e.value?.workflow === true && e.value?.active === false))
  const delegated = await turn('Use delegate_task to ask exactly one sidekick to reply with exactly FUSION_E2E_CHILD. Wait for it to finish, check its result, and then reply with exactly FUSION_E2E_VERIFIED if its result contains that marker. Do not write files or use network tools.')
  const start = delegated.find(e => e.type === 'TOOL_CALL_START' && e.toolCallName === 'hermes_delegated_agent')
  check('real child is visible in the stream', !!start)
  const started = delegated.find(e => e.type === 'CUSTOM' && e.name === 'hermes.subagent' && e.value?.phase === 'running')
  check('working state starts with a real child', !!started)
  check('working state finishes for that child', !!started && delegated.some(e => e.type === 'CUSTOM' && e.name === 'hermes.subagent' && e.value?.phase === 'finished' && e.value?.id === started.value.id))
  const details = delegated.filter(e => e.type === 'TOOL_CALL_ARGS' && e.toolCallId === start?.toolCallId).map(e => e.delta).join('')
  check('child route names the configured model', /deepseek-v4\.1-flash-1017/i.test(details), details.slice(0, 300))
  const result = delegated.find(e => e.type === 'TOOL_CALL_RESULT' && e.toolCallId === start?.toolCallId)
  check('child completion is visible', !!result, result?.content?.slice(0, 300))
  check('lead turn completed', delegated.some(e => e.type === 'RUN_FINISHED'))
  check('lead reviewed the child result', /FUSION_E2E_VERIFIED/.test(delegated.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta).join('')))
  const registry = JSON.parse(readFileSync(path.join(dir, 'threads.json'), 'utf8'))
  const sessionId = registry.find(row => row.threadId === threadId)?.sessionId
  if (!sessionId) throw new Error('test session not recorded')
  let reopened
  for (let i = 0; i < 60; i++) {
    reopened = await (await request('/api/threads/open', { sessionId })).json()
    if (reopened.messages?.some(m => m.role === 'assistant' && String(m.content).includes('FUSION_E2E_VERIFIED'))) break
    await new Promise(resolve => setTimeout(resolve, 2000))
  }
  check('background result reaches the persisted conversation', !!reopened?.messages?.some(m => m.role === 'assistant' && String(m.content).includes('FUSION_E2E_VERIFIED')))
  check('internal completion is not shown as a user message', reopened?.messages?.filter(m => m.role === 'user').length === 2)
  const agent = await (await request('/api/agents/threads', { agentId: 'fusion-e2e-acp' })).json()
  const acp = await turn('hello', agent.threadId)
  check('a coding-agent thread is not mislabeled as fusion', acp.some(e => e.type === 'RUN_FINISHED') && !acp.some(e => e.type === 'CUSTOM' && e.name === 'hermes.fusion' && e.value?.active))
} catch (error) {
  checks.push({ name: 'execution', pass: false, detail: String(error.message) })
} finally {
  // session.delete is intentionally not guessed from a client-minted thread ID.
  // Keep the uniquely named test session for inspecting provider evidence.
  child.kill()
  mkdirSync(path.dirname(artifact), { recursive: true })
  const timelinePath = path.join(dir, 'event-timeline.jsonl')
  const timeline = existsSync(timelinePath) ? readFileSync(timelinePath, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
  const registryPath = path.join(dir, 'threads.json')
  const sessionId = existsSync(registryPath) ? JSON.parse(readFileSync(registryPath, 'utf8')).find(row => row.threadId === threadId)?.sessionId : null
  writeFileSync(artifact, JSON.stringify({ completedAt: new Date().toISOString(), threadId, sessionId, checks, timeline }, null, 2))
  console.log(JSON.stringify({ artifact, checks }, null, 2))
}
if (checks.some(c => !c.pass)) process.exitCode = 1
