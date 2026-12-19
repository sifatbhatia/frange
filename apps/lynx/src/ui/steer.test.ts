import { afterEach, describe, expect, it, vi } from 'vitest'
import { interruptAndWait, queueSteer } from './steer.js'

const client = (overrides: Record<string, unknown> = {}) => ({
  steer: vi.fn(),
  interrupt: vi.fn().mockResolvedValue({ ok: true }),
  openThread: vi.fn().mockResolvedValue({ threadId: 't', running: false }),
  ...overrides,
})

describe('queueSteer', () => {
  it('resolves only on an explicit queued ack', async () => {
    const c = client({ steer: vi.fn().mockResolvedValue({ status: 'queued' }) })
    await expect(queueSteer(c, 't', 'note')).resolves.toBeUndefined()
    expect(c.steer).toHaveBeenCalledWith('t', 'note')
  })
  it('throws the bridge reason when the turn rejects the note', async () => {
    const c = client({ steer: vi.fn().mockResolvedValue({ status: 'rejected', reason: 'Turn is finishing.' }) })
    await expect(queueSteer(c, 't', 'note')).rejects.toThrow('Turn is finishing.')
  })
  it('throws a useful fallback when the rejection carries no reason', async () => {
    const c = client({ steer: vi.fn().mockResolvedValue({}) })
    await expect(queueSteer(c, 't', 'note')).rejects.toThrow('This turn cannot take a note')
  })
})

describe('cached status', () => {
  it('never authorizes a redirect from a cached offlineFallback stop', async () => {
    vi.useFakeTimers()
    try {
      const client = {
        interrupt: vi.fn().mockResolvedValue({ ok: true }),
        openThread: vi.fn().mockResolvedValue({ threadId: 't', running: false, offlineFallback: true }),
      }
      const outcome = interruptAndWait(client, 't', () => true)
      const assertion = expect(outcome).rejects.toThrow(/stop in time/)
      await vi.advanceTimersByTimeAsync(20000)
      await assertion
      expect(client.interrupt).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('interruptAndWait', () => {
  afterEach(() => vi.useRealTimers())

  it('interrupts exactly once and returns true on an immediate stop', async () => {
    const c = client()
    expect(await interruptAndWait(c, 't', () => true)).toBe(true)
    expect(c.interrupt).toHaveBeenCalledTimes(1)
    expect(c.interrupt).toHaveBeenCalledWith('t')
    expect(c.openThread).toHaveBeenCalledWith('t', { statusOnly: true })
  })
  it('throws when the interrupt is not acked', async () => {
    const c = client({ interrupt: vi.fn().mockResolvedValue({ ok: false }) })
    await expect(interruptAndWait(c, 't', () => true)).rejects.toThrow('did not confirm')
    expect(c.openThread).not.toHaveBeenCalled()
  })
  it('retries a transient read after Stop without sending a second interrupt', async () => {
    vi.useFakeTimers()
    const c = client()
    c.openThread.mockRejectedValueOnce({ status: 502 })
    const stopped = interruptAndWait(c, 't', () => true)
    await vi.advanceTimersByTimeAsync(200)
    await expect(stopped).resolves.toBe(true)
    expect(c.interrupt).toHaveBeenCalledTimes(1)
    expect(c.openThread).toHaveBeenCalledTimes(2)
  })
  it('waits out a delayed stop with bounded polling', async () => {
    vi.useFakeTimers()
    let running = true
    const c = client({ openThread: vi.fn().mockImplementation(async () => ({ threadId: 't', running })) })
    const pending = interruptAndWait(c, 't', () => true)
    await vi.advanceTimersByTimeAsync(400)
    expect(c.openThread).toHaveBeenCalledTimes(3) // immediate + two spaced checks
    running = false
    await vi.advanceTimersByTimeAsync(200)
    await expect(pending).resolves.toBe(true)
  })
  it('returns false without resubmitting when the conversation goes stale mid-wait', async () => {
    vi.useFakeTimers()
    let live = true
    const c = client({ openThread: vi.fn().mockResolvedValue({ running: true }) })
    const pending = interruptAndWait(c, 't', () => live)
    await vi.advanceTimersByTimeAsync(200)
    live = false
    await vi.advanceTimersByTimeAsync(200)
    await expect(pending).resolves.toBe(false)
    expect(c.interrupt).toHaveBeenCalledTimes(1)
  })
  it('ignores a stopped status for a different conversation', async () => {
    vi.useFakeTimers()
    const c = client()
    c.openThread.mockResolvedValueOnce({ threadId: 'other', running: false })
    const pending = interruptAndWait(c, 't', () => true)
    await vi.advanceTimersByTimeAsync(200)
    expect(await pending).toBe(true)
    expect(c.openThread).toHaveBeenCalledTimes(2)
    expect(c.interrupt).toHaveBeenCalledTimes(1)
  })
  it('throws a useful error after the bounded attempts are exhausted', async () => {
    vi.useFakeTimers()
    const c = client({ openThread: vi.fn().mockResolvedValue({ running: true }) })
    const pending = interruptAndWait(c, 't', () => true)
    const assertion = expect(pending).rejects.toThrow('did not stop in time')
    await vi.advanceTimersByTimeAsync(200 * 15)
    await assertion
    expect(c.openThread).toHaveBeenCalledTimes(15)
  })
})
