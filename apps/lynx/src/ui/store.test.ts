import { describe, expect, it } from 'vitest'
import { chatReducer, historyToSegments, initialChatState } from './store.js'

describe('historyToSegments', () => {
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
    expect(segments).toEqual([{ id: 'tc1', kind: 'tool', name: 'terminal', result: '', status: 'complete' }])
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
