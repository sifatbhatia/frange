// Live check of delegation.provenance on the real gateway, through a throwaway bridge (own port and data
// dir). Hermes searches past chats, then delegates a brief that quotes a search result word for word; the
// delegate_task result must carry the `provenance` report. Deletes its session afterwards.
//   npx tsx scripts/provenance-live.ts ["search query"]
import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { startServer } from '../apps/bridge/src/server.js'

const QUERY = process.argv[2] ?? 'QLO Webflow'
const port = 18797, token = randomUUID(), base = `http://127.0.0.1:${port}`
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
const { core, server } = startServer({ port, token, host: '127.0.0.1', dataDir: mkdtempSync(path.join(tmpdir(), 'frange-prov-')) })

const prompt = [
  `Step 1: call session_search with the query "${QUERY}".`,
  'Step 2: call delegate_task with exactly one task. Its goal: "Reply with the single word done." Its context: copy,',
  'word for word, the longest sentence (at least 15 words) that appears in the session_search results.',
  'Step 3: reply with the value of the "provenance" field of the delegate_task result, or "none" if it has no such field.',
].join(' ')

try {
  for (let i = 0; i < 90; i++) {
    try { if ((await (await fetch(base + '/health')).json()).gateway) break } catch { /* starting */ }
    await new Promise(r => setTimeout(r, 1000))
  }
  const threadId = `provenance-live-${randomUUID().slice(0, 8)}`
  const record = await core.threads.ensure(threadId)
  await core.threads.mutate(threadId, 'model', { model: 'deepseek-v4.1-flash', provider: 'alibaba-token-plan' })
  const input = { threadId, runId: randomUUID(), state: {}, tools: [], context: [], forwardedProps: {}, messages: [{ id: randomUUID(), role: 'user', content: prompt }] }
  const r = await fetch(`${base}/copilotkit/agent/hermes/run`, { method: 'POST', headers, body: JSON.stringify(input), signal: AbortSignal.timeout(400_000) })
  const raw = await r.text()
  const events = raw.split(/\r?\n/).filter(l => l.startsWith('data:')).flatMap(l => { try { return [JSON.parse(l.slice(5))] } catch { return [] } })
  const calls = new Map<string, string>()
  for (const e of events) if (e.type === 'TOOL_CALL_START') calls.set(e.toolCallId, String(e.toolCallName).replace(/^hermes_/, ''))
  const results = events.filter(e => e.type === 'TOOL_CALL_RESULT').map(e => ({ tool: calls.get(e.toolCallId), content: String(e.content ?? '') }))
  const delegate = results.find(x => x.tool === 'delegate_task')
  const text = events.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta).join('')
  console.log(JSON.stringify({
    tools: results.map(x => x.tool),
    searched: results.some(x => x.tool === 'session_search'),
    delegated: !!delegate,
    provenanceInResult: !!delegate && /"provenance"\s*:/.test(delegate.content),
    delegateResultExcerpt: delegate?.content.slice(0, 600),
    reply: text.slice(0, 600),
    finished: events.some(e => e.type === 'RUN_FINISHED'),
  }, null, 2))
  try { await fetch(base + '/api/sessions/delete', { method: 'POST', headers, body: JSON.stringify({ sessionId: record.sessionId }) }) } catch { /* best effort */ }
} finally {
  server.close()
  process.exit(0)
}
