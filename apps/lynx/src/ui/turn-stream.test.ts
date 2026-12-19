import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatReducer, initialChatState, type ChatAction } from './store.js'
import { turnStream } from './turn-stream.js'

function conversation() {
  let state = chatReducer(initialChatState, { type: 'send', text: 'Review' })
  const dispatch = vi.fn((action: ChatAction) => { state = chatReducer(state, action) })
  return { ...turnStream('run', dispatch), dispatch, state: () => state }
}

describe('mobile and web reply stream', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  it('paints the first token immediately and coalesces bursts without losing text', async () => {
    const chat = conversation()
    chat.write('delta', { delta: 'Start' })
    for (let i = 0; i < 100; i++) chat.write('delta', { delta: '.' })
    expect(chat.state().segments[1]).toMatchObject({ text: 'Start', streaming: true })
    await vi.advanceTimersByTimeAsync(35)
    expect(chat.dispatch).toHaveBeenCalledTimes(2)
    expect(chat.state().segments[1]).toMatchObject({ text: 'Start' + '.'.repeat(100) })
  })
  it('preserves ordering across reasoning, a tool, and changing or reused wire IDs', () => {
    const chat = conversation()
    chat.write('reasoningDelta', { delta: 'Checking' })
    chat.write('delta', { messageId: 'm1', delta: 'Before' })
    chat.write('delta', { messageId: 'm1', delta: ' lookup' })
    chat.end()
    chat.dispatch({ type: 'tool', id: 't', name: 'lookup' })
    chat.write('delta', { messageId: 'm1', delta: 'Result' })
    chat.write('delta', { messageId: 'm2', delta: 'Next' })
    chat.write('reasoningDelta', { delta: 'Second thought' })
    chat.end()
    const rows = chat.state().segments
    expect(rows.map(row => row.kind === 'message' ? row.text : row.name))
      .toEqual(['Review', 'Checking', 'Before lookup', 'lookup', 'Result', 'Next', 'Second thought'])
    expect(new Set(rows.map(row => row.id)).size).toBe(rows.length)
  })
  it('discards pending chunks on navigation instead of writing to the next thread', async () => {
    const chat = conversation()
    chat.write('delta', { delta: 'First' })
    chat.write('delta', { delta: ' stale' })
    chat.cancel()
    chat.dispatch({ type: 'hydrate', running: true, segments: [] })
    await vi.runAllTimersAsync()
    expect(chat.state().segments).toEqual([])
  })
  it('continues the same reasoning row when a steer lands between chunks', () => {
    const chat = conversation()
    chat.write('reasoningDelta', { delta: 'Looking' })
    chat.dispatch({ type: 'append', segment: { kind: 'message', role: 'user', id: 'steer', text: 'Also check tests' } })
    chat.write('reasoningDelta', { delta: ' at tests' })
    chat.end()
    expect(chat.state().segments.slice(1)).toMatchObject([
      { role: 'reasoning', text: 'Looking at tests' }, { role: 'user', text: 'Also check tests' },
    ])
  })
  it.each(['error', 'stop', 'finish'] as const)('keeps partial text but retires the old activity on %s', type => {
    const chat = conversation()
    chat.dispatch({ type: 'tool', id: 'ask', name: 'hermes_prompt_approval' })
    chat.dispatch({ type: 'card', id: 'c', content: { status: 'building' } })
    chat.dispatch({ type: 'card', id: 'b', variant: 'browser', content: { active: true } })
    chat.write('delta', { delta: 'A' })
    chat.write('delta', { delta: 'B' })
    chat.end()
    chat.dispatch(type === 'error' ? { type, text: 'Failed' } : { type })
    expect(chat.state()).toMatchObject({ running: false, reasoning: false, startedAt: null })
    chat.dispatch({ type: 'send', text: 'Next' })
    expect(chat.state().segments.slice(1, 5)).toMatchObject([
      { status: 'interrupted' }, { role: 'notice' }, { text: '{"active":false}' }, { text: 'AB', streaming: false },
    ])
  })
})
