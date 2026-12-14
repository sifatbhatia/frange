import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { retriableOpen, watchConversation } from './reopen.js'
import type { OpenedThread } from '../data/index.js'

const healthy: OpenedThread = { threadId: 't1', sessionId: 's1', messages: [], running: false }
const cache: OpenedThread = { threadId: undefined as never, messages: [{ role: 'user', text: 'hi' } as never], running: false, offlineFallback: true }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('watchConversation', () => {
  it('serves the cache once, then delivers the healthy open when the gateway returns', async () => {
    const reads = [Promise.resolve(cache), Promise.resolve(cache), Promise.resolve(healthy)]
    const load = vi.fn(() => reads.shift() ?? Promise.resolve(healthy))
    const ready = vi.fn(), cached = vi.fn(), failed = vi.fn()
    watchConversation(load, ready, cached, failed)
    await vi.advanceTimersByTimeAsync(0)
    expect(cached).toHaveBeenCalledTimes(1)
    expect(ready).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    // The second fallback must not re-render the cache.
    expect(cached).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(ready).toHaveBeenCalledWith(healthy)
    expect(failed).not.toHaveBeenCalled()
    // Ready ends the watch: no further loads.
    const count = load.mock.calls.length
    await vi.advanceTimersByTimeAsync(20000)
    expect(load.mock.calls.length).toBe(count)
  })

  it('retries a transient 502 and succeeds', async () => {
    const bad = Object.assign(new Error('bad gateway'), { status: 502 })
    let first = true
    const load = vi.fn(() => {
      if (first) { first = false; return Promise.reject(bad) }
      return Promise.resolve(healthy)
    })
    const ready = vi.fn(), cached = vi.fn(), failed = vi.fn()
    watchConversation(load, ready, cached, failed)
    await vi.advanceTimersByTimeAsync(0)
    expect(ready).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(ready).toHaveBeenCalledWith(healthy)
  })

  it('fails immediately on a permanent 401 without retrying', async () => {
    const denied = Object.assign(new Error('unauthorized'), { status: 401 })
    const load = vi.fn(() => Promise.reject(denied))
    const ready = vi.fn(), cached = vi.fn(), failed = vi.fn()
    watchConversation(load, ready, cached, failed)
    await vi.advanceTimersByTimeAsync(0)
    expect(failed).toHaveBeenCalledWith(denied)
    await vi.advanceTimersByTimeAsync(30000)
    expect(load).toHaveBeenCalledTimes(1)
    expect(ready).not.toHaveBeenCalled()
  })

  it('fails a malformed non-fallback response without retrying', async () => {
    const load = vi.fn(() => Promise.resolve({ threadId: '', messages: [] } as OpenedThread))
    const ready = vi.fn(), cached = vi.fn(), failed = vi.fn()
    watchConversation(load, ready, cached, failed)
    await vi.advanceTimersByTimeAsync(0)
    expect(failed).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30000)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('cleanup guards an in-flight response', async () => {
    let resolveLoad!: (open: OpenedThread) => void
    const load = vi.fn(() => new Promise<OpenedThread>(resolve => { resolveLoad = resolve }))
    const ready = vi.fn(), cached = vi.fn(), failed = vi.fn()
    const stop = watchConversation(load, ready, cached, failed)
    stop()
    resolveLoad(healthy)
    await vi.advanceTimersByTimeAsync(0)
    expect(ready).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
  })

  it('cleanup cancels a pending retry timer', async () => {
    const load = vi.fn(() => Promise.resolve(cache))
    const ready = vi.fn(), cached = vi.fn(), failed = vi.fn()
    const stop = watchConversation(load, ready, cached, failed)
    await vi.advanceTimersByTimeAsync(0)
    expect(load).toHaveBeenCalledTimes(1)
    stop()
    await vi.advanceTimersByTimeAsync(30000)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('never invokes cached for a fallback without a messages array', async () => {
    const bare = { threadId: undefined, running: false, offlineFallback: true } as unknown as OpenedThread
    const load = vi.fn(() => Promise.resolve(bare))
    const ready = vi.fn(), cached = vi.fn(), failed = vi.fn()
    watchConversation(load, ready, cached, failed)
    await vi.advanceTimersByTimeAsync(0)
    expect(cached).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
  })
})

describe('retriableOpen', () => {
  it('retries transport loss and gateway statuses only', () => {
    expect(retriableOpen(new Error('socket lost'))).toBe(true)
    expect(retriableOpen(Object.assign(new Error('x'), { status: 408 }))).toBe(true)
    expect(retriableOpen(Object.assign(new Error('x'), { status: 429 }))).toBe(true)
    expect(retriableOpen(Object.assign(new Error('x'), { status: 500 }))).toBe(true)
    expect(retriableOpen(Object.assign(new Error('x'), { status: 401 }))).toBe(false)
    expect(retriableOpen(Object.assign(new Error('x'), { status: 403 }))).toBe(false)
    expect(retriableOpen(Object.assign(new Error('x'), { status: 404 }))).toBe(false)
  })
})

describe('retrying callback', () => {
  it('fires once per transient failure with no duplicate retry chains', async () => {
    const bad = Object.assign(new Error('lost'), {})
    let failures = 2
    const load = vi.fn(() => failures-- > 0 ? Promise.reject(bad) : Promise.resolve(healthy))
    const ready = vi.fn(), cached = vi.fn(), failed = vi.fn(), retrying = vi.fn()
    watchConversation(load, ready, cached, failed, retrying)
    await vi.advanceTimersByTimeAsync(0)
    expect(retrying).toHaveBeenCalledTimes(1)
    expect(retrying).toHaveBeenCalledWith(bad)
    await vi.advanceTimersByTimeAsync(1000)
    expect(retrying).toHaveBeenCalledTimes(2)
    expect(load).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(ready).toHaveBeenCalledWith(healthy)
    // Exactly one chain: the two retries plus the successful read, never parallel attempts.
    expect(load).toHaveBeenCalledTimes(3)
    expect(failed).not.toHaveBeenCalled()
  })
})
