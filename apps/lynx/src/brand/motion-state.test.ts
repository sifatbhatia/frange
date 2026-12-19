import { describe, expect, it } from 'vitest'
import { agentPhase, brandDateLabel, shouldShowConversationLoader, statusSlots } from './motion-state.js'
import { chatReducer, initialChatState } from '../ui/store.js'
import { phaseMotion } from './motion.generated.js'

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

describe('v4 phases', () => {
  const sent = chatReducer(initialChatState, { type: 'send', text: 'hello' })
  it('reserves the reply position for live reasoning and tool work only', () => {
    const thinking = chatReducer(sent, { type: 'reasoning', active: true })
    const tool = chatReducer(thinking, { type: 'tool', name: 'read', id: 'tool' })
    expect(statusSlots('connected', sent)).toEqual({ header: 'working', transcript: null })
    expect(statusSlots('connected', thinking)).toEqual({ header: 'connected', transcript: 'working' })
    expect(statusSlots('connected', tool)).toEqual({ header: 'connected', transcript: 'tool' })
    expect(statusSlots('reconnecting', thinking)).toEqual({ header: 'reconnecting', transcript: null })
    expect(statusSlots('connected', chatReducer(tool, { type: 'finish' }))).toEqual({ header: 'complete', transcript: null })
  })
  it('does not replay completion for idle or restored history', () => {
    expect(agentPhase(initialChatState)).toBeNull()
    expect(agentPhase(sent)).toBe('working')
    const reply = chatReducer(sent, { type: 'append', segment: { id: 'a', kind: 'message', role: 'assistant', text: 'hi', streaming: true } })
    expect(agentPhase(reply)).toBe('streaming')
    const done = chatReducer(reply, { type: 'finish' })
    expect(agentPhase(done)).toBe('complete')
    expect(agentPhase(chatReducer(done, { type: 'hydrate', segments: done.segments, running: false }))).toBeNull()
  })
  it.each([['hermes_prompt_approval', 'approval'], ['hermes_prompt_clarify', 'question']])('prioritizes %s over parallel tools', (name, expected) => {
    const tool = chatReducer(sent, { type: 'tool', id: 't', name: 'read' })
    const prompt = chatReducer(tool, { type: 'tool', id: 'p', name })
    expect(agentPhase(prompt)).toBe(expected)
    const answered = chatReducer(prompt, { type: 'toolResult', id: 'p', result: 'yes' })
    expect(agentPhase(answered)).toBe('tool')
    expect(agentPhase(chatReducer(answered, { type: 'toolResult', id: 't', result: 'ok' }))).toBe('working')
  })
  it('does not overwrite a stop or failure with a late finish', () => {
    const stopped = chatReducer(sent, { type: 'stop' })
    const failed = chatReducer(sent, { type: 'error', text: 'failed' })
    expect(agentPhase(chatReducer(stopped, { type: 'finish' }))).toBe('stopped')
    expect(agentPhase(chatReducer(failed, { type: 'finish' }))).toBe('error')
  })
  it('keeps the supplied durations and geometry', () => {
    expect(Object.values(phaseMotion).map(m => m.durationMs)).toEqual([1840,1640,2080,2240,2800,1920,1960,2280,2040,1760,1920,2040])
    const paths = (motion: typeof phaseMotion.working) => motion.arcs.map(a => a.svg.match(/ d="([^"]+)"/)?.[1])
    for (const motion of Object.values(phaseMotion)) expect(paths(motion)).toEqual(paths(phaseMotion.working))
  })
})

describe('brandDateLabel', () => {
  it('formats lowercase brand dates without Intl', () => {
    expect(brandDateLabel(new Date(2026, 11, 13))).toBe('sunday, 13 december')
    expect(brandDateLabel(new Date(2026, 0, 5))).toBe('monday, 5 january')
  })
})
