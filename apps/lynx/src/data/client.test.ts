import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBridgeClient, friendlyError, messageContent, parseSSEFrames, reconnectDelay } from './index'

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
  it('does not lose event type or split multiline data at a fragmented CRLF', () => {
    const stream = 'event: delta\r\ndata: first\r\ndata: second\r\n\r\n'
    for (let boundary = 1; boundary < stream.length; boundary++) {
      const first = parseSSEFrames(stream.slice(0, boundary))
      const rest = parseSSEFrames(first.remainder + stream.slice(boundary), true)
      expect([...first.frames, ...rest.frames]).toEqual([{ event: 'delta', data: 'first\nsecond' }])
    }
  })
})

describe('gateway health truth', () => {
  it('limits previews to the latest 60 messages for one pairing and expires them', async () => {
    const messages = Array.from({ length: 100 }, (_, id) => ({ id, role: 'user', content: 'hello' }))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ messages, threadId: 't' }) }))
    const config = { baseUrl: 'http://bridge', token: 'test' }
    const client = createBridgeClient(config)
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      await client.openThread('t', { lazyTools: true })
      expect(client.previewThread?.('t')).toEqual(messages.slice(40))
      expect(createBridgeClient(config).previewThread?.('t')).toBeUndefined()
      clock.mockReturnValue(now + 30 * 60_000)
      expect(client.previewThread?.('t')).toBeUndefined()
    } finally {
      clock.mockRestore()
    }
  })
  it('invalidates previews across conversation aliases and during pending reads', async () => {
    const messages = [{ id: '1', role: 'user', content: 'hello' }]
    const opened = { ok: true, json: async () => ({ messages, threadId: 'thread', sessionId: 'stored' }) }
    const fetch = vi.fn().mockResolvedValue(opened)
    vi.stubGlobal('fetch', fetch)
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })

    await client.openThread('alias', { lazyTools: true })
    fetch.mockResolvedValueOnce({ ok: false, status: 500 })
    await client.run('thread', 'next', 'run').catch(() => undefined)
    expect(client.previewThread?.('alias')).toBeUndefined()

    await client.openThread('alias', { lazyTools: true })
    let finish!: (value: unknown) => void
    fetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const pending = client.openThread('another-alias', { lazyTools: true })
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) })
    await client.deleteSession('stored')
    expect(client.previewThread?.('alias')).toBeUndefined()
    finish(opened)
    await pending
    expect(client.previewThread?.('another-alias')).toBeUndefined()
  })
  it('rejects an explicit restarting gateway even on a 200, passes legacy health', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, gateway: false }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: false }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) }))
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await expect(client.health()).rejects.toThrow(/restarting/)
    await expect(client.health()).rejects.toThrow(/restarting/)
    await expect(client.health()).resolves.toEqual({ ok: true })
  })
  it('statusOnly reads never confirm from the offline cache', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ offlineFallback: true, messages: [], running: false }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ offlineFallback: true, messages: [], running: false }) }))
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await expect(client.openThread('s1', { statusOnly: true })).rejects.toThrow(/restarting/)
    // Full reads still return the cache — the caller decides what may use it.
    await expect(client.openThread('s1')).resolves.toMatchObject({ offlineFallback: true })
  })
})

describe('fusion mutation verification', () => {
  const pair = {
    lead: { model: 'gpt-6.3-astra', provider: 'openrouter' },
    sidekick: { model: 'deepseek-v4.1-flash', provider: 'openrouter' },
  }
  const fusionClient = () => createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
  const readback = (info: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ({ ok: true, json: async () => ({ threadId: 't1', messages: [], info, ...extra }) })
  const mutation = (body: Record<string, unknown>) =>
    ({ ok: true, json: async () => body })
  afterEach(() => vi.unstubAllGlobals())

  it('rejects a readback routing to the wrong model despite enabled:true', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ ok: true, enabled: true, lead: pair.lead, sidekick: pair.sidekick }))
      .mockResolvedValueOnce(readback({ fusion_routing: true, model: 'gpt-6-luna', provider: 'openrouter' })))
    await expect(fusionClient().setFusion('t1', pair)).rejects.toThrow(/gpt-6-luna[\s\S]*not the requested lead|Hermes is still using gpt-6-luna/)
  })

  it('rejects a readback for the wrong thread, a cached fallback, and a stale fusion flag', async () => {
    const wrongThread = vi.fn()
      .mockResolvedValueOnce(mutation({ ok: true, enabled: true, lead: pair.lead, sidekick: pair.sidekick }))
      .mockResolvedValueOnce(readback({ fusion_routing: true, model: 'gpt-6.3-astra', provider: 'openrouter' }, { threadId: 'other' }))
    vi.stubGlobal('fetch', wrongThread)
    await expect(fusionClient().setFusion('t1', pair)).rejects.toThrow(/verify/)
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ ok: true, enabled: true, lead: pair.lead, sidekick: pair.sidekick }))
      .mockResolvedValueOnce(readback({ fusion_routing: true, model: 'gpt-6.3-astra', provider: 'openrouter' }, { offlineFallback: true })))
    await expect(fusionClient().setFusion('t1', pair)).rejects.toThrow(/restarting/)
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ ok: true, enabled: true, lead: pair.lead, sidekick: pair.sidekick }))
      .mockResolvedValueOnce(readback({ fusion_routing: false, model: 'gpt-6.3-astra', provider: 'openrouter' })))
    await expect(fusionClient().setFusion('t1', pair)).rejects.toThrow(/still off/)
  })

  it('relays the first confirmation challenge unanswered, then resubmits with the token', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(mutation({ status: 'confirmation_required', confirm: 'tok-1', confirm_message: 'confirm?' }))
      .mockResolvedValueOnce(mutation({ ok: true, enabled: true, lead: pair.lead, sidekick: pair.sidekick }))
      .mockResolvedValueOnce(readback({ fusion_routing: true, model: 'gpt-6.3-astra', provider: 'openrouter' }))
    vi.stubGlobal('fetch', fetch)
    const client = fusionClient()
    const challenge = await client.setFusion('t1', pair)
    expect(challenge.confirm).toBe('tok-1')
    expect(fetch).toHaveBeenCalledTimes(1) // no readback behind an unanswered challenge
    const done = await client.setFusion('t1', pair, 'tok-1')
    expect(done.info).toMatchObject({ fusion_routing: true, model: 'gpt-6.3-astra' })
    const resent = JSON.parse(String(fetch.mock.calls[1][1]?.body))
    expect(resent).toMatchObject({ threadId: 't1', enabled: true, confirm: 'tok-1', lead: pair.lead, sidekick: pair.sidekick })
  })

  it('fails closed on a repeated challenge, a tokenless challenge, and echoed mismatch', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ status: 'confirmation_required', confirm: 'tok-2' })))
    await expect(fusionClient().setFusion('t1', pair, 'tok-1')).rejects.toThrow(/repeated/)
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ status: 'confirmation_required' })))
    await expect(fusionClient().setFusion('t1', pair)).rejects.toThrow(/repeated|token/i)
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ ok: true, enabled: false })))
    await expect(fusionClient().setFusion('t1', pair)).rejects.toThrow(/does not match/)
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ ok: true, enabled: true, lead: { model: 'gpt-6-luna', provider: 'openrouter' }, sidekick: pair.sidekick })))
    await expect(fusionClient().setFusion('t1', pair)).rejects.toThrow(/different lead/)
  })

  it('accepts a valid disable and a valid enable with exact readback', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ ok: true, enabled: false }))
      .mockResolvedValueOnce(readback({ fusion_routing: false, model: 'gpt-6.3-astra', provider: 'openrouter' })))
    const off = await fusionClient().setFusion('t1', null)
    expect(off.info).toMatchObject({ fusion_routing: false })
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ ok: true, enabled: true, lead: pair.lead, sidekick: pair.sidekick }))
      .mockResolvedValueOnce(readback({ fusion_routing: true, model: 'gpt-6.3-astra', provider: 'openrouter' })))
    const on = await fusionClient().setFusion('t1', pair)
    expect(on.info).toMatchObject({ fusion_routing: true, model: 'gpt-6.3-astra', provider: 'openrouter' })
  })

  it('rejects success answers missing enabled or the echoed pair', async () => {
    // No enabled field at all: the answer cannot be trusted even with a perfect readback.
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ ok: true })))
    await expect(fusionClient().setFusion('t1', pair)).rejects.toThrow(/does not match/)
    vi.unstubAllGlobals()
    // Enabled without echoing the pair.
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ ok: true, enabled: true })))
    await expect(fusionClient().setFusion('t1', pair)).rejects.toThrow(/different lead/)
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ ok: true, enabled: true, lead: pair.lead })))
    await expect(fusionClient().setFusion('t1', pair)).rejects.toThrow(/different sidekick/)
    vi.unstubAllGlobals()
    // A valid disable readback must still report the concrete model and provider.
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(mutation({ ok: true, enabled: false }))
      .mockResolvedValueOnce(readback({ fusion_routing: false })))
    await expect(fusionClient().setFusion('t1', null)).rejects.toThrow(/verify the active model/)
  })

  it('rejects bridge-declined mutations before any readback', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(mutation({ ok: false, error: 'pair incomplete' }))
    vi.stubGlobal('fetch', fetch)
    await expect(fusionClient().setFusion('t1', pair)).rejects.toThrow(/pair incomplete/)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('fusion route confirmation', () => {
  const challenge = { route: 'sidekick' as const, model: 'side-m', provider: 'side-p', confirm: 'tok-42' }
  const ack = { ok: true, route: 'sidekick', model: 'side-m', provider: 'side-p' }
  const liveReadback = (info: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ({ ok: true, json: async () => ({ threadId: 't1', messages: [], info, ...extra }) })
  afterEach(() => vi.unstubAllGlobals())

  it('posts the exact challenge only on call and verifies the live readback', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ack })
      .mockResolvedValueOnce(liveReadback({ fusion_routing: true, model: 'side-m', provider: 'side-p' }))
    vi.stubGlobal('fetch', fetch)
    const result = await createBridgeClient({ baseUrl: 'http://bridge', token: 'test' }).confirmFusionRoute('t1', challenge)
    expect(result.info).toMatchObject({ fusion_routing: true, model: 'side-m' })
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
      threadId: 't1', confirmRoute: 'sidekick', model: 'side-m', provider: 'side-p', confirm: 'tok-42',
    })
  })

  it('rejects a mismatched acknowledgement before any readback', async () => {
    const fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ ...ack, model: 'lead-m' }) })
    vi.stubGlobal('fetch', fetch)
    await expect(createBridgeClient({ baseUrl: 'http://bridge', token: 'test' }).confirmFusionRoute('t1', challenge))
      .rejects.toThrow(/does not match/)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('rejects a 409-style error body, wrong-thread, cached and drifted readbacks', async () => {
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ error: 'retry the switch' }) }))
    await expect(client.confirmFusionRoute('t1', challenge)).rejects.toThrow(/retry the switch/)
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ack })
      .mockResolvedValueOnce(liveReadback({ fusion_routing: true, model: 'side-m', provider: 'side-p' }, { threadId: 'other' })))
    await expect(client.confirmFusionRoute('t1', challenge)).rejects.toThrow(/verify/)
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ack })
      .mockResolvedValueOnce(liveReadback({ fusion_routing: true, model: 'side-m', provider: 'side-p' }, { offlineFallback: true })))
    await expect(client.confirmFusionRoute('t1', challenge)).rejects.toThrow(/restarting/)
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ack })
      .mockResolvedValueOnce(liveReadback({ fusion_routing: true, model: 'gpt-6-luna', provider: 'side-p' })))
    await expect(client.confirmFusionRoute('t1', challenge)).rejects.toThrow(/gpt-6-luna/)
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ack })
      .mockResolvedValueOnce(liveReadback({ fusion_routing: false, model: 'side-m', provider: 'side-p' })))
    await expect(client.confirmFusionRoute('t1', challenge)).rejects.toThrow(/Fusion is off/)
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
  it('deletes only the selected stored session and requires explicit success', async () => {
    const fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ ok: false }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) })
    vi.stubGlobal('fetch', fetch)
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await expect(client.deleteSession('s1')).rejects.toThrow()
    await expect(client.deleteSession('s2')).resolves.toBeUndefined()
    expect(fetch).toHaveBeenLastCalledWith('http://bridge/api/sessions/delete', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ sessionId: 's2' }),
    }))
  })
  it('corrects legacy live timestamps without inserting unlisted sessions', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ sessions: [{ id: 'visible', last_active_at: 100 }] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ result: { sessions: [
        { id: 'visible', last_active_at: 400 }, { id: 'elsewhere', last_active_at: 500 },
      ] } }) }))
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    expect((await client.sessions()).sessions).toEqual([expect.objectContaining({ id: 'visible', last_active_at: 400 })])
  })
  it('sends attachment-only turns as typed bridge references, without an empty text part', () => {
    expect(messageContent('', [
      { id: 'a', mime: 'image/webp', name: 'photo.webp' },
      { id: 'b', mime: 'application/pdf', name: 'notes.pdf' },
    ])).toEqual([
      { type: 'image', source: { type: 'url', value: 'upload:a', mimeType: 'image/webp' }, metadata: { filename: 'photo.webp' } },
      { type: 'document', source: { type: 'url', value: 'upload:b', mimeType: 'application/pdf' }, metadata: { filename: 'notes.pdf' } },
    ])
    expect(messageContent('hello', [])).toBe('hello')
  })
  afterEach(() => vi.unstubAllGlobals())
  it('uses the bridge profile and project names and routes turns by the returned thread ID', async () => {
    const calls: Array<[string, Record<string, unknown> | undefined]> = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push([url, init.body ? JSON.parse(String(init.body)) : undefined])
      return { ok: true, json: async () => ({ threadId: 'resolved' }) }
    })
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    const bot = await client.openBot('research', { lazyTools: true })
    await client.interrupt(bot.threadId)
    const agent = await client.startAgent('codex', 'Project A')
    await client.openThread(agent.threadId)
    await client.sessions(50, 'a+b=', 'one & two')
    expect(calls).toEqual([
      ['http://bridge/api/bots/open', { profile: 'research', lazyTools: true }],
      ['http://bridge/api/threads/interrupt', { threadId: 'resolved' }],
      ['http://bridge/api/agents/threads', { agentId: 'codex', project: 'Project A' }],
      ['http://bridge/api/threads/open', { sessionId: 'resolved' }],
      ['http://bridge/api/sessions?limit=50&cursor=a%2Bb%3D&query=one%20%26%20two', undefined],
    ])
  })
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

describe('steer and interrupt payloads', () => {
  it('posts the note and the interrupt to the thread endpoints with exact bodies', async () => {
    const calls: Array<[string, unknown]> = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push([url, init.body ? JSON.parse(String(init.body)) : undefined])
      return { ok: true, json: async () => ({ status: 'queued', ok: true }) }
    })
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await client.steer('thread-1', 'use the other approach')
    await client.interrupt('thread-1')
    expect(calls).toEqual([
      ['http://bridge/api/threads/steer', { threadId: 'thread-1', text: 'use the other approach' }],
      ['http://bridge/api/threads/interrupt', { threadId: 'thread-1' }],
    ])
  })
})

describe('slash rpc', () => {
  it('scopes completion and execution bodies with the thread id', async () => {
    const calls: Array<[string, unknown]> = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push([url, init.body ? JSON.parse(String(init.body)) : undefined])
      return { ok: true, json: async () => ({ result: { items: [{ text: '/model' }], replace_from: 0 } }) }
    })
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    const completions = await client.completeSlash('/mo', 'thread-1')
    await client.execSlash('/search quantum', 'thread-1')
    expect(completions.items[0]?.text).toBe('/model')
    expect(calls).toEqual([
      ['http://bridge/api/rpc', { method: 'complete.slash', params: { text: '/mo' }, threadId: 'thread-1' }],
      ['http://bridge/api/rpc', { method: 'slash.exec', params: { command: '/search quantum' }, threadId: 'thread-1' }],
    ])
  })
  it('rejects an empty exec envelope instead of synthesizing success', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ result: {} }) }))
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await expect(client.execSlash('/search x', 'thread-1')).rejects.toThrow('The bridge did not confirm this command.')
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({}) }))
    await expect(client.execSlash('/search x', 'thread-1')).rejects.toThrow('The bridge did not confirm this command.')
  })
  it('omits the thread id entirely for an unsent new draft', async () => {
    const bodies: unknown[] = []
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return { ok: true, json: async () => ({ result: { items: [] } }) }
    })
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await client.completeSlash('/n')
    expect(bodies).toEqual([{ method: 'complete.slash', params: { text: '/n' } }])
    expect('threadId' in (bodies[0] as object)).toBe(false)
  })
})

describe('suggestTitle and rename', () => {
  const fence = { sessionId: 'sess-1', revision: 3, title: 'Old title' }
  const rpcOk = (text: string) => ({ ok: true, json: async () => ({ result: { text } }) })
  const fenceOk = { ok: true, json: async () => ({ ...fence }) }
  const failing = (status: number) => ({ ok: false, status, json: async () => ({}) })

  it('generates through the fence session with a clean title and hermes source', async () => {
    const calls: { url: string; body?: unknown }[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      return url.includes('/api/rpc') ? rpcOk('  "Title: Fix the login redirect"  ') : fenceOk
    })
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    const proposal = await client.suggestTitle('thread-9', 'user: hello\nassistant: hi')
    expect(proposal).toMatchObject({ ...fence, title: 'Fix the login redirect', source: 'hermes' })
    const rpc = calls.find(c => c.url.includes('/api/rpc'))
    expect((rpc?.body as { threadId: string }).threadId).toBe('sess-1')
    expect((rpc?.body as { params: { max_tokens: number } }).params.max_tokens).toBe(512)
  })

  it('falls back to a local suggestion on malformed model output and marks it local', async () => {
    vi.stubGlobal('fetch', async (url: string) => url.includes('/api/rpc') ? rpcOk('<think>thinking</think>') : fenceOk)
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    const proposal = await client.suggestTitle('t', 'user: please review the sync gateway patch\nassistant: sure')
    expect(proposal.source).toBe('local')
    expect(proposal.title).toBe('Please review the sync gateway patch')
  })

  it('falls back on generation 5xx but never on auth failure', async () => {
    vi.stubGlobal('fetch', async (url: string) => url.includes('/api/rpc') ? failing(503) : fenceOk)
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    const proposal = await client.suggestTitle('t', 'user: deploy the staging build today\nassistant: ok')
    expect(proposal.source).toBe('local')

    vi.stubGlobal('fetch', async (url: string) => url.includes('/api/rpc') ? failing(401) : fenceOk)
    const client2 = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await expect(client2.suggestTitle('t', 'user: deploy\nassistant: ok')).rejects.toThrow(/token/)
  })

  it('keeps fence GET failures explicit', async () => {
    vi.stubGlobal('fetch', async () => failing(401))
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await expect(client.suggestTitle('t', 'user: x')).rejects.toThrow(/token/)
  })

  it('offers a manual fence when nothing title-shaped exists anywhere', async () => {
    vi.stubGlobal('fetch', async (url: string) => url.includes('/api/rpc') ? rpcOk('') : fenceOk)
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    const proposal = await client.suggestTitle('t', 'user: ok\nassistant: thanks')
    expect(proposal).toMatchObject({ sessionId: 'sess-1', title: '', source: 'manual' })
  })

  it('rename strips source and posts only fence fields with the trimmed title', async () => {
    const bodies: unknown[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.body) bodies.push(JSON.parse(String(init.body)))
      return { ok: true, json: async () => ({ title: 'My title' }) }
    })
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await client.rename({ ...fence, title: '  My title  ', source: 'local' })
    expect(bodies).toEqual([{ sessionId: 'sess-1', revision: 3, title: 'My title' }])
  })

  it('never posts a rename until rename is explicitly called', async () => {
    const posts: string[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.body && url.includes('/api/threads/rename')) posts.push(url)
      return url.includes('/api/rpc') ? rpcOk('A fine title') : fenceOk
    })
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await client.suggestTitle('t', 'user: write tests\nassistant: done')
    expect(posts).toEqual([])
  })

  it('surfaces a precise stale-conflict error on 409', async () => {
    vi.stubGlobal('fetch', async () => failing(409))
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await expect(client.rename({ ...fence, title: 'x' })).rejects.toThrow(/stale/)
  })
})

describe('setModel verification', () => {
  const openWith = (info?: { model?: string; provider?: string }, fallback = false) =>
    ({ ok: true, json: async () => ({ threadId: 't', messages: [], info, ...(fallback ? { offlineFallback: true } : {}) }) })
  const mutate = (body: object) => ({ ok: true, json: async () => body })
  const run = async (mutation: object, open?: object) => {
    const bodies: unknown[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.body) bodies.push(JSON.parse(String(init.body)))
      return url.includes('/api/threads/open') ? (open ?? openWith({ model: 'nvidia/nemotron', provider: 'nvidia-nim' })) : mutate(mutation)
    })
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    return { client, bodies }
  }

  it('returns the readback info on an exact match', async () => {
    const { client } = await run({ ok: true })
    const result = await client.setModel('t', 'nvidia/nemotron', 'nvidia-nim')
    expect(result.info).toMatchObject({ model: 'nvidia/nemotron', provider: 'nvidia-nim' })
  })

  it('rejects when the thread still runs the old model — no result optimism', async () => {
    const { client } = await run({ ok: true }, openWith({ model: 'openai/gpt-5.2', provider: 'openai' }))
    await expect(client.setModel('t', 'nvidia/nemotron', 'nvidia-nim'))
      .rejects.toThrow('Hermes is still using openai/gpt-5.2. Model not changed.')
  })

  it('rejects when the requested provider does not match the readback', async () => {
    const { client } = await run({ ok: true }, openWith({ model: 'nvidia/nemotron', provider: 'openai' }))
    await expect(client.setModel('t', 'nvidia/nemotron', 'nvidia-nim')).rejects.toThrow(/still using/)
  })

  it('rejects unverifiable readbacks: blank info, offline fallback, transport failure', async () => {
    const blank = await run({ ok: true }, openWith(undefined))
    await expect(blank.client.setModel('t', 'm')).rejects.toThrow('Could not verify the active model. Refresh and try again.')
    const offline = await run({ ok: true }, openWith({ model: 'm' }, true))
    await expect(offline.client.setModel('t', 'm')).rejects.toThrow('Could not verify the active model. Refresh and try again.')
  })

  it('passes confirmation_required through without any readback or retry', async () => {
    const confirm = { status: 'confirmation_required', confirm_required: true, confirm_message: 'Costs more.', confirm: 'tok-1' }
    const { client, bodies } = await run(confirm, undefined)
    const result = await client.setModel('t', 'openai/gpt-5.2', 'openai')
    expect(result).toMatchObject(confirm)
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).not.toHaveProperty('confirm')
  })

  it('posts the confirm token only when explicitly resubmitted', async () => {
    const { client, bodies } = await run({ ok: true }, openWith({ model: 'openai/gpt-5.2', provider: 'openai' }))
    await client.setModel('t', 'openai/gpt-5.2', 'openai', undefined, 'tok-1')
    expect((bodies[0] as { confirm?: string }).confirm).toBe('tok-1')
  })

  it('surfaces explicit bridge declines before any readback', async () => {
    const { client, bodies } = await run({ error: 'Model unavailable.' }, undefined)
    await expect(client.setModel('t', 'm')).rejects.toThrow('Model unavailable.')
    expect(bodies).toHaveLength(1)
  })
})

describe('verifyPairing', () => {
  it('passes a healthy authenticated bridge and requires the bots array', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('/health') ? { ok: true, json: async () => ({ ok: true }) }
        : { ok: true, json: async () => ({ bots: [] }) }))
    const { verifyPairing } = await import('./index')
    await expect(verifyPairing({ baseUrl: 'http://b', token: 't' })).resolves.toBeUndefined()
  })

  it('rejects a bad token even when public health answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('/health') ? { ok: true, json: async () => ({ ok: true }) }
        : { ok: false, status: 401, json: async () => ({}) }))
    const { verifyPairing } = await import('./index')
    await expect(verifyPairing({ baseUrl: 'http://b', token: 'wrong' })).rejects.toThrow(/token/)
  })

  it('rejects a malformed authenticated response and a down gateway', async () => {
    const { verifyPairing } = await import('./index')
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('/health') ? { ok: true, json: async () => ({ ok: true }) }
        : { ok: true, json: async () => ({ unexpected: true }) }))
    await expect(verifyPairing({ baseUrl: 'http://b', token: 't' })).rejects.toThrow(/unreadable/)

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connection refused') }))
    await expect(verifyPairing({ baseUrl: 'http://b', token: 't' })).rejects.toThrow(/reach/)
  })

  it('times a black-holed bridge out instead of hanging', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('fetch', vi.fn(async () => new Promise(() => {})))
      const { verifyPairing } = await import('./index')
      const pending = verifyPairing({ baseUrl: 'http://b', token: 't' })
      const assertion = expect(pending).rejects.toThrow(/did not answer in time/)
      await vi.advanceTimersByTimeAsync(12_000)
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not start the second request if health returns after timeout without cancellation support', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('AbortController', undefined)
      const fetch = vi.fn(async () => {
        await new Promise(resolve => setTimeout(resolve, 12_100))
        return { ok: true, json: async () => ({ ok: true }) }
      })
      vi.stubGlobal('fetch', fetch)
      const { verifyPairing } = await import('./index')
      const result = expect(verifyPairing({ baseUrl: 'http://b', token: 't' })).rejects.toThrow(/did not answer in time/)
      await vi.advanceTimersByTimeAsync(12_100)
      await result
      expect(fetch).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('cancels a pending second request at the same deadline, not twelve seconds after health', async () => {
    vi.useFakeTimers()
    try {
      let cancelled = false
      vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/health')) {
          await new Promise(resolve => setTimeout(resolve, 10_000))
          return { ok: true, json: async () => ({ ok: true }) }
        }
        return new Promise((_, reject) => init.signal?.addEventListener('abort', () => {
          cancelled = true
          reject(new Error('cancelled'))
        }))
      }))
      const { verifyPairing } = await import('./index')
      const result = expect(verifyPairing({ baseUrl: 'http://b', token: 't' })).rejects.toThrow(/did not answer in time/)
      await vi.advanceTimersByTimeAsync(12_000)
      await result
      expect(cancelled).toBe(true)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })
})

describe('subagent roster and tail', () => {
  const json = (body: unknown) => ({ ok: true, json: async () => body })
  afterEach(() => vi.unstubAllGlobals())

  it('posts the session-scoped roster request and returns the rows', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ result: { subagents: [
      { subagent_id: 'sa1', goal: 'fix tests', status: 'running' },
    ] } }))
    vi.stubGlobal('fetch', fetch)
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    const rows = await client.subagents('thread-9')
    expect(rows).toHaveLength(1)
    expect(rows[0].subagent_id).toBe('sa1')
    expect(fetch).toHaveBeenCalledWith('http://bridge/api/rpc', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ threadId: 'thread-9', method: 'subagent.list', params: {} }),
    }))
  })

  it('rejects a malformed roster instead of guessing', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(json({ result: { subagents: { not: 'a list' } } }))
      .mockResolvedValueOnce(json({ result: { subagents: [{ goal: 'no id' }] } }))
      .mockResolvedValueOnce(json({ result: {} })))
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await expect(client.subagents('t')).rejects.toThrow(/malformed/)
    await expect(client.subagents('t')).rejects.toThrow(/malformed/)
    await expect(client.subagents('t')).rejects.toThrow(/malformed/)
  })

  it('returns an available tail and an explicit unavailable tail', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(json({ result: { subagent_id: 'sa1', available: true, text: 'line one\nline two', truncated: true } }))
      .mockResolvedValueOnce(json({ result: { subagent_id: 'sa1', available: false } })))
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await expect(client.subagentTail('t', 'sa1')).resolves.toEqual({ available: true, text: 'line one\nline two', truncated: true })
    await expect(client.subagentTail('t', 'sa1')).resolves.toEqual({ available: false, text: '', truncated: false })
  })

  it('rejects a tail for the wrong agent or one missing its text', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json({ result: { subagent_id: 'other', available: true, text: 'x' } }))
      .mockResolvedValueOnce(json({ result: { subagent_id: 'sa1', available: true } }))
    vi.stubGlobal('fetch', fetch)
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    await expect(client.subagentTail('t', 'sa1')).rejects.toThrow(/wrong agent/)
    await expect(client.subagentTail('t', 'sa1')).rejects.toThrow(/malformed/)
    expect(fetch).toHaveBeenLastCalledWith('http://bridge/api/rpc', expect.objectContaining({
      body: JSON.stringify({ threadId: 't', method: 'subagent.tail', params: { subagent_id: 'sa1' } }),
    }))
  })
})

describe('unicode stream decoding', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps an emoji split across byte chunks intact', async () => {
    const payload = 'data: {"text":"😀"}\n\n'
    const bytes = new TextEncoder().encode(payload)
    // Split inside the 4-byte emoji (starts around byte 15).
    const emojiStart = bytes.findIndex((_, i) => i > 10 && bytes[i] === 0xF0)
    expect(emojiStart).toBeGreaterThan(0)
    const first = bytes.slice(0, emojiStart + 2)
    const second = bytes.slice(emojiStart + 2)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(first)
        controller.enqueue(second)
        controller.close()
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: true, status: 200, body: stream,
    }))
    const client = createBridgeClient({ baseUrl: 'http://bridge', token: 'test' })
    const events: { type: string; data: unknown }[] = []
    await client.run('t1', 'hi', 'r1', { onEvent: event => events.push(event) })
    const text = events.find(e => e.type === 'message' || true)
    expect(events.length).toBe(1)
    expect((events[0].data as { text: string }).text).toBe('😀')
  })
})
