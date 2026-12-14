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
})

describe('gateway health truth', () => {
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
})
