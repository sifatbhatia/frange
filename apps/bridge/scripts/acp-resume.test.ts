/**
 * Agent-run resume test: an AG-UI run on a fake-agent thread is disconnected mid-run
 * (the SSE client goes away — a phone locking, a network switch). The turn must keep
 * going server-side: the open response and the threads list must report running:true,
 * the agent must NOT receive session/cancel, and an explicit interrupt must end it.
 * Run: npx tsx scripts/acp-resume.test.ts
 */
import { randomUUID } from 'node:crypto'
import { request } from 'node:http'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer } from '../src/server.js'

let pass = 0, fail = 0
const t = (name: string, cond: boolean, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; console.log(`FAIL  ${name}  ${extra}`) }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

const dataDir = mkdtempSync(path.join(tmpdir(), 'frange-resumetest-'))
writeFileSync(path.join(dataDir, 'agents.json'), JSON.stringify({
  agents: [{ id: 'fake', name: 'Fake', command: 'node', args: [path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fake-acp-agent.mjs')] }],
}))

const token = 'test-token'
const { server, core } = startServer({ port: 0, token, host: '127.0.0.1', dataDir })
await new Promise<void>(resolve => server.once('listening', resolve))
const port = (server.address() as { port: number }).port
const base = `http://127.0.0.1:${port}`
const auth = { authorization: `Bearer ${token}` }

async function api(p: string, method = 'GET', body?: unknown): Promise<{ status: number; json: Record<string, never> & any }> {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { ...auth, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, json: await res.json() as never }
}

try {
  // Create a fake-agent thread.
  const created = await api('/api/agents/threads', 'POST', { agentId: 'fake' })
  t('agent thread created', created.status === 200 && !!created.json.threadId, JSON.stringify(created.json).slice(0, 200))
  const threadId = created.json.threadId as string

  // Start the run over the real AG-UI endpoint; read the stream manually.
  const runReq = request(`${base}/copilotkit/agent/hermes/run`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
  })
  let sseText = ''
  runReq.on('response', res => {
    res.on('data', chunk => { sseText += chunk.toString() })
    res.resume()
  })
  runReq.end(JSON.stringify({
    threadId,
    runId: randomUUID(),
    messages: [{ id: randomUUID(), role: 'user', content: 'slow resume test' }],
    tools: [], context: [], forwardedProps: {},
  }))

  // Wait until the agent is actually working (the run started streaming).
  let opened = { status: 0, json: {} as any }
  for (let i = 0; i < 40; i++) {
    await sleep(250)
    opened = await api('/api/threads/open', 'POST', { sessionId: threadId })
    if (opened.json?.running === true) break
  }
  t('open reports running:true while the turn is live', opened.json?.running === true, JSON.stringify(opened.json).slice(0, 200))

  // The threads list reports the same.
  const list = await api('/api/agents/threads')
  const row = (list.json?.threads ?? []).find((r: any) => r.threadId === threadId)
  t('list item reports running:true while the turn is live', row?.running === true, JSON.stringify(row ?? list.json).slice(0, 200))

  // Mid-run transcript: what is stored before the turn ends (report only).
  const midRows = core.transcripts.read(threadId)
  console.log(`INFO  mid-run transcript rows: ${JSON.stringify(midRows).slice(0, 400)}`)
  console.log(`INFO  stream so far: ${sseText.slice(0, 300).replace(/\n/g, '\\n')}`)

  // DISCONNECT the SSE client mid-run.
  runReq.destroy()
  await sleep(800)

  // (b) The disconnect must not cancel the agent turn: still running.
  const afterDrop = await api('/api/threads/open', 'POST', { sessionId: threadId })
  t('after SSE disconnect the turn is NOT cancelled (still running)', afterDrop.json?.running === true, JSON.stringify(afterDrop.json).slice(0, 200))
  const listAfterDrop = await api('/api/agents/threads')
  const rowAfterDrop = (listAfterDrop.json?.threads ?? []).find((r: any) => r.threadId === threadId)
  t('list still reports running after the disconnect', rowAfterDrop?.running === true)

  // (c) Explicit interrupt ends the turn.
  const interrupt = await api('/api/threads/interrupt', 'POST', { threadId })
  t('interrupt accepted', interrupt.status === 200, JSON.stringify(interrupt.json))
  let settled = { json: {} as any }
  for (let i = 0; i < 40; i++) {
    await sleep(250)
    settled = await api('/api/threads/open', 'POST', { sessionId: threadId })
    if (settled.json?.running === false) break
  }
  t('after interrupt the thread reports running:false', settled.json?.running === false, JSON.stringify(settled.json).slice(0, 200))

  // The turn's rows landed in the transcript once it ended.
  const rows = core.transcripts.read(threadId)
  console.log(`INFO  post-cancel transcript rows: ${JSON.stringify(rows).slice(0, 500)}`)
  t('transcript has the user row after the turn', rows.some((r: any) => r.role === 'user' && String(r.content).includes('slow resume test')), JSON.stringify(rows).slice(0, 200))
} finally {
  core.terminals.closeAll()
  server.close()
  // The test server attached to the real gateway only to construct BridgeCore; leaving
  // the process exits both. Do not touch the user's live bridge.
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
