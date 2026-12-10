/**
 * ThreadService: everything the app does to a conversation outside a streamed run.
 *
 * A thread is the app's handle; a hermes session is the gateway's. For a chat the app
 * starts, the thread id is minted client-side and the session is created lazily on first
 * use (first prompt, model pick, slash command). For a past session the app opens, the
 * thread id IS the stored session id. The gateway owns durable state; this class only
 * keeps the mapping, the per-session mutation fences, and a process-lifetime "attached"
 * set so a restarted bridge re-attaches before touching a session.
 */
import { randomUUID } from 'node:crypto'
import type { HermesGateway } from './hermes.js'
import type { SessionRegistry, ThreadRecord } from './sessions.js'
import { splitStoredText } from './ui-spec.js'
import { extractWidgetId } from './widget-card.js'
import { buildBrowserCompleteActivity, extractBrowserLabel, extractBrowserUrlHint, isBrowserToolName } from './browser-live.js'
import { normalizeReactions, REACT_TOOL, MACHINERY_DISPLAY_KINDS } from './translate.js'
import { rewriteAgentMedia } from './media.js'
import { formatToolOutput } from './tool-output.js'
import type { ToolResults } from './tool-results.js'
import type { FullRow, FullRows } from './full-rows.js'

interface Fences {
  revision: number
  generation: number
}

interface TranscriptRow {
  role: string
  text?: string | null
  content?: unknown
  tool_call_id?: string | null
  row_id?: number | null
  timestamp?: number | null
  name?: string | null
  args?: Record<string, unknown> | null
  context?: string | null
  reasoning?: string | null
  display_kind?: string | null
  /** session.transcript only: 'message' (a display row) or 'compaction' (a summary at a compaction point). */
  row_kind?: string | null
  /** session.transcript only: the row was cut to fit the page. */
  truncated?: boolean | null
  /** Display extras; `reactions` holds the message's emoji reactions (one per author). */
  display_metadata?: Record<string, unknown> | null
}

type Resumed = Record<string, unknown> & { session_id: string; stored_session_id?: string; messages?: TranscriptRow[] }

/** Rows read back for one open. The apps show the last 200 items; this bounds a long chat with no compaction. */
const MAX_HISTORY_ROWS = 2400
/** Chats whose rows stay cached for a cheap reopen; the least recently opened one is dropped first. */
const ROW_CACHE_SESSIONS = 24

export interface AguiHistoryMessage {
  id: string
  role: 'user' | 'assistant' | 'reasoning' | 'tool' | 'activity' | 'system'
  content?: string
  toolCalls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
  toolCallId?: string
  activityType?: string
  activityContent?: unknown
  /** Stored wall-clock (seconds), so history can show how long Hermes worked. */
  ts?: number
  /** A tool result whose output the bridge holds but did not send (lazyTools): fetch it with /api/threads/tool-result. */
  contentPending?: boolean
  /** Emoji reactions on this message (Hermes's react_to_message, or a tapback). */
  reactions?: { emoji: string; author: string }[]
  /** role 'system': what kind of system row this is. 'machinery' — the gateway injected it (a process
   * completion, a delegation result, an internal notice); it is never something the user typed. */
  tone?: 'machinery'
  /** role 'system': the one dim line the apps paint (`detail` expands). */
  summary?: string
  /** role 'system': the full payload for the expandable view, capped with the diagnostic tail kept. */
  detail?: string
}

/**
 * statusOnly: running state and info, no history (the apps poll this while a reply runs elsewhere).
 * lazyTools: cached tool outputs are marked contentPending instead of being sent with the history.
 */
export interface OpenOptions {
  statusOnly?: boolean
  lazyTools?: boolean
}

export interface OpenedThread {
  threadId: string
  sessionId: string
  messages: AguiHistoryMessage[]
  running: boolean
  info: Record<string, unknown>
}

const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

/** The session's persisted prompt, not the installed-plugin list, is authoritative. */
export function hasFusionWorkflow(info: Record<string, unknown> | null | undefined): boolean {
  return typeof info?.system_prompt === 'string' &&
    info.system_prompt.includes('## Plugin Context: hermes-fusion.workflow\n<!-- hermes-plugin-section-chars:')
}

/** An error that carries the HTTP status the route should answer with. */
export function statusError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status })
}

const BUSY = /busy|running|in.?progress|turn.*active|active.*turn/i
const GONE = /not.?found|unknown session|no such session|not attached|expired/i

export class ThreadService {
  private readonly fences = new Map<string, Fences>()
  private readonly attached = new Set<string>()

  constructor(
    private readonly gateway: HermesGateway,
    private readonly registry: SessionRegistry,
    private readonly gatewayForProfile: (profile?: string) => HermesGateway,
    private readonly toolResults: ToolResults,
    private readonly fullRows: FullRows,
    private readonly peekGatewayForProfile?: (profile?: string) => HermesGateway | undefined,
  ) {}

  private readonly sessionProfiles = new Map<string, string | undefined>()
  /** The rows each open last returned: a reopen (or a poll while a reply runs) reads only the newest page. */
  private readonly rowCache = new Map<string, TranscriptRow[]>()

  /** The connection a session lives on: the default one, or its bot's own. */
  gatewayOf(sessionId: string): HermesGateway {
    return this.gatewayForProfile(this.sessionProfiles.get(sessionId))
  }

  private bind(record: ThreadRecord) {
    this.sessionProfiles.set(record.sessionId, record.profile)
  }

  /** Adopt newer fences from any gateway result, event or refusal; they never move backwards. */
  private learnFences(sessionId: string, src: Record<string, unknown> | null | undefined) {
    if (!src) return
    const prev = this.fences.get(sessionId) ?? { revision: 0, generation: 0 }
    const revision = typeof src.revision === 'number' ? Math.max(prev.revision, src.revision) : prev.revision
    const generation = typeof src.execution_generation === 'number' ? Math.max(prev.generation, src.execution_generation) : prev.generation
    this.fences.set(sessionId, { revision, generation })
  }

  /** Public so run paths can feed receipts (prompt.submit) back in. */
  adopt(sessionId: string, src: unknown) {
    if (src && typeof src === 'object') this.learnFences(sessionId, src as Record<string, unknown>)
  }

  private observe(ev: { session_id?: string; execution_generation?: unknown; payload?: unknown }) {
    if (!ev.session_id) return
    const payload = (ev.payload && typeof ev.payload === 'object' ? ev.payload : {}) as Record<string, unknown>
    const generation = ev.execution_generation ?? payload.execution_generation
    if (typeof generation === 'number') this.learnFences(ev.session_id, { execution_generation: generation })
    if (typeof payload.revision === 'number') this.learnFences(ev.session_id, { revision: payload.revision })
  }

  /** The thread's live hermes session, creating or re-attaching it when needed. */
  async ensure(threadId: string): Promise<ThreadRecord> {
    let record = this.registry.get(threadId)
    if (!record) {
      const created = await this.gateway.rpc<Record<string, unknown> & { session_id: string }>('session.create', { follow_profile_config: true })
      record = { threadId, sessionId: created.session_id, createdAt: Date.now() }
      this.registry.put(record)
      this.attached.add(record.sessionId)
      this.learnFences(record.sessionId, created)
      return record
    }
    this.bind(record)
    if (!this.attached.has(record.sessionId)) await this.attach(record.sessionId)
    return record
  }

  private async attach(sessionId: string) {
    const resumed = await this.gatewayOf(sessionId).rpc<Record<string, unknown>>('session.resume', { session_id: sessionId, omit_messages: true }, 60_000)
    this.attached.add(sessionId)
    this.learnFences(sessionId, resumed)
  }

  /** Run an RPC against the thread's session, re-attaching once if the gateway lost it. */
  async withSession<T>(threadId: string, fn: (sessionId: string) => Promise<T>): Promise<T> {
    const record = await this.ensure(threadId)
    try {
      return await fn(record.sessionId)
    } catch (e) {
      if (!/not.?found|unknown session|no such session|not attached|expired/i.test((e as Error).message)) throw e
      this.attached.delete(record.sessionId)
      await this.attach(record.sessionId)
      return fn(record.sessionId)
    }
  }

  /**
   * The durable session id a CLI command must target. Runtime session ids can
   * rotate with compression; `session.resume` reports the stored row the
   * current runtime session belongs to. Falls back to the runtime id (which is
   * the stored id for an untouched session).
   */
  async storedSessionId(sessionId: string): Promise<string> {
    const resumed = await this.gatewayOf(sessionId).rpc<Resumed>('session.resume', { session_id: sessionId, omit_messages: true }, 60_000)
    this.attached.add(sessionId)
    this.learnFences(sessionId, resumed)
    return resumed.stored_session_id || sessionId
  }

  /** Open a stored hermes session as a thread and return its history as AG-UI messages. */
  async open(storedSessionId: string, options: OpenOptions = {}): Promise<OpenedThread> {
    // A bot's chat lives behind that bot's own connection; the registry remembers which one.
    const profile = this.registry.get(storedSessionId)?.profile
    const gateway = this.gatewayForProfile(profile)
    const scope = profile ? { profile } : {}
    // Metadata only: a rendering resume reads the whole compaction lineage and sends it twice (16.8 MB for a
    // 300-message chat with screenshots). The rows the apps show come from the paged transcript.
    const resumed = await gateway.rpc<Resumed>('session.resume', { session_id: storedSessionId, omit_messages: true, ...scope }, 60_000)
    resumed.messages = options.statusOnly ? [] : await this.rows(gateway, resumed.session_id, scope)
    return this.adopt_resumed(storedSessionId, resumed, profile, options)
  }

  /**
   * The thread's rows, from the cache when it still lines up: one newest page from the transcript, stitched onto
   * the cached rows at the page's first row that has an id (tool rows have none, so the cached prefix is kept by
   * position), or the whole tail replaced when the page holds a compaction. A page whose anchor row is not in the
   * cache (many new rows, an undo, a rewind) reads the whole history again.
   */
  private async rows(gateway: HermesGateway, sessionId: string, scope: Record<string, unknown>): Promise<TranscriptRow[]> {
    const cached = this.rowCache.get(sessionId)
    let rows: TranscriptRow[] | null = null
    if (cached) {
      const page = await gateway.rpc<{ rows?: TranscriptRow[] }>('session.transcript', {
        session_id: sessionId, order: 'latest', limit: 200, inline_images: true, ...scope,
      }, 60_000)
      const latest = page.rows ?? []
      const cut = latest.map(row => row.row_kind).lastIndexOf('compaction')
      const first = latest.findIndex(row => row.row_id != null)
      const at = first === -1 ? -1 : cached.findIndex(row => row.row_id === latest[first].row_id)
      if (cut !== -1) rows = latest.slice(cut + 1)
      else if (latest.length === 0) rows = []
      else if (at !== -1) rows = [...cached.slice(0, at), ...latest.slice(first)]
      if (rows) rows = await this.withFullRows(gateway, sessionId, scope, rows.slice(-MAX_HISTORY_ROWS))
    }
    rows ??= await this.history(gateway, sessionId, scope)
    this.rowCache.delete(sessionId)
    this.rowCache.set(sessionId, rows)
    if (this.rowCache.size > ROW_CACHE_SESSIONS) this.rowCache.delete(this.rowCache.keys().next().value!)
    return rows
  }

  /**
   * The rows a rendering resume returns, read from session.transcript instead: newest page first, back to the
   * latest compaction (the display projection shows nothing before it), at most MAX_HISTORY_ROWS rows. Pages run
   * backwards in time with their rows in order. The transcript truncates a huge row (a reply carrying a
   * multi-megabyte inline image): such a row comes from the full-row cache, or this open falls back to one
   * rendering resume, which fills the cache for the next open.
   */
  async history(gateway: HermesGateway, sessionId: string, scope: Record<string, unknown> = {}): Promise<TranscriptRow[]> {
    type Page = { rows?: TranscriptRow[]; next_cursor?: string | null; reset?: boolean | null }
    let pages: TranscriptRow[][] = []
    let cursor: string | undefined
    let total = 0
    let restarted = false
    for (;;) {
      const page = await gateway.rpc<Page>('session.transcript', {
        session_id: sessionId, order: 'latest', limit: 200, inline_images: true, ...scope, ...(cursor ? { cursor } : {}),
      }, 60_000)
      // The session changed under the cursor: read it again from the newest page, once.
      if (page.reset && cursor && !restarted) {
        restarted = true
        pages = []
        total = 0
        cursor = undefined
        continue
      }
      const rows = page.rows ?? []
      const cut = rows.map(row => row.row_kind).lastIndexOf('compaction')
      pages.push(cut === -1 ? rows : rows.slice(cut + 1))
      total += rows.length
      if (cut !== -1 || !page.next_cursor || total >= MAX_HISTORY_ROWS) break
      cursor = page.next_cursor
    }
    return this.withFullRows(gateway, sessionId, scope, pages.reverse().flat())
  }

  /** Truncated rows replaced by their full text, from the cache or from one rendering resume that fills it. */
  private async withFullRows(gateway: HermesGateway, sessionId: string, scope: Record<string, unknown>, rows: TranscriptRow[]): Promise<TranscriptRow[]> {
    const truncated = rows.filter(row => row.truncated)
    if (!truncated.length) return rows
    if (truncated.every(row => row.row_id != null && this.fullRows.get(sessionId, row.row_id))) {
      return rows.map(row => {
        if (!row.truncated || row.row_id == null) return row
        const full = this.fullRows.get(sessionId, row.row_id)!
        return { ...row, text: full.text, reasoning: full.reasoning, truncated: false }
      })
    }
    const resumed = await gateway.rpc<Resumed>('session.resume', { session_id: sessionId, ...scope }, 60_000)
    const whole = resumed.messages ?? []
    const byId = new Map(whole.filter(row => row.row_id != null).map(row => [row.row_id!, row]))
    this.fullRows.put(sessionId, truncated.flatMap((row): Array<[number, FullRow]> => {
      const full = row.row_id != null ? byId.get(row.row_id) : undefined
      return full && row.row_id != null
        ? [[row.row_id, { text: full.text ? rewriteAgentMedia(full.text) : full.text ?? null, reasoning: full.reasoning ?? null }]]
        : []
    }))
    return whole
  }

  private async adopt_resumed(threadId: string, resumed: Resumed, profile?: string, options: OpenOptions = {}): Promise<OpenedThread> {
    const sessionId = resumed.session_id
    this.sessionProfiles.set(sessionId, profile)
    this.attached.add(sessionId)
    this.learnFences(sessionId, resumed)
    const existing = this.registry.get(threadId) ?? this.registry.bySession(sessionId)
    this.registry.put({ ...existing, threadId, sessionId, createdAt: existing?.createdAt ?? Date.now(), ...(profile ? { profile } : {}) })
    let activeSubagents: string[] = []
    let pendingSubagents = false
    try {
      const roster = await this.gatewayOf(sessionId).rpc<{ subagents?: { subagent_id?: string; status?: string }[] }>('subagent.list', { session_id: sessionId }, 5_000)
      const children = roster.subagents ?? []
      activeSubagents = children.filter(child => child.status === 'running' && child.subagent_id).map(child => child.subagent_id!)
      pendingSubagents = children.some(child => child.status === 'queued' || child.status === 'running')
    } catch { /* Older gateways may not support the child roster. */ }
    const messages = toAguiMessages(resumed.messages ?? [], sessionId)
    const outputs = messages.some(message => message.role === 'tool' && !message.content) ? this.toolResults.all(sessionId) : {}
    for (const message of messages) {
      if (message.role !== 'tool' || message.content || !message.toolCallId) continue
      const output = outputs[message.toolCallId]
      if (typeof output !== 'string') message.content = ''
      else if (options.lazyTools) { message.content = ''; message.contentPending = true }
      else message.content = output
    }
    return {
      threadId,
      sessionId,
      messages,
      running: resumed.running === true || pendingSubagents,
      info: { ...((resumed.info as Record<string, unknown>) ?? {}), fusion_active: !!existing?.fusion, fusion_workflow: hasFusionWorkflow(resumed.info as Record<string, unknown>), fusion_routing: !!existing?.fusion, active_subagents: activeSubagents },
    }
  }

  /** One cached tool output (the history marked it contentPending). */
  toolResult(sessionId: string, toolCallId: string): string | undefined {
    return this.toolResults.get(sessionId, toolCallId)
  }

  /**
   * A bot is a Hermes profile and its one permanent chat is the session titled exactly "Bot Chat" in that profile.
   * Resolve it by that title every time (never a stored id) and only create it when nothing carries the title.
   */
  async openBot(profile: string, options: OpenOptions = {}): Promise<OpenedThread> {
    const botProfile = profile === 'default' || !profile ? undefined : profile
    // Presence probes (statusOnly: true) must NEVER cold-spawn `hermes -p <bot> gateway attach`
    // Python subprocesses or create sessions for bots the user hasn't opened — doing that for
    // 16 bots at once saturates the host and stalls every other thread/room.
    if (options.statusOnly) {
      const existing = this.peekGatewayForProfile ? this.peekGatewayForProfile(botProfile) : this.gatewayForProfile(botProfile)
      if (!existing || !existing.ready) {
        return { threadId: '', sessionId: '', messages: [], running: false, info: {} }
      }
      const scope = botProfile ? { profile: botProfile } : {}
      try {
        const resumed = await existing.rpc<Resumed>('session.resume', { title: 'Bot Chat', omit_messages: true, ...scope }, 15_000)
        resumed.messages = []
        return this.adopt_resumed(String(resumed.stored_session_id ?? resumed.session_id), resumed, botProfile, options)
      } catch (e) {
        if (/not.?found/i.test(String((e as Error).message))) {
          return { threadId: '', sessionId: '', messages: [], running: false, info: {} }
        }
        throw e
      }
    }
    const gateway = this.gatewayForProfile(botProfile)
    // A bot's own connection is host-scoped: its requests must also name the profile they are for.
    const scope = botProfile ? { profile: botProfile } : {}
    let resumed: Resumed
    try {
      resumed = await gateway.rpc<Resumed>('session.resume', { title: 'Bot Chat', omit_messages: true, ...scope }, 60_000)
    } catch (e) {
      if (!/not.?found/i.test(String((e as Error).message))) throw e
      const created = await gateway.rpc<{ session_id: string }>('session.create', { title: 'Bot Chat', hidden: true, follow_profile_config: true, ...scope })
      resumed = await gateway.rpc<Resumed>('session.resume', { session_id: created.session_id, omit_messages: true, ...scope }, 60_000)
    }
    resumed.messages = options.statusOnly ? [] : await this.rows(gateway, resumed.session_id, scope)
    return this.adopt_resumed(String(resumed.stored_session_id ?? resumed.session_id), resumed, botProfile, options)
  }

  /**
   * Inject text into the running turn's next tool result without interrupting it. The gateway fences this call
   * with the turn's execution generation but its refusal does not name the current one, so try the known
   * generation and the next two (a turn starts at the following generation) and remember the one that lands.
   */
  async steer(threadId: string, text: string): Promise<{ status: string }> {
    const record = this.registry.get(threadId)
    if (!record) throw new Error('unknown thread')
    const sessionId = record.sessionId
    this.bind(record)
    const base = this.fences.get(sessionId)?.generation ?? 0
    let last: unknown
    const tried = new Set<number>()
    for (const generation of [base, base + 1, base + 2, base + 3, base + 4]) {
      const current = Math.max(generation, this.fences.get(sessionId)?.generation ?? 0)
      if (tried.has(current)) continue
      tried.add(current)
      try {
        const result = await this.gatewayOf(sessionId).rpc<{ status: string }>('session.steer', { session_id: sessionId, text, execution_generation: current })
        this.learnFences(sessionId, { execution_generation: current })
        this.registry.put({ ...record, updatedAt: Date.now() })
        return result
      } catch (e) {
        last = e
        const data = (e as { data?: Record<string, unknown> }).data
        if (typeof data?.execution_generation === 'number') this.learnFences(sessionId, data)
        if (!/stale_generation/.test(String((e as Error).message))) throw e
      }
    }
    throw last
  }

  async interrupt(threadId: string): Promise<void> {
    const record = this.registry.get(threadId)
    if (!record) return
    const sessionId = record.sessionId
    this.bind(record)
    const gateway = this.gatewayOf(sessionId)
    let childFailure: unknown
    try {
      // A top-level delegation can outlive its parent's foreground turn.
      // Stop the session-owned children explicitly, before interrupting the
      // lead, so an apparently stopped chat cannot keep working in the background.
      const roster = await gateway.rpc<{ subagents?: { subagent_id?: string; status?: string }[] }>('subagent.list', { session_id: sessionId })
      const active = (roster.subagents ?? []).filter(child => child.subagent_id && ['queued', 'running'].includes(child.status ?? ''))
      for (const child of active) {
        try {
          const result = await gateway.rpc<{ found?: boolean }>('subagent.interrupt', { session_id: sessionId, subagent_id: child.subagent_id })
          if (result.found === false) {
            // It may have completed between the roster and the interrupt.
            const latest = await gateway.rpc<{ subagents?: { subagent_id?: string; status?: string }[] }>('subagent.list', { session_id: sessionId })
            if ((latest.subagents ?? []).some(item => item.subagent_id === child.subagent_id && ['queued', 'running'].includes(item.status ?? ''))) {
              childFailure ??= new Error('A delegated agent could not be stopped. Check its status.')
            }
          }
        } catch (e) { childFailure ??= e }
      }
    } catch (e) {
      // Older gateways may not expose child controls at all. Their ordinary
      // single-agent Stop still works; other failures must be visible.
      if (!/unknown method|method not found|unsupported/i.test(String((e as Error).message))) childFailure = e
    }
    let leadFailure: unknown
    try { await this.interruptLead(sessionId) } catch (e) { leadFailure = e }
    if (childFailure) throw childFailure
    if (leadFailure) throw leadFailure
  }

  private async interruptLead(sessionId: string): Promise<void> {
    const attempt = () =>
      this.gatewayOf(sessionId).rpc('session.interrupt', { session_id: sessionId, execution_generation: this.fences.get(sessionId)?.generation ?? 0 })
    try {
      this.adopt(sessionId, await attempt())
    } catch (e) {
      const data = (e as { data?: Record<string, unknown> }).data
      if (typeof data?.execution_generation === 'number') {
        this.learnFences(sessionId, data)
        this.adopt(sessionId, await attempt())
        return
      }
      if (!/stale_generation/.test(String((e as Error).message))) throw e
      const base = this.fences.get(sessionId)?.generation ?? 0
      let last: unknown = e
      for (const generation of [base + 1, base + 2, base + 3]) {
        try {
          this.adopt(sessionId, await this.gatewayOf(sessionId).rpc('session.interrupt', { session_id: sessionId, execution_generation: generation }))
          return
        } catch (e2) {
          last = e2
          const data2 = (e2 as { data?: Record<string, unknown> }).data
          if (typeof data2?.execution_generation === 'number') this.learnFences(sessionId, data2)
          if (!/stale_generation/.test(String((e2 as Error).message))) throw e2
        }
      }
      throw last
    }
  }

  /** Answer an approval or clarify prompt at the generation it was asked in. */
  async respondPrompt(threadId: string, kind: 'approval' | 'clarify', promptId: string, value: string, generation?: number): Promise<Record<string, unknown>> {
    return this.withSession(threadId, async sessionId => {
      const field = kind === 'approval' ? 'choice' : 'answer'
      const attempt = (gen: number) =>
        this.gatewayOf(sessionId).rpc<Record<string, unknown>>(`${kind}.respond`, { session_id: sessionId, execution_generation: gen, prompt_id: promptId, [field]: value })
      try {
        return await attempt(generation ?? this.fences.get(sessionId)?.generation ?? 0)
      } catch (e) {
        const data = (e as { data?: Record<string, unknown> }).data
        // A refusal naming the current generation means the prompt is from an older turn: do not guess.
        if (typeof data?.execution_generation === 'number') this.learnFences(sessionId, data)
        throw e
      }
    })
  }

  /**
   * Permanently delete a hermes session (`session.mutate` delete takes the whole lineage).
   * Unlike `mutate`, this must NOT go through `ensure()`: for an unknown threadId that would
   * `session.create` a brand-new session instead of touching the real one.
   */
  async deleteSession(sessionId: string): Promise<void> {
    const gateway = this.gatewayForProfile(this.registry.bySession(sessionId)?.profile)
    const call = () =>
      gateway.rpc<Record<string, unknown>>('session.mutate', {
        session_id: sessionId,
        request_id: randomUUID(),
        expected_revision: this.fences.get(sessionId)?.revision ?? 0,
        expected_generation: this.fences.get(sessionId)?.generation ?? 0,
        operation: 'delete',
        payload: {},
      })
    const fenced = async () => {
      try {
        await call()
      } catch (e) {
        const data = (e as { data?: Record<string, unknown> }).data
        if (!data || (typeof data.revision !== 'number' && typeof data.execution_generation !== 'number')) throw e
        this.learnFences(sessionId, data)
        await call()
      }
    }
    const busyGuard = (e: unknown): Error => (e instanceof Error && BUSY.test(e.message) ? statusError(409, 'Stop the reply first.') : e as Error)
    try {
      await fenced()
    } catch (e) {
      if (e instanceof Error && BUSY.test(e.message)) throw busyGuard(e)
      if (!(e instanceof Error) || !GONE.test(e.message)) throw e
      // The session isn't attached on this connection: resume it once to learn the fences, then retry.
      const resumed = await gateway.rpc<Record<string, unknown>>('session.resume', { session_id: sessionId, omit_messages: true }, 60_000)
      this.attached.add(sessionId)
      this.learnFences(sessionId, resumed)
      try {
        await fenced()
      } catch (e2) {
        throw busyGuard(e2)
      }
    }
    this.toolResults.remove(sessionId)
    this.fullRows.remove(sessionId)
    this.rowCache.delete(sessionId)
    for (const rec of this.registry.list()) if (rec.sessionId === sessionId) this.registry.remove(rec.threadId)
    this.fences.delete(sessionId)
    this.attached.delete(sessionId)
    this.sessionProfiles.delete(sessionId)
  }

  /**
   * Acknowledge any indeterminate ("unknown") admission left behind when Hermes restarted mid-turn.
   * Uses the gateway's canonical `prompt.resolve_unknown` RPC so subsequent turns/mutations resume cleanly.
   */
  async resolveUnknown(sessionId: string): Promise<boolean> {
    const gw = this.gatewayOf(sessionId)
    let resumed: Record<string, unknown>
    try {
      resumed = await gw.rpc<Record<string, unknown>>('session.resume', { session_id: sessionId, omit_messages: true }, 30_000)
    } catch {
      return false
    }
    this.attached.add(sessionId)
    this.learnFences(sessionId, resumed)
    const pending = Array.isArray(resumed.pending) ? resumed.pending : []
    let resolvedAny = false
    for (const item of pending) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      if (row.status !== 'unknown') continue
      const admissionId = typeof row.admission_id === 'string' ? row.admission_id : ''
      const gen = typeof row.execution_generation === 'number'
        ? row.execution_generation
        : (typeof resumed.execution_generation === 'number' ? resumed.execution_generation : 0)
      if (!admissionId) continue
      try {
        const ack = await gw.rpc<Record<string, unknown>>('prompt.resolve_unknown', {
          session_id: sessionId,
          admission_id: admissionId,
          execution_generation: gen,
        }, 15_000)
        this.learnFences(sessionId, ack)
        resolvedAny = true
      } catch {
        // Already resolved or moved on.
      }
    }
    return resolvedAny
  }

  /** Fenced `session.mutate`: retries once on stale fences and auto-resolves `unknown_execution`. */
  async mutate(threadId: string, operation: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.withSession(threadId, async sessionId => {
      const attempt = (fences: Fences) =>
        this.gatewayOf(sessionId).rpc<Record<string, unknown>>('session.mutate', {
          session_id: sessionId,
          request_id: randomUUID(),
          expected_revision: fences.revision,
          expected_generation: fences.generation,
          operation,
          payload,
        })
      const attemptWithFenceRetry = async (): Promise<Record<string, unknown>> => {
        try {
          return await attempt(this.fences.get(sessionId) ?? { revision: 0, generation: 0 })
        } catch (e) {
          const data = (e as { data?: Record<string, unknown> }).data
          if (!data || (typeof data.revision !== 'number' && typeof data.execution_generation !== 'number')) throw e
          this.learnFences(sessionId, data)
          return await attempt(this.fences.get(sessionId)!)
        }
      }
      let result: Record<string, unknown>
      try {
        result = await attemptWithFenceRetry()
      } catch (e) {
        if (/unknown_execution/i.test(String((e as Error)?.message ?? '')) && await this.resolveUnknown(sessionId)) {
          result = await attemptWithFenceRetry()
        } else {
          throw e
        }
      }
      this.learnFences(sessionId, result)
      return result
    })
  }

}

/**
 * Opening text of a synthetic user-role row, for transcripts too old to carry display_kind.
 * Duplicated from `_SYNTHETIC_USER_PREFIXES` in the fork's
 * agent/conversation_compression_scaffolding.py (read-only reference) — keep the two in step.
 */
const SYNTHETIC_USER_PREFIXES = [
  '[System: Your previous response was truncated',
  '[System: The previous response was cut off',
  '[System: Your previous tool call',
  '[Your active task list was preserved across context compression]',
  '[IMPORTANT: Background process ',
]

/** Details are capped keeping both the head (the command that ran) and the tail (the diagnostic). */
const MACHINERY_DETAIL_MAX = 20_000

function capMachineryDetail(text: string): string {
  if (text.length <= MACHINERY_DETAIL_MAX) return text
  const head = 4_000
  const tail = MACHINERY_DETAIL_MAX - head
  return `${text.slice(0, head)}\n…(${text.length - MACHINERY_DETAIL_MAX} characters cut)…\n${text.slice(-tail)}`
}

/** The first line as a dim summary: brackets and whitespace collapsed, capped at 100 characters. */
function firstLineSummary(text: string): string {
  let line = ''
  for (const candidate of text.split('\n')) {
    if (candidate.trim()) { line = candidate.trim(); break }
  }
  if (line.startsWith('[')) line = line.slice(1)
  if (line.endsWith(']')) line = line.slice(0, -1)
  line = line.replace(/\s+/g, ' ').trim()
  return line.length > 100 ? `${line.slice(0, 97)}…` : line
}

/** One dim line for a machinery row: the upstream compact title when the row carries one. */
function machinerySummary(kind: string | null | undefined, text: string, displayText: unknown): string {
  if (typeof displayText === 'string' && displayText.trim()) return displayText.trim()
  const first = text.trimStart().split('\n', 1)[0] ?? ''
  const processNotice = kind === 'process_complete' || (!kind && first.startsWith('[IMPORTANT: Background process'))
  if (processNotice) {
    const batch = /^\[IMPORTANT: (\d+) background processes completed/i.exec(first)
    if (batch) return `${batch[1]} background processes finished`
    if (/terminated by/i.test(first)) return 'Background process terminated'
    if (/marked lost|lost because/i.test(first)) return 'Background process lost'
    if (/matched watch pattern/i.test(first)) return 'Background process watch matched'
    const exit = /exit code (-?\d+)/i.exec(first)
    if (exit) return exit[1] === '0' ? 'Background process finished' : 'Background process failed'
    if (/completed normally/i.test(first)) return 'Background process finished'
    return 'Background process update'
  }
  if (kind === 'async_delegation_complete') {
    const status = /^Status:\s*(\w+)/im.exec(text)?.[1]?.toLowerCase()
    return !status || status === 'completed' || status === 'success' ? 'Subagent task completed' : 'Subagent task failed'
  }
  if (kind === 'plugin_card') return 'A plugin posted a card'
  // internal_notification and the old scaffolding rows: their first line is the least bad summary.
  return firstLineSummary(text) || 'Background notice'
}

/** Hermes transcript rows → AG-UI messages the app renders with its normal pipeline. */
export function toAguiMessages(rows: TranscriptRow[], sessionId = ''): AguiHistoryMessage[] {
  const out: AguiHistoryMessage[] = []
  let lastWidgetId: string | null = null
  rows.forEach((row, i) => {
    const id = `h-${row.row_id ?? i}`
    const text = typeof row.text === 'string' ? row.text : typeof row.content === 'string' ? row.content : ''
    const ts = typeof row.timestamp === 'number' ? row.timestamp : undefined
    const reactions = normalizeReactions(row.display_metadata?.reactions)
    const reacted = reactions.length ? { reactions } : {}
    // 'hidden' rows (a heartbeat wake) are for the model only; no surface paints them.
    if (row.display_kind === 'hidden') return
    // Machinery: a gateway-injected notice. The user never typed it, so it renders as one dim
    // system line with the payload behind an expand — not as a chat bubble. Rows too old for
    // display_kind are recognised by the synthetic opening text (user rows only: an assistant
    // quoting one of these prefixes in a reply is genuine assistant output).
    const machinery = row.display_kind != null
      ? MACHINERY_DISPLAY_KINDS.has(row.display_kind)
      : row.role === 'user' && SYNTHETIC_USER_PREFIXES.some(prefix => text.trimStart().startsWith(prefix))
    if (machinery && row.role === 'user') {
      const detail = capMachineryDetail(text.trim())
      out.push({
        id,
        role: 'system',
        tone: 'machinery',
        summary: machinerySummary(row.display_kind, text, row.display_metadata?.display_text),
        detail,
        ts,
      })
      return
    }
    if (row.role === 'user') {
      lastWidgetId = null
      if (text.trim()) out.push({ id, role: 'user', content: text, ts, ...reacted })
    } else if (row.role === 'assistant') {
      if (row.reasoning?.trim()) out.push({ id: `${id}-r`, role: 'reasoning', content: row.reasoning, ts })
      if (text.trim()) {
        // Live runs turn ```ui-spec / ```widget / ::widget blocks into activities; do the same for stored text.
        // Deliverable MEDIA: tags first become frange-media: links, as in the stream.
        const pieces = splitStoredText(rewriteAgentMedia(text), { fallbackWidgetId: () => lastWidgetId })
        let plain = ''
        let n = 0
        const flush = () => {
          if (plain.trim()) out.push({ id: n === 0 ? id : `${id}-p${n}`, role: 'assistant', content: plain.trim(), ts, ...(n === 0 ? reacted : {}) })
          plain = ''
          n += 1
        }
        for (const piece of pieces) {
          if (piece.kind === 'text') plain += piece.text
          else {
            flush()
            out.push({ id: `${id}-ui${piece.index}`, role: 'activity', activityType: 'open-generative-ui', activityContent: piece.content, ts })
          }
        }
        flush()
      }
    } else if (row.role === 'tool') {
      // A reaction shows as the emoji on its message, not as a tool call.
      if (row.name === REACT_TOOL) return
      if (row.name === 'widget') {
        const wid = extractWidgetId(text)
        if (wid) lastWidgetId = wid
      }
      const callId = row.tool_call_id || `${id}-t`
      const args = row.args ?? (row.context ? { context: row.context } : {})
      out.push({
        id,
        role: 'assistant',
        ts,
        toolCalls: [{ id: callId, type: 'function', function: { name: row.name ?? 'tool', arguments: JSON.stringify(args) } }],
      })
      out.push({ id: `${id}-res`, role: 'tool', toolCallId: callId, content: formatToolOutput(text, 20_000) })
      if (isBrowserToolName(row.name)) {
        const card = buildBrowserCompleteActivity(sessionId, text, {
          label: extractBrowserLabel(args),
          url: extractBrowserUrlHint(args),
          ts,
        })
        if (card.snapshotUrl || card.url || card.title) {
          out.push({
            id: `${id}-browser`,
            role: 'activity',
            activityType: 'hermes-browser-live',
            activityContent: card,
            ts,
          })
        }
      }
    }
  })
  return out
}
