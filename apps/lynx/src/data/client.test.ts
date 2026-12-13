import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBridgeClient, friendlyError, parseSSEFrames, reconnectDelay } from './index'

describe('SSE parsing', () => {
  it('handles frames split across chunks, comments, and multiline data', () => {
    const a = parseSSEFrames(': keepalive\nevent: TEXT_MESSAGE_CONTENT\ndata: {"text":\n')
    const b = parseSSEFrames(a.remainder + 'data: "hi"}\n\n event: ignored\n\n')
    expect(b.frames).toEqual([{ event: 'TEXT_MESSAGE_CONTENT', data: '{"text":\n"hi"}' }])
    expect(b.remainder).toBe('')
  })
  it('flushes a final unterminated frame', () => {
    expect(parseSSEFrames('data: done', true).frames).toEqual([{ event: 'message', data: 'done' }])
  })
})

describe('transport helpers', () => {
  it('uses capped exponential backoff', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(reconnectDelay)).toEqual([1000, 2000, 4000, 8000, 8000, 8000, 8000])
  })
  it('maps authentication, status, and reachability failures to friendly errors', () => {
    expect(friendlyError(null, 401)).toMatchObject({ kind: 'unauthorized', status: 401 })
    expect(friendlyError(null, 503)).toMatchObject({ kind: 'bad-status', status: 503 })
    expect(friendlyError(new Error('offline'))).toMatchObject({ kind: 'unreachable' })
  })
})

describe('request headers', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('authenticates API requests but not health and does not put token in URLs', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      return { ok: true, json: async () => ({ ok: true }) } as Response
    }))
    const client = createBridgeClient({ baseUrl: 'http://bridge/', token: 'secret' })
    await client.health()
    await client.models('thread /1')
    expect(calls[0].url).toBe('http://bridge/health')
    expect(new Headers(calls[0].init?.headers).has('Authorization')).toBe(false)
    expect(new Headers(calls[1].init?.headers).get('Authorization')).toBe('Bearer secret')
    expect(calls[1].url).not.toContain('secret')
  })
  it('opens the event fetch with Authorization and never leaks token to EventSource URL', async () => {
    let init: RequestInit | undefined
    vi.stubGlobal('fetch', vi.fn(async (_url: string, options?: RequestInit) => {
      init = options
      return { ok: true, body: null } as unknown as Response
    }))
    const eventSource = vi.fn(function (this: { close(): void }, _url: string) { this.close = vi.fn() })
    vi.stubGlobal('lynx', { EventSource: eventSource })
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'never-in-url' })
    const close = client.openEvents({})
    await vi.waitFor(() => expect(eventSource).toHaveBeenCalled())
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer never-in-url')
    expect(eventSource.mock.calls[0][0]).not.toContain('never-in-url')
    close()
  })
})
