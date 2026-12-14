import { useEffect, useInitData, useMemo, useReducer, useRef, useState } from '@lynx-js/react'
import { Input, KeyboardAwareResponder, KeyboardAwareRoot, KeyboardAwareTrigger, List } from '@lynx-js/lynx-ui'
import { configStore, createBridgeClient, threadStore, type BridgeConfig } from './data/index.js'
import { Diagnostics } from './ui/Diagnostics.js'
import { chatReducer, historyToSegments, initialChatState } from './ui/store.js'
import { LaunchLockup } from './brand/LaunchLockup.js'
import { ConversationLoading } from './brand/ConversationLoading.js'
import { PhaseLoop } from './brand/PhaseLoop.js'
import { brandDateLabel, showPhaseLoop } from './brand/motion-state.js'

const colors = {
  bg: '#121110',
  raised: '#232220',
  border: '#302E2B',
  text: '#D6D3C8',
  bright: '#EFEBDF',
  dim: '#9A978D',
  faint: '#8A8780',
  blue: '#8DB8E8',
  error: '#E07B6A',
  ok: '#84C48B',
}

/** The bridge listens here by default; on a phone this is the PC's LAN or Tailscale address. */
const DEFAULT_URL = 'http://127.0.0.1:8787'

/**
 * The native shell hosts one page per tab and names it in init data (`chats`, `bots`, `activity`).
 * Only Chats exists so far; the other tabs say so plainly instead of rendering a second, separate
 * copy of the chat (each tab is its own engine, so a copy would have its own connection and draft).
 */
export function App() {
  const route = (useInitData() as { route?: string }).route ?? 'chats'
  if (route === 'bots') return <Placeholder title="Bots" copy="Your bots, their presence and settings arrive in a later milestone." />
  if (route === 'activity') return <Placeholder title="Activity" copy="Automations and running work arrive in a later milestone." />
  return <Chat />
}

function Placeholder({ title, copy }: { title: string; copy: string }) {
  return (
    <view style={styles.placeholder}>
      <text style={styles.overline}>INTERFRANGE</text>
      <text style={styles.title}>{title}</text>
      <text style={styles.emptyCopy}>{copy}</text>
    </view>
  )
}

function Chat() {
  const [config, setConfig] = useState<BridgeConfig | null>(() => configStore.load())
  const [tab, setTab] = useState<'chat' | 'diagnostics'>('chat')
  const [state, dispatch] = useReducer(chatReducer, initialChatState)
  const [draft, setDraft] = useState('')
  const [online, setOnline] = useState(false)
  const [connectionError, setConnectionError] = useState<string | null>(null)
  const [threadId] = useState(() => threadStore.load() ?? threadStore.fresh())
  const [hydrating, setHydrating] = useState(false)

  const client = useMemo(() => (config ? createBridgeClient(config) : null), [config])

  // Reachability is the one thing worth knowing before typing into an empty screen.
  useEffect(() => {
    if (!client) return
    let live = true
    client
      .health()
      .then(() => live && setOnline(true))
      .catch((error) => {
        if (!live) return
        setOnline(false)
        setConnectionError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      live = false
    }
  }, [client])

  // Resume the last conversation: open the persisted thread and hydrate the transcript
  // from stored history. The loader shows only while this is in flight and the transcript
  // is empty; a thread that no longer exists just leaves the normal empty state.
  useEffect(() => {
    if (!client) return
    let live = true
    setHydrating(true)
    client
      .openThread(threadId, { lazyTools: true })
      .then((result) => {
        if (!live) return
        const open = result as { messages?: Array<Parameters<typeof historyToSegments>[0][number]>; running?: boolean } | null
        if (open && Array.isArray(open.messages) && open.messages.length > 0) {
          dispatch({ type: 'hydrate', segments: historyToSegments(open.messages), running: Boolean(open.running) })
        }
      })
      .catch((error: unknown) => {
        if (!live) return
        const status = (error as { status?: number }).status
        if (status !== 404) setConnectionError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (live) setHydrating(false)
      })
    return () => {
      live = false
    }
  }, [client, threadId])

  const send = () => {
    const text = draft.trim()
    if (!text || !client || state.running) return
    dispatch({ type: 'send', text })
    setDraft('')

    const runId = `run-${Date.now()}`
    const replyId = `a-${runId}`
    let replyStarted = false

    client
      .run(threadId, text, runId, {
        onEvent: ({ type, data }) => {
          const event = (data ?? {}) as Record<string, unknown>
          // The bridge frames some events as `event: <name>` and others inside `data.type`.
          const kind = typeof event.type === 'string' ? event.type : type
          switch (kind) {
            case 'TEXT_MESSAGE_CONTENT': {
              if (!replyStarted) {
                replyStarted = true
                dispatch({ type: 'append', segment: { id: replyId, kind: 'message', role: 'assistant', text: '', streaming: true } })
              }
              dispatch({ type: 'delta', id: replyId, text: String(event.delta ?? '') })
              break
            }
            case 'THINKING_TEXT_MESSAGE_CONTENT':
            case 'REASONING_MESSAGE_CONTENT':
              dispatch({ type: 'delta', id: `${runId}-think`, text: String(event.delta ?? '') })
              break
            case 'TOOL_CALL_START':
              dispatch({ type: 'tool', id: String(event.toolCallId ?? `${runId}-tool`), name: String(event.toolCallName ?? 'tool') })
              break
            case 'TOOL_CALL_END':
            case 'TOOL_CALL_RESULT':
              dispatch({ type: 'toolResult', id: String(event.toolCallId ?? ''), result: String(event.content ?? 'done') })
              break
            case 'RUN_ERROR':
              dispatch({ type: 'error', text: String(event.message ?? 'The run failed.') })
              break
            case 'RUN_FINISHED':
              dispatch({ type: 'finish' })
              break
            default:
              break
          }
        },
      })
      .catch((error) => dispatch({ type: 'error', text: error instanceof Error ? error.message : String(error) }))
      .finally(() => dispatch({ type: 'finish' }))
  }

  const stop = () => {
    dispatch({ type: 'stop' })
    void client?.interrupt(threadId).catch(() => {})
  }

  if (!config) {
    return <ConnectScreen onConnected={(next) => { configStore.save(next); setConfig(next) }} />
  }

  if (tab === 'diagnostics') {
    return (
      <view style={styles.diagnostics}>
        <view style={styles.nav}>
          <text bindtap={() => setTab('chat')} style={styles.navAction}>
            ‹  Chat
          </text>
          <text style={styles.navTitle}>Diagnostics</text>
        </view>
        <Diagnostics />
      </view>
    )
  }

  return (
    <view style={styles.screen}>
      <view style={styles.header}>
        <view>
          <text style={styles.overline}>INTERFRANGE</text>
          <text style={styles.title}>Hermes</text>
        </view>
        <view style={styles.connection}>
          <view style={{ ...styles.offlineDot, backgroundColor: online ? colors.ok : colors.faint }} />
          <text style={styles.offline}>{online ? 'Connected' : 'Offline'}</text>
        </view>
      </view>

      {connectionError && !online ? (
        <view style={styles.banner}>
          <text style={styles.bannerText}>{connectionError}</text>
          <text bindtap={() => setConfig(null)} style={styles.bannerAction}>
            Change bridge
          </text>
        </view>
      ) : null}

      <view id="chat-backdrop" flatten={false} style={styles.messages}>
        <List listId="chat-transcript" listType="single" spanCount={1} scrollOrientation="vertical" useRefactorList={true} bounces={false} style={styles.transcript}>
          {state.segments.length === 0 ? (
            <list-item key="empty" item-key="empty" style={styles.row}>
              <view style={styles.empty}>
                {hydrating ? (
                  <ConversationLoading active={true} />
                ) : (
                  <>
                    <LaunchLockup settle={state.segments.length > 0} />
                    <text style={styles.dateLabel}>{brandDateLabel(new Date())}</text>
                    <text style={styles.offlineNote}>{online ? 'Ask anything to begin.' : 'Waiting for the bridge.'}</text>
                  </>
                )}
              </view>
            </list-item>
          ) : (
            state.segments.map((segment) =>
              segment.kind === 'message' ? (
                <list-item key={segment.id} item-key={segment.id} style={styles.row}>
                  <view style={segment.role === 'user' ? styles.userWrap : styles.assistantWrap}>
                    {segment.role !== 'user' ? <text style={styles.segmentLabel}>{segment.role === 'reasoning' ? 'THINKING' : 'HERMES'}</text> : null}
                    <text style={segment.role === 'user' ? styles.userText : segment.role === 'reasoning' ? styles.reasoning : styles.assistantText}>{segment.text}</text>
                  </view>
                </list-item>
              ) : (
                <list-item key={segment.id} item-key={segment.id} style={styles.row}>
                  <view style={styles.toolCard}>
                    <text style={styles.toolName}>{segment.prompt ? 'Approval requested' : segment.name}</text>
                    <text style={styles.toolResult}>{segment.result || 'Working…'}</text>
                  </view>
                </list-item>
              ),
            )
          )}
          {showPhaseLoop(state) ? (
            <list-item key="waiting" item-key="waiting" style={styles.row}>
              <view style={styles.thinking}>
                <PhaseLoop label="hermes is working" />
                <text style={styles.thinkingText}>working on your machine…</text>
              </view>
            </list-item>
          ) : null}
        </List>
      </view>

      {state.error ? <text style={styles.errorText}>{state.error}</text> : null}

      <view style={styles.composerGlassWrap}>
        <blur-view blur-effect="glass" glass-style="regular" glass-interactive={true} spacing={12} android-capture-target="chat-backdrop" flatten={false} style={styles.composerGlass} />
        <KeyboardAwareRoot>
          <KeyboardAwareResponder style={styles.composer}>
            <view style={styles.composerBox}>
              <KeyboardAwareTrigger style={styles.inputWrap}>
                <Input value={draft} onInput={(value: string) => setDraft(value)} placeholder="Message your agent…" confirmType="send" onConfirm={send} style={styles.input} />
              </KeyboardAwareTrigger>
              <text bindtap={() => (state.running ? stop() : send())} style={draft.trim() || state.running ? styles.sendActive : styles.sendDisabled}>
                {state.running ? '■' : '↑'}
              </text>
            </view>
            <view style={styles.composerFoot}>
              <text style={styles.footText}>PRIVATE · RUNNING ON YOUR MACHINE</text>
              <text bindtap={() => setTab('diagnostics')} style={styles.footLink}>
                Bridge status
              </text>
            </view>
          </KeyboardAwareResponder>
        </KeyboardAwareRoot>
      </view>
    </view>
  )
}

/**
 * The one screen before the app is useful. It doubles as the answer to "why is nothing working":
 * the health call runs on Connect, so a wrong address or token says so immediately instead of
 * looking like an empty chat.
 */
function ConnectScreen({ onConnected }: { onConnected: (config: BridgeConfig) => void }) {
  const [baseUrl, setBaseUrl] = useState(DEFAULT_URL)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connect = () => {
    const url = baseUrl.trim().replace(/\/+$/, '')
    const clean = token.trim()
    if (!url || !clean || busy) return
    setBusy(true)
    setError(null)
    const candidate = { baseUrl: url, token: clean }
    createBridgeClient(candidate)
      .health()
      .then(() => onConnected(candidate))
      .catch((failure) => setError(failure instanceof Error ? failure.message : String(failure)))
      .finally(() => setBusy(false))
  }

  return (
    <view style={styles.connectScreen}>
      <view style={styles.connectHead}>
        <LaunchLockup width={200} />
        <text style={styles.connectTitle}>Connect your bridge</text>
        <text style={styles.connectCopy}>The address and token from the PC running Interfrange. Nothing leaves your network.</text>
      </view>

      <view style={styles.field}>
        <text style={styles.fieldLabel}>ADDRESS</text>
        <Input value={baseUrl} onInput={(value: string) => setBaseUrl(value)} placeholder="http://192.168.1.10:8787" style={styles.fieldInput} />
      </view>
      <view style={styles.field}>
        <text style={styles.fieldLabel}>TOKEN</text>
        <Input value={token} onInput={(value: string) => setToken(value)} placeholder="from ~/.hermes-companion/bridge.json" style={styles.fieldInput} />
      </view>

      {error ? <text style={styles.errorText}>{error}</text> : null}

      <text bindtap={connect} style={busy ? styles.connectButtonBusy : styles.connectButton}>
        {busy ? 'Checking…' : 'Connect'}
      </text>
      <text style={styles.connectFoot}>PRIVATE · SAME MACHINE OR YOUR OWN NETWORK</text>
    </view>
  )
}

const styles = {
  screen: { display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: colors.bg, paddingTop: '18px', paddingLeft: '20px', paddingRight: '20px', paddingBottom: '12px' },
  header: { display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '18px', borderBottomWidth: '1px', borderBottomColor: colors.border },
  overline: { fontSize: '9px', fontFamily: 'monospace', letterSpacing: '1.6px', color: colors.faint },
  title: { fontSize: '22px', fontWeight: '600', color: colors.bright, marginTop: '3px' },
  connection: { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '7px', padding: '8px', backgroundColor: colors.raised, borderRadius: '999px' },
  offlineDot: { width: '6px', height: '6px', borderRadius: '99px' },
  offline: { fontSize: '11px', color: colors.dim },
  banner: { display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginTop: '10px', padding: '10px', backgroundColor: colors.raised, borderRadius: '10px', borderWidth: '1px', borderColor: colors.border },
  bannerText: { flex: 1, fontSize: '11px', lineHeight: '16px', color: colors.dim },
  bannerAction: { fontSize: '11px', color: colors.blue },
  row: { display: 'flex', flexDirection: 'column', width: '100%' },
  messages: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: '0px' },
  transcript: { flex: 1, width: '100%' },
  empty: { display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: '78px', paddingLeft: '14px', paddingRight: '14px' },
  orbit: { display: 'flex', width: '58px', height: '58px', borderRadius: '99px', borderWidth: '1px', borderColor: '#45433D', alignItems: 'center', justifyContent: 'center', marginBottom: '24px' },
  orbitDot: { width: '15px', height: '15px', borderRadius: '99px', backgroundColor: colors.blue },
  emptyTitle: { fontSize: '20px', fontWeight: '600', color: colors.bright, textAlign: 'center' },
  emptyCopy: { fontSize: '14px', lineHeight: '21px', color: colors.dim, marginTop: '10px' },
  emptyCopyCentered: { fontSize: '14px', lineHeight: '21px', color: colors.dim, textAlign: 'center', marginTop: '10px' },
  offlineNote: { fontSize: '12px', color: colors.faint, textAlign: 'center', marginTop: '24px' },
  dateLabel: { fontSize: '11px', fontFamily: 'monospace', color: colors.dim, textAlign: 'center', marginTop: '18px' },
  userWrap: { alignSelf: 'flex-end', maxWidth: '88%', marginTop: '18px', padding: '12px', backgroundColor: colors.raised, borderRadius: '16px' },
  assistantWrap: { marginTop: '18px', paddingRight: '10px' },
  segmentLabel: { fontSize: '9px', fontFamily: 'monospace', color: colors.faint, marginBottom: '7px' },
  userText: { fontSize: '15px', lineHeight: '22px', color: colors.text },
  assistantText: { fontSize: '15px', lineHeight: '23px', color: colors.text },
  reasoning: { fontSize: '13px', lineHeight: '20px', color: colors.dim },
  toolCard: { marginTop: '14px', padding: '13px', backgroundColor: colors.raised, borderRadius: '12px', borderWidth: '1px', borderColor: colors.border },
  toolName: { fontSize: '13px', fontFamily: 'monospace', color: colors.blue },
  toolResult: { fontSize: '13px', lineHeight: '19px', color: colors.dim, marginTop: '7px' },
  thinking: { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px', marginTop: '18px' },
  liveDot: { width: '6px', height: '6px', borderRadius: '99px', backgroundColor: colors.blue },
  thinkingText: { fontSize: '12px', color: colors.dim },
  errorText: { fontSize: '12px', lineHeight: '18px', color: colors.error, marginTop: '10px' },
  composerGlassWrap: { position: 'relative', marginTop: '8px', marginBottom: '4px' },
  composerGlass: { position: 'absolute', top: '0px', left: '0px', right: '0px', bottom: '0px', borderRadius: '18px' },
  composer: { display: 'flex', flexDirection: 'column', paddingTop: '12px', paddingLeft: '10px', paddingRight: '10px', paddingBottom: '8px' },
  composerBox: { position: 'relative', padding: '9px', paddingRight: '51px', backgroundColor: colors.raised, borderRadius: '15px', borderWidth: '1px', borderColor: colors.border },
  inputWrap: { width: '100%' },
  input: { width: '100%', height: '36px', fontSize: '15px', color: colors.text, backgroundColor: 'transparent', padding: '7px' },
  sendActive: { position: 'absolute', right: '9px', bottom: '9px', width: '34px', height: '34px', lineHeight: '34px', textAlign: 'center', color: colors.bg, backgroundColor: colors.blue, borderRadius: '99px', fontSize: '18px', fontWeight: '600' },
  sendDisabled: { position: 'absolute', right: '9px', bottom: '9px', width: '34px', height: '34px', lineHeight: '34px', textAlign: 'center', color: colors.faint, backgroundColor: '#34322E', borderRadius: '99px', fontSize: '18px' },
  composerFoot: { display: 'flex', flexDirection: 'row', justifyContent: 'space-between', paddingTop: '10px' },
  footText: { fontSize: '8px', fontFamily: 'monospace', letterSpacing: '0.7px', color: colors.faint },
  footLink: { fontSize: '10px', color: colors.dim },
  diagnostics: { display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: colors.bg },
  placeholder: { display: 'flex', flexDirection: 'column', gap: '8px', height: '100%', backgroundColor: colors.bg, padding: '24px', paddingTop: '40px' },
  nav: { display: 'flex', flexDirection: 'row', justifyContent: 'space-between', padding: '18px' },
  navAction: { fontSize: '14px', color: colors.blue },
  navTitle: { fontSize: '14px', color: colors.bright },
  connectScreen: { display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: colors.bg, padding: '24px', gap: '18px' },
  connectHead: { display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '40px', paddingBottom: '10px' },
  connectTitle: { fontSize: '26px', fontWeight: '600', color: colors.bright },
  connectCopy: { fontSize: '14px', lineHeight: '21px', color: colors.dim },
  field: { display: 'flex', flexDirection: 'column', gap: '7px' },
  fieldLabel: { fontSize: '9px', fontFamily: 'monospace', letterSpacing: '1.4px', color: colors.faint },
  fieldInput: { width: '100%', height: '44px', fontSize: '15px', color: colors.text, backgroundColor: colors.raised, borderRadius: '12px', padding: '11px', borderWidth: '1px', borderColor: colors.border },
  connectButton: { height: '48px', lineHeight: '48px', textAlign: 'center', fontSize: '16px', fontWeight: '600', color: colors.bg, backgroundColor: colors.blue, borderRadius: '14px', marginTop: '6px' },
  connectButtonBusy: { height: '48px', lineHeight: '48px', textAlign: 'center', fontSize: '16px', fontWeight: '600', color: colors.faint, backgroundColor: '#34322E', borderRadius: '14px', marginTop: '6px' },
  connectFoot: { fontSize: '9px', fontFamily: 'monospace', letterSpacing: '0.8px', color: colors.faint, textAlign: 'center', marginTop: 'auto', paddingBottom: '8px' },
} as const