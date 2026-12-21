import { afterEach, describe, expect, it, vi } from 'vitest'
import { elapsedLabel, isActive, startPolling } from './agent-poll.js'

describe('startPolling', () => {
  afterEach(() => vi.useRealTimers())

  it('never overlaps a slow task and stops cleanly', async () => {
    vi.useFakeTimers()
    let running = 0
    let finished = 0
    const task = vi.fn(async () => {
      running++
      await new Promise(resolve => setTimeout(resolve, 5000))
      running--
      finished++
    })
    const stop = startPolling(task, 3000)
    await vi.advanceTimersByTimeAsync(1000)
    expect(task).toHaveBeenCalledTimes(1)
    expect(running).toBe(1)
    // The 3s interval passed while the task was still running — no second call may start.
    await vi.advanceTimersByTimeAsync(3000)
    expect(task).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(finished).toBe(1)
    await vi.advanceTimersByTimeAsync(3000)
    expect(task).toHaveBeenCalledTimes(2)
    stop()
    await vi.advanceTimersByTimeAsync(20000)
    // Cleanup after close: nothing in flight may respawn the loop.
    expect(task).toHaveBeenCalledTimes(2)
  })

  it('ignores late results after stop', async () => {
    vi.useFakeTimers()
    const task = vi.fn(async () => {})
    const stop = startPolling(task, 3000)
    await vi.advanceTimersByTimeAsync(0)
    expect(task).toHaveBeenCalledTimes(1)
    stop()
    await vi.advanceTimersByTimeAsync(10000)
    expect(task).toHaveBeenCalledTimes(1)
  })
})

describe('row helpers', () => {
  it('treats only running and queued as active per the enum', () => {
    expect(isActive({ subagent_id: 'a', status: 'running' })).toBe(true)
    expect(isActive({ subagent_id: 'a', status: 'queued' })).toBe(true)
    expect(isActive({ subagent_id: 'a', status: 'interrupted' })).toBe(false)
    expect(isActive({ subagent_id: 'a', status: 'timeout' })).toBe(false)
    expect(isActive({ subagent_id: 'a', status: 'completed' })).toBe(false)
    expect(isActive({ subagent_id: 'a', status: null })).toBe(false)
    expect(isActive({ subagent_id: 'a' })).toBe(false)
  })
  it('formats elapsed seconds compactly, flooring fractions and negatives', () => {
    expect(elapsedLabel(9)).toBe('9s')
    expect(elapsedLabel(9.9)).toBe('9s')
    expect(elapsedLabel(-4)).toBe('0s')
    expect(elapsedLabel(125.7)).toBe('2m 5s')
    expect(elapsedLabel(3725)).toBe('1h 2m')
  })
})
