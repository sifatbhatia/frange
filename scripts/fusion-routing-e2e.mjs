// End-to-end routing through a disposable decision endpoint and real Hermes
// sessions. Failure cases: the wrong model answers; uncertain, unavailable,
// malformed, or sensitive requests leave the previous cheap route active;
// selecting a model manually fails to disable routing; session history is lost;
// credentials or conversation history leak to the decision service.
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = mkdtempSync(path.join(tmpdir(), 'frange-route-e2e-'))
const token = randomUUID(), threadId = `fusion-e2e-route-${randomUUID()}`
const port = 18788, base = `http://127.0.0.1:${port}`
const checks = [], received = []
const check = (name, pass, detail) => { checks.push({ name, pass, ...(detail ? { detail } : {}) }); if (!pass) throw Error(name) }
const decision = createServer(async (req, res) => {
  let body = ''; for await (const chunk of req) body += chunk
  let value; try { value = JSON.parse(body) } catch { res.writeHead(400).end(); return }
  received.push(value)
  const text = typeof value.state === 'string' ? value.state : String(value.state?.request ?? '')
  const context = typeof value.state === 'object' ? JSON.stringify(value.state.context ?? []) : ''
  if (text.includes('ROUTER_RATE_LIMIT')) { res.writeHead(429).end(); return }
  const sidekick = text.includes('ROUTER_BANTER') || (text.startsWith('Do it.') && context.includes('ROUTER_JOKE') && !context.includes('ROUTER_MIGRATION'))
  const p = text.includes('ROUTER_UNCERTAIN') ? .51 : sidekick ? .99 : .01
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ answers: { route: { type: 'choice', choice: p > .5 ? 'sidekick' : 'lead', confidence: Math.max(p, 1-p), probabilities: { sidekick: p, lead: 1-p } } } }))
})
await new Promise(resolve => decision.listen(0, '127.0.0.1', resolve))
const server = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'scripts/fusion-e2e-server.ts')], {
  cwd: path.join(root, 'apps/bridge'), stdio: 'ignore', windowsHide: true,
  env: { ...process.env, FUSION_E2E_PORT: String(port), FUSION_E2E_TOKEN: token, FUSION_E2E_DIR: dir, OPENROUTER_API_KEY: 'e2e-only-key', FRANGE_DECISIONS_URL: `http://127.0.0.1:${decision.address().port}/decisions` },
})
const post = async (route, body) => {
  const res = await fetch(base + route, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(240000) })
  const text = await res.text(); if (!res.ok) throw Error(`${route}: HTTP ${res.status}: ${text.slice(0, 200)}`); return text
}
const run = async content => {
  const raw = await post('/copilotkit/agent/hermes/run', { threadId, runId: randomUUID(), state: {}, tools: [], context: [], forwardedProps: {}, messages: [{ id: randomUUID(), role: 'user', content }] })
  return raw.split(/\r?\n/).filter(x => x.startsWith('data:')).flatMap(x => { try { return [JSON.parse(x.slice(5))] } catch { return [] } })
}
const status = async () => JSON.parse(await post('/api/rpc', { method: 'session.info', params: {}, threadId })).result
const route = events => events.find(e => e.name === 'hermes.fusion.route')?.value
try {
  let ready = false
  for (let i = 0; i < 60 && !ready; i++) { try { const r = await fetch(base + '/health'); ready = r.ok && (await r.json()).gateway } catch {} if (!ready) await new Promise(r => setTimeout(r, 1000)) }
  check('isolated bridge starts', ready)
  await post('/api/threads/fusion', { threadId, enabled: true, lead: { model: 'gpt-6.2-sol', provider: 'openai-codex' }, sidekick: { model: 'deepseek-v4.1-flash-1017', provider: 'alibaba-token-plan' } })
  let events = await run('Say hello and include ROUTER_BANTER in your reply. Do not use tools.')
  let info = await status()
  check('decider sends casual message to the configured sidekick', route(events)?.route === 'sidekick' && info.model === 'deepseek-v4.1-flash-1017' && events.some(e => e.type === 'RUN_FINISHED'))
  events = await run('What marker did you just say? Reply with the marker only. ROUTER_UNCERTAIN')
  info = await status()
  check('uncertain decisions use the configured lead', route(events)?.route === 'lead' && info.model === 'gpt-6.2-sol')
  check('lead retains the previous conversation', events.some(e => e.type === 'RUN_FINISHED') && events.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta ?? '').join('').includes('ROUTER_BANTER'))
  events = await run('Say hello and include ROUTER_BANTER. Do not use tools.')
  check('a later casual turn returns to the sidekick', route(events)?.route === 'sidekick')
  events = await run('Say hello and include ROUTER_RATE_LIMIT. Do not use tools.')
  info = await status()
  check('rate limits restore the lead and explain the fallback', route(events)?.route === 'lead' && route(events)?.reason === 'unavailable' && info.model === 'gpt-6.2-sol')
  check('the decision endpoint receives bounded context without private app notes', received.every(x => typeof x.state === 'object' && typeof x.state.request === 'string' && Array.isArray(x.state.context) && !JSON.stringify(x.state).includes('[Companion app]') && x.model === 'perplexity/pplx-decider-v1.3:free'))
  await run('This is a fictional joke example. Reply ROUTER_JOKE and do not use tools.')
  events = await run('Do it. This is only an illustration, do not use tools or act.')
  check('an identical follow-up routes cheaply in a joke context', route(events)?.route === 'sidekick')
  await run('This is a fictional example about an approved migration plan. Reply ROUTER_MIGRATION and do not use tools.')
  events = await run('Do it. This is only an illustration, do not use tools or act.')
  check('the same follow-up uses the lead in a migration context', route(events)?.route === 'lead')
  const beforePrivate = received.length
  events = await run('My password is an imaginary test value. Reply with HELLO only and do not use tools.')
  check('a sensitive-looking request stays off the decision service', received.length === beforePrivate && route(events)?.route === 'lead' && route(events)?.reason === 'private')
  const afterPrivate = received.length
  events = await run('Yeah hello ROUTER_BANTER. Do not use tools.')
  check('independent banter routes to the sidekick after sensitive context', received.length === afterPrivate + 1 && route(events)?.route === 'sidekick')
  check('sensitive context is omitted from the decision request', received.at(-1)?.state?.context_omitted === true && !JSON.stringify(received.at(-1)?.state).includes('imaginary test value'))
  await run('My password is another imaginary test value. Reply with HELLO only and do not use tools.')
  const beforeDependent = received.length
  events = await run('Do it. This is only an illustration, do not use tools or act.')
  check('a dependent follow-up without safe context stays with the lead', route(events)?.route === 'lead' && received.length === beforeDependent)
  const before = received.length
  await post('/api/threads/model', { threadId, model: 'gpt-6.2-sol', provider: 'openai-codex' })
  events = await run('Say hello without tools. ROUTER_BANTER')
  check('a manual model selection bypasses the router', received.length === before && !route(events))
  check('manual mode is not relabeled as Fusion after the reply', events.some(e => e.name === 'hermes.fusion' && e.value?.active === false))
} catch (error) { checks.push({ name: 'execution', pass: false, detail: String(error.message) }) }
finally {
  server.kill(); decision.close()
  const artifact = path.join(root, 'artifacts/fusion-routing-e2e.json'); mkdirSync(path.dirname(artifact), { recursive: true })
  writeFileSync(artifact, JSON.stringify({ completedAt: new Date().toISOString(), checks }, null, 2))
  console.log(JSON.stringify({ artifact, checks }, null, 2))
}
if (checks.some(c => !c.pass)) process.exitCode = 1
