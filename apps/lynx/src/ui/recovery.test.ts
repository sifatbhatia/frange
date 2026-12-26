import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runStreamOutcome, watchTurn } from './recovery.js'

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

describe('watchTurn', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  const watch = () => ({ threadId: 't', recovering: true, current: () => true, prompts: vi.fn(), ready: vi.fn(), failed: vi.fn() })
  const finished = { threadId: 't', running: false, messages: [{ role: 'assistant', content: 'Complete' }] }
  it('keeps the partial reply during a live run and ignores stale, cached and empty readbacks', async () => {
    const callbacks = watch()
    const openThread = vi.fn()
      .mockResolvedValueOnce({ threadId: 'wrong', running: false, prompts: [] })
      .mockResolvedValueOnce({ threadId: 't', running: true, prompts: [] })
      .mockResolvedValueOnce({ threadId: 't', running: false })
      .mockResolvedValueOnce({ ...finished, offlineFallback: true })
      .mockResolvedValueOnce({ threadId: 't', running: false })
      .mockResolvedValueOnce({ ...finished, messages: [] })
      .mockResolvedValueOnce({ threadId: 't', running: false })
      .mockResolvedValueOnce(finished)
    watchTurn({ openThread, openBot: vi.fn() }, callbacks)
    await vi.advanceTimersByTimeAsync(3000)
    expect(callbacks.prompts).toHaveBeenCalledTimes(1)
    expect(openThread.mock.calls).toEqual([['t', { statusOnly: true }], ['t', { statusOnly: true }]])
    await vi.runAllTimersAsync()
    expect(callbacks.ready).toHaveBeenCalledExactlyOnceWith(finished)
    expect(callbacks.failed).not.toHaveBeenCalled()
  })
  it('checks the accepted turn before reading finished history', async () => {
    const callbacks = { ...watch(), admissionId: 'a' }
    const openThread = vi.fn()
      .mockResolvedValueOnce({ ...finished, admissionId: 'different' })
      .mockResolvedValueOnce({ threadId: 't', admissionId: 'a', running: true })
      .mockResolvedValueOnce({ threadId: 't', admissionId: 'a', running: false })
      .mockResolvedValueOnce(finished)
    watchTurn({ openThread, openBot: vi.fn() }, callbacks)
    await vi.runAllTimersAsync()
    expect(openThread.mock.calls.slice(0, 3)).toEqual(Array(3).fill(['t', { statusOnly: true, admissionId: 'a' }]))
    expect(callbacks.ready).toHaveBeenCalledExactlyOnceWith(finished)
  })

  it('drops a slow bot history response when navigation detaches the watch', async () => {
    const callbacks = watch()
    let resolve!: (value: typeof finished) => void
    const openBot = vi.fn().mockResolvedValueOnce({ threadId: 't', running: false })
      .mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const stop = watchTurn({ openBot, openThread: vi.fn() }, { ...callbacks, profile: 'researcher' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(openBot).toHaveBeenLastCalledWith('researcher', { lazyTools: true })
    stop()
    resolve(finished)
    await vi.runAllTimersAsync()
    expect(callbacks.ready).not.toHaveBeenCalled()
    expect(callbacks.failed).not.toHaveBeenCalled()
  })
  it('stops on an authorization error rather than polling indefinitely', async () => {
    const callbacks = watch()
    const openThread = vi.fn().mockRejectedValue({ status: 401 })
    watchTurn({ openBot: vi.fn(), openThread }, callbacks)
    await vi.runAllTimersAsync()
    expect(callbacks.failed).toHaveBeenCalledTimes(1)
    expect(openThread).toHaveBeenCalledTimes(1)
  })
})
