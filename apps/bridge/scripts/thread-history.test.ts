/**
 * Thread history from Hermes's paged transcript (ThreadService.open / history) against a fake gateway: rows back to
 * the latest compaction, truncated rows from the full-row cache (or one rendering resume that fills it), and
 * reopens that read one page and stitch it onto the cached rows.
 * Run: npx tsx scripts/thread-history.test.ts
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { FullRows } from '../src/full-rows.js'
import { configureMedia } from '../src/media.js'
import { SessionRegistry } from '../src/sessions.js'
import { ThreadService } from '../src/threads.js'
import { ToolResults } from '../src/tool-results.js'

let pass = 0, fail = 0
const t = (name: string, cond: boolean, extra = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; console.log(`FAIL  ${name}  ${extra}`) }
}

type Row = { role: string; text?: string; row_id?: number; row_kind?: string; tool_call_id?: string; truncated?: boolean }
const BIG = 'x'.repeat(5000)

/** Session rows oldest first; pages of `per` rows from the newest end, each page in order. */
class FakeGateway {
  rows: Row[] = []
  calls: string[] = []
  per = 3
  async rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
    this.calls.push(method + (method === 'session.resume' && !params.omit_messages ? ':render' : ''))
    if (method === 'subagent.list') return { subagents: [] } as T
    if (method === 'session.resume') {
      const display = this.rows.slice(this.rows.map(r => r.row_kind).lastIndexOf('compaction') + 1).map(({ row_kind: _k, truncated: _t, ...r }) => r)
      return { session_id: 's1', running: false, messages: params.omit_messages ? [] : display } as T
    }
    if (method === 'session.transcript') {
      const end = params.cursor ? Number(params.cursor) : this.rows.length
      const start = Math.max(0, end - this.per)
      const rows = this.rows.slice(start, end).map(r => (r.text?.length ?? 0) > 1000 ? { ...r, text: r.text!.slice(0, 1000), truncated: true } : { ...r })
      return { rows, next_cursor: start > 0 ? String(start) : null, reset: false } as T
    }
    throw new Error('unexpected ' + method)
  }
}

const dir = mkdtempSync(path.join(tmpdir(), 'frange-history-'))
configureMedia('test-secret', dir)
const gateway = new FakeGateway()
const toolResults = new ToolResults(path.join(dir, 'tool-results'))
const threads = new ThreadService(gateway as never, new SessionRegistry(dir), () => gateway as never, toolResults, new FullRows(path.join(dir, 'full-rows.json')))
const texts = (messages: Array<{ role: string; content?: unknown }>) => messages.filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string').map(m => String(m.content))

// Rows 1-3 are before a compaction; the display starts after it. Tool rows carry no row id, as in Hermes.
gateway.rows = [
  { role: 'user', text: 'old question', row_id: 1 },
  { role: 'assistant', text: 'old answer', row_id: 2 },
  { role: 'system', text: 'summary', row_id: 3, row_kind: 'compaction' },
  { role: 'user', text: 'q1', row_id: 4 },
  { role: 'assistant', text: 'a1', row_id: 5 },
  { role: 'user', text: 'q2', row_id: 6 },
  { role: 'assistant', text: BIG, row_id: 7 },
  { role: 'user', text: 'q3', row_id: 8 },
  { role: 'assistant', text: 'a3', row_id: 9 },
]

{
  gateway.calls = []
  const opened = await threads.open('s1')
  t('first open: rows after the latest compaction, oldest first', texts(opened.messages).join('|') === `q1|a1|q2|${BIG}|q3|a3`, texts(opened.messages).join('|').slice(0, 120))
  t('first open: a truncated row brings one rendering resume', gateway.calls.filter(c => c === 'session.resume:render').length === 1, gateway.calls.join(','))
}
{
  gateway.calls = []
  gateway.rows.push({ role: 'user', text: 'q4', row_id: 10 }, { role: 'assistant', text: 'a4', row_id: 11 })
  const opened = await threads.open('s1')
  t('reopen: new rows stitched on, nothing repeated', texts(opened.messages).join('|') === `q1|a1|q2|${BIG}|q3|a3|q4|a4`, texts(opened.messages).join('|').slice(0, 160))
  t('reopen: one transcript page, no rendering resume', gateway.calls.filter(c => c === 'session.transcript').length === 1 && !gateway.calls.includes('session.resume:render'), gateway.calls.join(','))
}
{
  // The truncated row is now known: a cold history read (fresh cache of rows, same full-row cache) needs no resume.
  gateway.calls = []
  const rows = await threads.history(gateway as never, 's1')
  t('known truncated row comes from the full-row cache', rows.some(r => r.text === BIG) && !gateway.calls.includes('session.resume:render'), gateway.calls.join(','))
}
{
  gateway.calls = []
  gateway.rows.push({ role: 'system', text: 'summary 2', row_id: 12, row_kind: 'compaction' }, { role: 'user', text: 'q5', row_id: 13 })
  const opened = await threads.open('s1')
  t('a compaction in the newest page replaces the tail', texts(opened.messages).join('|') === 'q5', texts(opened.messages).join('|'))
}
{
  // A rewind: the cached rows' ids are gone and new ones arrive; the anchor is not in the cache, so read it all.
  gateway.rows = [{ role: 'user', text: 'r1', row_id: 20 }, { role: 'assistant', text: 'r2', row_id: 21 }, { role: 'user', text: 'r3', row_id: 22 }, { role: 'assistant', text: 'r4', row_id: 23 }]
  gateway.calls = []
  const opened = await threads.open('s1')
  t('no overlap with the cache: the whole history is read again', texts(opened.messages).join('|') === 'r1|r2|r3|r4' && gateway.calls.filter(c => c === 'session.transcript').length >= 2, `${texts(opened.messages).join('|')} ${gateway.calls.join(',')}`)
}
{
  // A page that starts with tool rows (no row id): the stitch anchors on the first row that has one.
  gateway.rows = [
    { role: 'user', text: 'u1', row_id: 30 },
    { role: 'assistant', text: 'calling', row_id: 31 },
    { role: 'tool', text: 'result 1', tool_call_id: 'c1' },
    { role: 'tool', text: 'result 2', tool_call_id: 'c2' },
    { role: 'assistant', text: 'done', row_id: 34 },
  ]
  gateway.per = 10
  await threads.open('s1')
  gateway.per = 3
  gateway.rows.push({ role: 'user', text: 'u2', row_id: 35 })
  const opened = await threads.open('s1')
  const roles = opened.messages.map(m => m.role).join(',')
  t('tool rows without ids are kept once', texts(opened.messages).join('|') === 'u1|calling|done|u2' && (roles.match(/tool/g) ?? []).length === 2, `${texts(opened.messages).join('|')} roles=${roles}`)
}

{
  // Hermes omits tool output on resume; the bridge's cache fills it, or marks it for later with lazyTools.
  gateway.rows = [
    { role: 'user', text: 'list files', row_id: 40 },
    { role: 'tool', text: '', tool_call_id: 'c9' },
    { role: 'assistant', text: 'two files', row_id: 42 },
  ]
  toolResults.put('s1', 'c9', 'a.txt\nb.txt')
  const full = await threads.open('s1')
  const lazy = await threads.open('s1', { lazyTools: true })
  const fullTool = full.messages.find(m => m.role === 'tool')
  const lazyTool = lazy.messages.find(m => m.role === 'tool')
  t('default open fills cached tool output', fullTool?.content === 'a.txt\nb.txt' && !fullTool?.contentPending, JSON.stringify(fullTool))
  t('lazyTools leaves it out and marks it', lazyTool?.content === '' && lazyTool?.contentPending === true, JSON.stringify(lazyTool))
  t('the marked output is served on request', threads.toolResult('s1', 'c9') === 'a.txt\nb.txt')
  gateway.calls = []
  const status = await threads.open('s1', { statusOnly: true })
  t('statusOnly: no history and no transcript read', status.messages.length === 0 && status.running === false && !gateway.calls.includes('session.transcript'), gateway.calls.join(','))
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
