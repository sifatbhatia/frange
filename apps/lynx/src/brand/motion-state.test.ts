import { describe, expect, it } from 'vitest'
import { brandDateLabel, shouldShowConversationLoader, showPhaseLoop } from './motion-state.js'
import type { ChatState } from '../ui/store.js'

const base: ChatState = { segments: [], running: false, startedAt: null, error: null }

describe('shouldShowConversationLoader', () => {
  it('stays hidden before the delay and shows after it', () => {
    expect(shouldShowConversationLoader(1000, 1100)).toBe(false)
    expect(shouldShowConversationLoader(1000, 1249)).toBe(false)
    expect(shouldShowConversationLoader(1000, 1250)).toBe(true)
  })
  it('never shows when inactive, however much time passes', () => {
    expect(shouldShowConversationLoader(null, 99999)).toBe(false)
  })
})

describe('showPhaseLoop', () => {
  it('shows while running with no streaming text and no pending approval', () => {
    expect(showPhaseLoop({ ...base, running: true })).toBe(true)
    expect(
      showPhaseLoop({
        ...base,
        running: true,
        segments: [{ id: 't', kind: 'tool', name: 'terminal', result: '', status: 'running' }],
      }),
    ).toBe(true)
  })
  it('never shows when idle or after an error stopped the run', () => {
    expect(showPhaseLoop(base)).toBe(false)
    expect(showPhaseLoop({ ...base, running: false, error: 'failed' })).toBe(false)
  })
  it('hands off while assistant or reasoning text streams, and returns when a tool follows', () => {
    const streaming = { ...base, running: true, segments: [{ id: 'a', kind: 'message', role: 'assistant', text: 'hi', streaming: true } as const] }
    expect(showPhaseLoop(streaming)).toBe(false)
    const toolAfter = { ...streaming, segments: [...streaming.segments, { id: 't', kind: 'tool', name: 'terminal', result: '', status: 'running' } as const] }
    expect(showPhaseLoop(toolAfter)).toBe(true)
    const reasoning = { ...base, running: true, segments: [{ id: 'r', kind: 'message', role: 'reasoning', text: '…', streaming: true } as const] }
    expect(showPhaseLoop(reasoning)).toBe(false)
  })
  it('hands off while an approval prompt is pending anywhere in the transcript', () => {
    expect(
      showPhaseLoop({
        ...base,
        running: true,
        segments: [{ id: 'p', kind: 'tool', name: 'approval', result: '', status: 'running', prompt: true }],
      }),
    ).toBe(false)
    // a answered (complete) prompt does not block the pulse
    expect(
      showPhaseLoop({
        ...base,
        running: true,
        segments: [{ id: 'p', kind: 'tool', name: 'approval', result: 'yes', status: 'complete', prompt: true }],
      }),
    ).toBe(true)
  })
  it('does not hand off for finished (non-streaming) trailing text', () => {
    expect(
      showPhaseLoop({ ...base, running: true, segments: [{ id: 'a', kind: 'message', role: 'assistant', text: 'done', streaming: false }] }),
    ).toBe(true)
  })
})

describe('brandDateLabel', () => {
  it('formats lowercase brand dates without Intl', () => {
    expect(brandDateLabel(new Date(2026, 11, 13))).toBe('sunday, 13 december')
    expect(brandDateLabel(new Date(2026, 0, 5))).toBe('monday, 5 january')
  })
})
