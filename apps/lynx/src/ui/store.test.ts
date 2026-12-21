import { describe, expect, it, vi } from 'vitest'
import { chatReducer, historyToSegments, initialChatState, syncPrompts, transcriptRows } from './store.js'
import { activityLabel, recentSessions, sessionRange } from './recency.js'

describe('sidebar refresh', () => {
  it('follows new cursors when a recent conversation shifts the page boundary', async () => {
    const sessions = vi.fn()
      .mockResolvedValueOnce({ sessions: [{ id: 'new' }, { id: 'a' }], next_cursor: 'shifted' })
      .mockResolvedValueOnce({ sessions: [{ id: 'a' }, { id: 'b' }], next_cursor: 'older' })
    const page = await sessionRange({ sessions }, 2, '', () => true)
    expect(sessions).toHaveBeenLastCalledWith(50, 'shifted', undefined)
    expect(page?.sessions.map(item => item.id)).toEqual(['new', 'a', 'b'])
    expect(page?.cursor).toBe('older')
  })
  it('abandons the remaining pages when the search changes', async () => {
    const sessions = vi.fn().mockResolvedValue({ sessions: [{ id: 'a' }], next_cursor: 'older' })
    await expect(sessionRange({ sessions }, 2, 'previous', () => false)).resolves.toBeUndefined()
    expect(sessions).toHaveBeenCalledTimes(1)
  })
})

describe('historyToSegments', () => {
  it('compares epoch seconds with milliseconds and shows elapsed time since the latest message', () => {
    const now = new Date(2026, 11, 13, 14, 30).getTime()
    expect(activityLabel({ id: 'a', started_at: now - 86400000, last_active_at: now / 1000 - 180 }, now)).toBe('3m')
    expect(activityLabel({ id: 'a', last_activity_at: now - 86400000 }, now)).toBe('Yesterday')
  })
  it('separates multiple uploaded images from the caption and preserves media-only rows', () => {
    const photos = '![](frange-media:aaa?n=a.jpg&t=image/jpeg&s=234)\n![b.jpg](frange-media:bbb)'
    const rows = historyToSegments([{ role: 'user', content: `better :)\n${photos}\n${photos}` },
      { role: 'user', content: photos, reactions: [{ emoji: '👍' }] }])
    expect(rows).toMatchObject([{ text: 'better :)', media: photos }, { text: '', media: photos, reactions: ['👍'] }])
  })
  it('replaces card snapshots by id while keeping surrounding replies in order', () => {
    const building = chatReducer(initialChatState, { type: 'card', id: 'card', content: { status: 'building' } })
    const reply = chatReducer(building, { type: 'append', segment: { kind: 'message', role: 'assistant', text: 'Done', id: 'reply' } })
    const content = { status: 'ready', html: '<p>Test</p>' }
    const ready = chatReducer(reply, { type: 'card', id: 'card', content })
    expect(ready.segments).toEqual(historyToSegments([
      { id: 'card', role: 'activity', activityType: 'open-generative-ui', activityContent: content },
      { id: 'reply', role: 'assistant', content: 'Done' },
    ]))
  })
  it('targets reactions by stored row, ignores absent older rows and clears live reactions', () => {
    const segments = historyToSegments([{ id: 'h-8', role: 'user', content: 'old' }])
    const sent = chatReducer({ ...initialChatState, segments }, { type: 'send', text: 'live' })
    const value = { rowId: 10, reactions: [{ emoji: '👍' }] }
    const reacted = chatReducer(sent, { type: 'reaction', value })
    expect(reacted.segments[1]).toMatchObject({ reactions: ['👍'] })
    expect(chatReducer(reacted, { type: 'reaction', value: { ...value, rowId: 7 } })).toBe(reacted)
    expect(chatReducer(reacted, { type: 'reaction', value: { rowId: 10, reactions: [] } }).segments[1]).toMatchObject({ reactions: [] })
  })
  it('promotes a sent thread over stale pages but lets later remote activity win', () => {
    const recent = [{ id: 'old', last_active_at: 1700000002000 }]
    const stale = [{ id: 'other', last_active_at: 1700000001 }, { id: 'old', last_active_at: 1700000000 }]
    expect(recentSessions(stale, recent).map(row => row.id)).toEqual(['old', 'other'])
    expect(recentSessions([{ id: 'other', last_activity_at: 1700000003 }], recent)[0].id).toBe('other')
    expect(recentSessions([], recent, 'unrelated')).toEqual([])
  })
  it('groups consecutive work, but never hides a prompt or a reply in a fold', () => {
    const rows = transcriptRows([
      { kind: 'message', role: 'reasoning', id: 'r', text: 'Checking' },
      { kind: 'tool', id: 'a', name: 'read_file', result: '', status: 'complete' },
      { kind: 'tool', id: 'b', name: 'hermes_prompt_approval', prompt: '{}', result: '', status: 'running' },
      { kind: 'message', role: 'assistant', id: 'm', text: 'Ready' },
      { kind: 'tool', id: 'c', name: 'read_file', result: '', status: 'running' },
    ])
    expect(rows.map(row => row.kind)).toEqual(['work', 'tool', 'message', 'work'])
    expect(rows[0]).toMatchObject({ entries: [{ id: 'r' }, { id: 'a' }] })
  })
  it('maps user, assistant and reasoning rows to message segments in order', () => {
    const segments = historyToSegments([
      { id: 'u1', role: 'user', content: 'hello' },
      { id: 'r1', role: 'reasoning', content: 'thinking it over' },
      { id: 'a1', role: 'assistant', content: 'hi there' },
    ])
    expect(segments).toEqual([
      { id: 'u1', kind: 'message', role: 'user', text: 'hello' },
      { id: 'r1', kind: 'message', role: 'reasoning', text: 'thinking it over' },
      { id: 'a1', kind: 'message', role: 'assistant', text: 'hi there' },
    ])
  })

  it('strips the trailing companion-app note from user text', () => {
    const segments = historyToSegments([{ id: 'u1', role: 'user', content: 'real question\n\n[Companion app] Private environment info for you: secret stuff' }])
    expect(segments).toEqual([{ id: 'u1', kind: 'message', role: 'user', text: 'real question' }])
  })

  it('drops a user row that carries only the note', () => {
    expect(historyToSegments([{ id: 'u1', role: 'user', content: '\n\n[Companion app] nothing else' }])).toEqual([])
  })

  it('maps assistant toolCalls to complete tool segments joined with their results', () => {
    const segments = historyToSegments([
      { id: 'a1', role: 'assistant', content: '', toolCalls: [{ id: 'tc1', function: { name: 'terminal', arguments: '{}' } }] },
      { id: 't1', role: 'tool', toolCallId: 'tc1', content: 'total 32' },
    ])
    expect(segments).toEqual([{ id: 'tc1', kind: 'tool', name: 'terminal', result: 'total 32', status: 'complete' }])
  })

  it('uses empty result for pending tool content', () => {
    const segments = historyToSegments([
      { id: 'a1', role: 'assistant', content: '', toolCalls: [{ id: 'tc1', function: { name: 'terminal' } }] },
      { id: 't1', role: 'tool', toolCallId: 'tc1', content: 'partial huge output', contentPending: true },
    ])
    expect(segments).toEqual([{ id: 'tc1', kind: 'tool', name: 'terminal', result: '', status: 'complete', pending: true }])
  })

  it('separates streamed reasoning, notices and tool input from the assistant reply', () => {
    const sent = chatReducer(initialChatState, { type: 'send', text: 'check' })
    const first = chatReducer(sent, { type: 'reasoningDelta', id: 'r', text: 'One' })
    const second = chatReducer(first, { type: 'reasoningDelta', id: 'r', text: ' step' })
    const tool = chatReducer(second, { type: 'tool', id: 't', name: 'read_file' })
    const args = chatReducer(tool, { type: 'toolArgs', id: 't', delta: '{"path":"demo"}' })
    expect(args.segments.slice(1)).toMatchObject([{ role: 'reasoning', text: 'One step' }, { name: 'read_file', args: '{"path":"demo"}' }])
    expect(historyToSegments([{ role: 'system', summary: 'Job finished', detail: 'ok', content: 'private' }]))
      .toEqual([{ id: 'h-0', kind: 'message', role: 'notice', text: 'Job finished', detail: 'ok' }])
  })

  it('keeps the fusion receipt and later assistant content through finish', () => {
    const sent = chatReducer(initialChatState, { type: 'send', text: 'route this' })
    const routed = chatReducer(sent, { type: 'append', segment: { id: 'run-1-fusion', kind: 'message',
      role: 'notice', fusion: true, text: 'Fusion picked · sidekick · deepseek-v4.1-flash', detail: 'detail' } })
    const replied = chatReducer(routed, { type: 'append', segment: { id: 'a-run-1', kind: 'message', role: 'assistant', text: 'done' } })
    const finished = chatReducer(replied, { type: 'finish' })
    const rows = finished.segments.map(s => s.kind === 'message' ? [s.role, s.id] : [s.kind, s.id])
    expect(rows).toContainEqual(['notice', 'run-1-fusion'])
    expect(rows).toContainEqual(['assistant', 'a-run-1'])
    const receipt = finished.segments.find(s => s.id === 'run-1-fusion')
    expect(receipt && receipt.kind === 'message' ? receipt.fusion : undefined).toBe(true)
    expect(finished.running).toBe(false)
  })

  it('keeps an assistant text segment alongside its tool calls', () => {
    const segments = historyToSegments([
      { id: 'a1', role: 'assistant', content: 'let me check', toolCalls: [{ id: 'tc1', function: { name: 'read_file' } }] },
    ])
    expect(segments).toEqual([
      { id: 'a1', kind: 'message', role: 'assistant', text: 'let me check' },
      { id: 'tc1', kind: 'tool', name: 'read_file', result: '', status: 'complete' },
    ])
  })

  it('skips activity and system rows', () => {
    expect(
      historyToSegments([
        { id: 's1', role: 'system', content: 'system note' },
        { id: 'x1', role: 'activity', content: 'card' },
        { id: 'a1', role: 'assistant', content: 'visible' },
      ]),
    ).toEqual([{ id: 'a1', kind: 'message', role: 'assistant', text: 'visible' }])
  })
})

describe('hydrate action', () => {
  it('replaces segments and adopts the running flag', () => {
    const state = chatReducer(
      { ...initialChatState, segments: [{ id: 'u-old', kind: 'message', role: 'user', text: 'stale' }], running: true },
      { type: 'hydrate', segments: [{ id: 'a1', kind: 'message', role: 'assistant', text: 'stored' }], running: false },
    )
    expect(state.segments).toEqual([{ id: 'a1', kind: 'message', role: 'assistant', text: 'stored' }])
    expect(state.running).toBe(false)
  })
  it('can restore a running conversation so the phase loop shows', () => {
    const state = chatReducer(initialChatState, { type: 'hydrate', segments: [], running: true })
    expect(state.running).toBe(true)
  })
})

describe('stop', () => {
  it('ends streaming flags and reasoning and clears the run clock', () => {
    const streaming = chatReducer(initialChatState, { type: 'append', segment: { id: 'a', kind: 'message', role: 'assistant', text: 'part', streaming: true } })
    const running = chatReducer({ ...streaming, running: true, reasoning: true, startedAt: 42 }, { type: 'workLabel', text: 'Thinking' })
    const stopped = chatReducer(running, { type: 'stop' })
    expect(stopped.running).toBe(false)
    expect(stopped.outcome).toBe('stopped')
    expect(stopped.reasoning).toBe(false)
    expect(stopped.workLabel).toBeUndefined()
    expect(stopped.startedAt).toBeNull()
    expect(stopped.segments[0]).toMatchObject({ streaming: false })
  })
})

describe('removeSteer', () => {
  it('removes only the matching user row and preserves every other segment', () => {
    const base = chatReducer(initialChatState, { type: 'send', text: 'first' })
    const noted = chatReducer(base, { type: 'append', segment: { id: 'steer-1', kind: 'message', role: 'user', text: 'note' } })
    const withReply = chatReducer(noted, { type: 'append', segment: { id: 'a-1', kind: 'message', role: 'assistant', text: 'reply' } })
    const removed = chatReducer(withReply, { type: 'removeSteer', id: 'steer-1' })
    expect(removed.segments.map(s => s.id)).toEqual(withReply.segments.filter(s => s.id !== 'steer-1').map(s => s.id))
    // A matching id on a non-user row is never touched.
    const assistantOnly = chatReducer(initialChatState, { type: 'append', segment: { id: 'steer-1', kind: 'message', role: 'assistant', text: 'not a note' } })
    expect(chatReducer(assistantOnly, { type: 'removeSteer', id: 'steer-1' }).segments).toHaveLength(1)
    expect(chatReducer(withReply, { type: 'removeSteer', id: 'missing' })).toBe(withReply)
  })
})

describe('browser live segments', () => {
  it('upserts a live browser card by role and id so settled replaces live', () => {
    const live = chatReducer(initialChatState, { type: 'card', id: 'b1', variant: 'browser', content: { active: true, url: 'https://x' } })
    const settled = chatReducer(live, { type: 'card', id: 'b1', variant: 'browser', content: { active: false, success: true } })
    expect(settled.segments).toHaveLength(1)
    expect(settled.segments[0]).toMatchObject({ role: 'browser', id: 'b1' })
    expect(JSON.parse(settled.segments[0].kind === 'message' ? settled.segments[0].text : '')).toMatchObject({ active: false, success: true })
  })
  it('does not let a browser card overwrite a generic card with the same id', () => {
    const card = chatReducer(initialChatState, { type: 'card', id: 'same', content: { status: 'ready' } })
    const both = chatReducer(card, { type: 'card', id: 'same', variant: 'browser', content: { active: true } })
    expect(both.segments.map(s => s.kind === 'message' ? s.role : s.kind)).toEqual(['card', 'browser'])
  })
  it('reads hermes-browser-live history while keeping generic activity cards intact', () => {
    const segments = historyToSegments([
      { role: 'activity', activityType: 'hermes-browser-live', activityContent: { active: false, success: true }, id: 'hb' },
      { role: 'activity', activityType: 'open-generative-ui', activityContent: { status: 'ready' }, id: 'gen' },
    ])
    expect(segments).toMatchObject([{ id: 'hb', role: 'browser' }, { id: 'gen', role: 'card' }])
  })
})

describe('syncPrompts', () => {
  const snap = {
    kind: 'approval' as const, prompt_id: 'p1', execution_generation: 7,
    choices: ['once', 'deny'], question: 'Run ls?',
  }

  it('legacy absent prompts leave the array identical', () => {
    const segments = [{ id: 't1', kind: 'tool' as const, name: 'terminal', result: '', status: 'running' as const }]
    expect(syncPrompts(segments, undefined)).toBe(segments)
  })

  it('maps a pending snapshot into one actionable canonical row', () => {
    const out = syncPrompts([], [snap])
    expect(out).toHaveLength(1)
    const row = out[0]
    expect(row).toMatchObject({ id: 'canonical-p1', kind: 'tool', name: 'hermes_prompt_approval', status: 'running', result: '' })
    const payload = JSON.parse(row.kind === 'tool' ? row.prompt ?? '{}' : '{}')
    expect(payload).toMatchObject({ promptId: 'p1', canonical: true, execution_generation: 7, choices: ['once', 'deny'] })
  })

  it('dedupes repeated snapshots and never duplicates rows', () => {
    const once = syncPrompts([], [snap, { ...snap }])
    expect(once).toHaveLength(1)
    const twice = syncPrompts(once, [snap])
    expect(twice.filter(s => s.id === 'canonical-p1')).toHaveLength(1)
    expect(twice).toBe(once)
  })

  it('reconciles a streamed approval across recovery without a second action or a stale decision', () => {
    const streamed = syncPrompts([], [snap]).map(row => ({ ...row, id: 'run-1-tool-' + row.id }))
    expect(syncPrompts(streamed, [snap])).toBe(streamed)
    expect(syncPrompts(streamed, [])).toHaveLength(0)
    const settled = chatReducer({ ...initialChatState, segments: streamed },
      { type: 'toolResult', id: streamed[0].id, result: 'answered' })
    expect(syncPrompts(settled.segments, [snap])).toBe(settled.segments)
    const next = syncPrompts(settled.segments, [{ ...snap, execution_generation: 8 }])
    expect(next).toMatchObject([{ status: 'running', prompt: expect.stringContaining('"execution_generation":8') }])
  })

  it('drops pending rows once settled server-side but keeps locally answered ones settled', () => {
    const pending = syncPrompts([], [snap])
    const gone = syncPrompts(pending, [])
    expect(gone).toHaveLength(0)
    // Locally answered: still lagging in the snapshot — never resurrected as actionable.
    const answered = chatReducer({ ...initialChatState, segments: pending }, { type: 'toolResult', id: 'canonical-p1', result: 'answered' })
    const lagged = syncPrompts(answered.segments, [snap])
    expect(lagged[0]).toMatchObject({ status: 'complete', result: 'answered' })
    // And once the snapshot catches up the settled row is kept, not duplicated.
    const settled = syncPrompts(lagged, [])
    expect(settled.filter(s => s.id === 'canonical-p1')).toHaveLength(1)
    expect(settled[0]).toMatchObject({ status: 'complete' })
  })

  it('never removes unrelated tool rows', () => {
    const unrelated = { id: 'tc-1', kind: 'tool' as const, name: 'terminal', result: '', status: 'running' as const }
    const out = syncPrompts([unrelated], [])
    expect(out).toEqual([unrelated])
  })

  it('reducer applies the sync without touching other state', () => {
    const state = { ...initialChatState, running: true }
    const out = chatReducer(state, { type: 'syncPrompts', prompts: [snap] })
    expect(out.running).toBe(true)
    expect(out.segments).toHaveLength(1)
    expect(chatReducer(out, { type: 'syncPrompts', prompts: [snap] })).toBe(out)
  })
})
describe('browser card identity', () => {
  const snapshot = { sessionId: 'sess-1', active: false, url: 'https://example.test', title: 'Example' }

  it('returns the identical state for an unchanged settled browser snapshot', () => {
    const first = chatReducer(initialChatState, { type: 'card', id: 'live', variant: 'browser', content: snapshot })
    const again = chatReducer(first, { type: 'card', id: 'live', variant: 'browser', content: snapshot })
    expect(again).toBe(first)
  })

  it('still settles reasoning on a duplicate frame and never suppresses real changes', () => {
    const first = chatReducer(initialChatState, { type: 'card', id: 'live', variant: 'browser', content: snapshot })
    const thinking = { ...first, reasoning: true }
    const settled = chatReducer(thinking, { type: 'card', id: 'live', variant: 'browser', content: snapshot })
    expect(settled).not.toBe(thinking)
    expect(settled.reasoning).toBe(false)
    expect(settled.segments).toEqual(first.segments)
    const moved = chatReducer(first, { type: 'card', id: 'live', variant: 'browser', content: { ...snapshot, url: 'https://elsewhere.test' } })
    expect(moved).not.toBe(first)
    expect(moved.segments).not.toBe(first.segments)
  })
})
