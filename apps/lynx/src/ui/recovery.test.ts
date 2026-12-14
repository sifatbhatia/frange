import { describe, expect, it } from 'vitest'
import { runStreamOutcome } from './recovery.js'

describe('runStreamOutcome', () => {
  it('recovers a premature EOF after the run was accepted', () => {
    expect(runStreamOutcome(true, null)).toBe('recover')
  })
  it('recovers a transport error after the run was accepted', () => {
    expect(runStreamOutcome(true, new Error('network error'))).toBe('recover')
  })
  it('keeps a rejected send terminal before acceptance', () => {
    expect(runStreamOutcome(false, new Error('network error'))).toBe('fail')
    expect(runStreamOutcome(false, null)).toBe('fail')
  })
  it('keeps HTTP failures terminal even after acceptance', () => {
    expect(runStreamOutcome(true, Object.assign(new Error('bad'), { status: 500 }))).toBe('fail')
    expect(runStreamOutcome(false, Object.assign(new Error('bad'), { status: 401 }))).toBe('fail')
  })
})
