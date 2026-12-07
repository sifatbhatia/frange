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
import { newTurnState, translateGatewayEvent } from '../src/translate.js'
import { toAguiMessages } from '../src/threads.js'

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

{
  // Reactions: stored on the reacted row's display metadata; the react_to_message call itself is not shown.
  const messages = toAguiMessages([
    { role: 'user', text: 'that worked!', row_id: 50, display_metadata: { reactions: [{ emoji: '🎉', author: 'agent', at: 1 }, { emoji: ' ', author: 'user' }] } },
    { role: 'tool', name: 'react_to_message', tool_call_id: 'r1', text: '{"success": true}' },
    { role: 'assistant', text: 'glad it did', row_id: 52 },
  ] as never)
  const user = messages.find(m => m.role === 'user')
  t('stored reactions ride on their message', JSON.stringify(user?.reactions) === JSON.stringify([{ emoji: '🎉', author: 'agent' }]), JSON.stringify(user))
  t('the react_to_message call is not shown', !messages.some(m => m.role === 'tool' || m.toolCalls?.some(c => c.function.name.includes('react'))), JSON.stringify(messages.map(m => m.role)))
}
{
  // Live: the tool call is quiet; its result (or Hermes's message.reaction event) becomes hermes.reaction.
  const events: Array<Record<string, unknown>> = []
  const state = newTurnState(() => 'b1')
  const send = (type: string, payload: Record<string, unknown>) => translateGatewayEvent({ type, payload } as never, state, e => events.push(e as never), { admissionId: 'a' })
  send('tool.start', { tool_id: 'r1', name: 'react_to_message', args: { emoji: '👍' } })
  send('tool.complete', { tool_id: 'r1', result_text: '{"success": true, "row_id": 7, "reactions": [{"emoji": "👍", "author": "agent", "at": 1}]}' })
  send('message.reaction', { row_id: 7, role: 'user', reactions: [{ emoji: '❤️', author: 'agent', at: 2 }] })
  const tools = events.filter(e => String(e.type).startsWith('TOOL_CALL'))
  const reactions = events.filter(e => e.type === 'CUSTOM' && e.name === 'hermes.reaction').map(e => e.value as { rowId: number; role: string; reactions: { emoji: string }[] })
  t('live: no tool-call events for a reaction', tools.length === 0, JSON.stringify(tools))
  t('live: result and event both paint the message', reactions.length === 2 && reactions[0].rowId === 7 && reactions[0].reactions[0].emoji === '👍' && reactions[1].reactions[0].emoji === '❤️', JSON.stringify(reactions))
}

// ── Machinery rows: gateway-injected notices are system rows, never user bubbles ──

const PROC_TEXT = '[IMPORTANT: Background process proc_abc123 completed normally (exit code 0).\nCommand: python deliver.py\nOutput:\n{"outcome": "sent", "reply": "Your report is ready."}]'
const PROC_FAIL = '[IMPORTANT: Background process proc_def456 exited (exit code 2).\nCommand: python sync.py\nOutput:\nTraceback (most recent call last): sync failed badly]'
const DELEGATION = '[ASYNC DELEGATION COMPLETE — dlg-1]\nA background subagent you dispatched earlier has finished.\nStatus: completed\n--- RESULT ---\nDone.'

{
  // The bot-DM worst case: display_kind process_complete with the upstream compact title.
  const messages = toAguiMessages([
    { role: 'user', text: PROC_TEXT, row_id: 60, display_kind: 'process_complete', display_metadata: { display_text: 'Background Process Finished: python deliver.py' } },
    { role: 'assistant', text: 'Your report is ready.', row_id: 61 },
  ] as never)
  const system = messages.find(m => m.role === 'system')
  t('process_complete row becomes a system row, not a user bubble', !!system && !messages.some(m => m.role === 'user'), JSON.stringify(messages.map(m => m.role)))
  t('the upstream display text is the summary', system?.summary === 'Background Process Finished: python deliver.py', system?.summary)
  t('the tone is machinery', system?.tone === 'machinery')
  t('the detail keeps the full payload', system?.detail === PROC_TEXT, (system?.detail ?? '').slice(0, 80))
  t('the reply still renders as an assistant row', messages.some(m => m.role === 'assistant' && m.content === 'Your report is ready.'))
  t('the system row carries the row id and timestamp-free shape', system?.id === 'h-60', system?.id)
}
{
  // display_kind present but no compact title: the summary is derived from the text.
  const failed = toAguiMessages([{ role: 'user', text: PROC_FAIL, row_id: 62, display_kind: 'process_complete' }] as never)[0]
  t('failure summary derived from the exit code', failed?.summary === 'Background process failed', failed?.summary)
  t('failure detail keeps the diagnostic tail', failed?.detail?.includes('sync failed badly'), failed?.detail?.slice(-60))
  const finished = toAguiMessages([{ role: 'user', text: PROC_TEXT, row_id: 63, display_kind: 'process_complete' }] as never)[0]
  t('success summary derived from the exit code', finished?.summary === 'Background process finished', finished?.summary)
}
{
  // Old transcripts have no display_kind: the synthetic opening text is the signal.
  const old = toAguiMessages([{ role: 'user', text: PROC_TEXT, row_id: 64 }] as never)[0]
  t('old-style [IMPORTANT: row without display_kind becomes a system row', old?.role === 'system' && old.summary === 'Background process finished', JSON.stringify(old))
  const nudge = toAguiMessages([{ role: 'user', text: '[System: Your previous response was truncated. Please continue.]', row_id: 65 }] as never)[0]
  t('old-style [System: nudge becomes a system row with a first-line summary', nudge?.role === 'system' && nudge.summary === 'System: Your previous response was truncated. Please continue.', JSON.stringify(nudge))
  const todo = toAguiMessages([{ role: 'user', text: '[Your active task list was preserved across context compression]\n- task one', row_id: 66 }] as never)[0]
  t('the task-list snapshot becomes a system row', todo?.role === 'system', JSON.stringify(todo))
}
{
  const delegation = toAguiMessages([{ role: 'user', text: DELEGATION, row_id: 67, display_kind: 'async_delegation_complete' }] as never)[0]
  t('delegation completions are system rows with a subagent summary', delegation?.role === 'system' && delegation.summary === 'Subagent task completed', JSON.stringify(delegation))
  const failedDelegation = toAguiMessages([{ role: 'user', text: DELEGATION.replace('Status: completed', 'Status: failed'), row_id: 68, display_kind: 'async_delegation_complete' }] as never)[0]
  t('a failed delegation says so', failedDelegation?.summary === 'Subagent task failed', failedDelegation?.summary)
  const internal = toAguiMessages([{ role: 'user', text: '[Cron job nightly-backup fired]\nBack up the workspace.', row_id: 69, display_kind: 'internal_notification' }] as never)[0]
  t('internal notifications are system rows', internal?.role === 'system' && internal.tone === 'machinery', JSON.stringify(internal))
  const hidden = toAguiMessages([{ role: 'user', text: '[Background process proc_x heartbeat #3 — still running]', row_id: 70, display_kind: 'hidden' }] as never)
  t('hidden rows render nothing at all', hidden.length === 0, JSON.stringify(hidden))
}
{
  // Regression: ordinary user text must stay a user bubble, even text that merely mentions the format.
  const normal = toAguiMessages([
    { role: 'user', text: 'can you check the backup?', row_id: 71 },
    { role: 'user', text: 'what does [IMPORTANT: Background process mean in the logs?', row_id: 72 },
    { role: 'assistant', text: '[IMPORTANT: Background process proc_1 completed normally (exit code 0).] is a notice quoting example', row_id: 73 },
  ] as never)
  t('normal user messages still render as user bubbles', normal.filter(m => m.role === 'user').length === 2, JSON.stringify(normal.map(m => m.role)))
  t('an assistant quoting the prefix stays an assistant row', normal.some(m => m.role === 'assistant'), JSON.stringify(normal.map(m => m.role)))
}
{
  // Details are capped keeping the command head and the diagnostic tail.
  const long = `[IMPORTANT: Background process proc_big exited (exit code 1).\nCommand: big.py\nOutput:\n${'y'.repeat(30_000)}TAIL-DIAGNOSTIC]`
  const row = toAguiMessages([{ role: 'user', text: long, row_id: 74, display_kind: 'process_complete' }] as never)[0]
  t('a huge detail is capped', (row?.detail?.length ?? 0) <= 21_000, String(row?.detail?.length))
  t('the cap keeps the head and the diagnostic tail', !!row?.detail?.startsWith('[IMPORTANT: Background process proc_big') && !!row?.detail?.endsWith('TAIL-DIAGNOSTIC]'), row?.detail?.slice(-40))
}
{
  // Live: an adopted automation turn's message.start paints the same system row as a custom event.
  const events: Array<Record<string, unknown>> = []
  const state = newTurnState(() => 'c1')
  const send = (type: string, payload: Record<string, unknown>) => translateGatewayEvent({ type, payload } as never, state, e => events.push(e as never), { admissionId: 'a' })
  send('message.start', { display_kind: 'async_delegation_complete', display_text: 'Subagent Task Completed: research', text: DELEGATION })
  send('message.delta', { text: 'The research is done.' })
  send('message.complete', {})
  const system = events.filter(e => e.type === 'CUSTOM' && e.name === 'hermes.system').map(e => e.value as { tone: string; summary: string; detail: string })
  t('live: a machinery message.start emits hermes.system', system.length === 1 && system[0].tone === 'machinery' && system[0].summary === 'Subagent Task Completed: research' && system[0].detail === DELEGATION, JSON.stringify(system))
  t('live: the reply still streams as a normal text message', events.some(e => e.type === 'TEXT_MESSAGE_CONTENT' && (e as { delta?: string }).delta === 'The research is done.'))
  const plain: Array<Record<string, unknown>> = []
  const state2 = newTurnState(() => 'c2')
  translateGatewayEvent({ type: 'message.start', payload: {} } as never, state2, e => plain.push(e as never), { admissionId: 'a' })
  t('live: a human turn emits no hermes.system', !plain.some(e => e.type === 'CUSTOM' && e.name === 'hermes.system'), JSON.stringify(plain.map(e => e.type)))
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
