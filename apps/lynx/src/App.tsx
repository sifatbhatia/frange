import { useEffect, useGlobalProps, useInitData, useMemo, useReducer, useRef, useState } from '@lynx-js/react'
import { Input, KeyboardAwareResponder, KeyboardAwareRoot, KeyboardAwareTrigger } from '@lynx-js/lynx-ui'
import type { InputRef } from '@lynx-js/lynx-ui'
import { configStore, createBridgeClient, scanPairingCodeNative, threadStore, type BridgeConfig } from './data/index.js'
import { parsePairingLink } from './data/pairing.js'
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
  const draftRef = useRef('')
  const composerInputRef = useRef<InputRef>(null)
  const [hasDraft, setHasDraft] = useState(false)
  const [online, setOnline] = useState(false)
  const [connectionError, setConnectionError] = useState<string | null>(null)
  const [threadId] = useState(() => threadStore.load() ?? threadStore.fresh())
  const [hydrating, setHydrating] = useState(false)

  const client = useMemo(() => (config ? createBridgeClient(config) : null), [config])

  // Pairing deep links arrive as init data on cold start and as global props afterwards.
  const initData = useInitData() as { pairLink?: string }
  const globalProps = useGlobalProps() as { pairLink?: string } | undefined
  const pairLink = globalProps?.pairLink ?? initData.pairLink ?? null
  useEffect(() => {
    if (!pairLink) return
    const parsed = parsePairingLink(pairLink)
    if (!parsed) return
    const candidate: BridgeConfig = { baseUrl: parsed.baseURL, token: parsed.token }
    createBridgeClient(candidate)
      .health()
      .then(() => {
        configStore.save(candidate)
        setConfig(candidate)
      })
      .catch(() => {
        // A link that does not pass the health check is ignored quietly; the user can still pair manually.
      })
  }, [pairLink])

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

  // Keep the newest line in view while a reply streams.
  const lastText = state.segments.length ? state.segments[state.segments.length - 1] : null
  const scrollKey = `${state.segments.length}:${lastText && lastText.kind === 'message' ? lastText.text.length : lastText?.result.length ?? 0}:${state.running}`
  useEffect(() => {
    if (state.segments.length === 0) return
    lynx
      .createSelectorQuery()
      .select('#chat-transcript')
      .invoke({ method: 'scrollTo', params: { index: state.segments.length + (showPhaseLoop(state) ? 1 : 0), smooth: false } })
      .exec()
  }, [scrollKey])

  const send = () => {
    const text = draftRef.current.trim()
    if (!text || !client || state.running) return
    dispatch({ type: 'send', text })
    draftRef.current = ''
    void composerInputRef.current?.setValue('')
    setHasDraft(false)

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
    return <OnboardingScreen onConnected={(next) => { configStore.save(next); setConfig(next) }} />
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
        <text style={styles.title}>hermes</text>
        <view style={styles.connection}>
          <view style={{ ...styles.offlineDot, backgroundColor: online ? colors.blue : colors.error }} />
          <text style={styles.offline}>{online ? 'connected' : 'reconnecting…'}</text>
        </view>
      </view>

      {connectionError && !online ? (
        <view style={styles.banner}>
          <text style={styles.bannerText}>{connectionError}</text>
          <text bindtap={() => setConfig(null)} style={styles.bannerAction}>
            change bridge
          </text>
        </view>
      ) : null}

      <view id="chat-backdrop" flatten={false} style={styles.messages}>
        {state.segments.length === 0 ? (
          <view style={styles.empty}>
            {hydrating ? (
              <ConversationLoading active={true} />
            ) : (
              <>
                <LaunchLockup settle={state.segments.length > 0} />
                <text style={styles.dateLabel}>{brandDateLabel(new Date())}</text>
                {online ? null : <text style={styles.offlineNote}>waiting for the bridge</text>}
              </>
            )}
          </view>
        ) : (
        <scroll-view id="chat-transcript" scroll-orientation="vertical" bounces={false} scroll-bar-enable={false} style={styles.transcript}>
          {(
            state.segments.map((segment) =>
              segment.kind === 'message' ? (
                <view key={segment.id} style={styles.row}>
                  {segment.role === 'user' ? (
                    <view style={styles.userLine}>
                      <text style={styles.userMarker}>›</text>
                      <text style={styles.userText}>{segment.text}</text>
                    </view>
                  ) : (
                    <view style={styles.assistantWrap}>
                      {segment.role === 'reasoning' ? <text style={styles.segmentLabel}>thinking</text> : null}
                      <text style={segment.role === 'reasoning' ? styles.reasoning : styles.assistantText}>{segment.text}</text>
                    </view>
                  )}
                </view>
              ) : (
                <view key={segment.id} style={styles.row}>
                  <view style={styles.toolCard}>
                    <text style={styles.toolName}>{segment.prompt ? 'approval requested' : segment.name}</text>
                    {segment.result || segment.status === 'running' ? <text style={styles.toolResult} text-maxline="3">{segment.result || 'working…'}</text> : null}
                  </view>
                </view>
              ),
            )
          )}
          {showPhaseLoop(state) ? (
            <view key="waiting" style={styles.row}>
              <view style={styles.thinking}>
                <PhaseLoop label="hermes is working" />
                <text style={styles.thinkingText}>working on your machine…</text>
              </view>
            </view>
          ) : null}
          <view style={styles.transcriptEnd} />
        </scroll-view>
        )}
      </view>

      {state.error ? <text style={styles.errorText}>{state.error}</text> : null}

      <view style={styles.composerWrap}>
      <KeyboardAwareRoot>
        <KeyboardAwareResponder style={styles.composer}>
          <view style={styles.composerRow}>
            <text style={styles.userMarker}>›</text>
            <KeyboardAwareTrigger style={styles.inputWrap}>
              <Input ref={composerInputRef} maxLength={100000} defaultValue="" onInput={(value: string) => { draftRef.current = value; setHasDraft(value.trim().length > 0) }} placeholder="say something to hermes" confirmType="send" onConfirm={send} style={styles.input} />
            </KeyboardAwareTrigger>
            <text bindtap={() => (state.running ? stop() : send())} style={hasDraft || state.running ? styles.sendActive : styles.sendDisabled}>
              {state.running ? 'stop' : 'send'}
            </text>
          </view>
          <view style={styles.composerFoot}>
            <text style={styles.footText}>private · runs on your pc</text>
            <text bindtap={() => setTab('diagnostics')} style={styles.footLink}>
              bridge status
            </text>
          </view>
        </KeyboardAwareResponder>
      </KeyboardAwareRoot>
      </view>
    </view>
  )
}

const QR_GLYPH =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21">' +
  '<path fill="#8DB8E8" fill-rule="evenodd" d="M0 0h7v7H0zM1 1h5v5H1zM14 0h7v7h-7zM15 1h5v5h-5zM0 14h7v7H0zM1 15h5v5H1z"/>' +
  '<path fill="#8DB8E8" d="M2 2h3v3H2zM16 2h3v3h-3zM2 16h3v3H2z"/></svg>'

/**
 * Onboarding — the first view when unpaired, where the cold-launch lockup animation plays.
 * Scanning the pairing code the PC shows is the primary path; manual address entry is the
 * fallback. The health check runs before any config is saved, so a wrong address or token
 * says so immediately instead of looking like an empty chat.
 */
function OnboardingScreen({ onConnected }: { onConnected: (config: BridgeConfig) => void }) {
  const baseUrlRef = useRef(DEFAULT_URL)
  const tokenRef = useRef('')
  const [manual, setManual] = useState(false)
  const [cameraMissing, setCameraMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connectCandidate = (candidate: BridgeConfig) => {
    if (busy) return
    setBusy(true)
    setError(null)
    createBridgeClient(candidate)
      .health()
      .then(() => onConnected(candidate))
      .catch((failure) => setError(failure instanceof Error ? failure.message : String(failure)))
      .finally(() => setBusy(false))
  }

  const scan = () => {
    if (busy) return
    const started = scanPairingCodeNative((text) => {
      if (!text) {
        setCameraMissing(true)
        return
      }
      const parsed = parsePairingLink(text)
      if (!parsed) {
        setError('That code did not look like a pairing code. Scan the one shown on your PC.')
        return
      }
      connectCandidate({ baseUrl: parsed.baseURL, token: parsed.token })
    })
    if (!started) setCameraMissing(true)
  }

  const connectManual = () => {
    const url = baseUrlRef.current.trim().replace(/\/+$/, '')
    const clean = tokenRef.current.trim()
    if (!url || !clean || busy) return
    connectCandidate({ baseUrl: url, token: clean })
  }

  return (
    <view style={styles.onboard}>
      <view style={styles.onboardLockup}>
        <LaunchLockup width={220} />
      </view>

      <text style={styles.onboardTagline}>pair with the bridge on your pc to begin.</text>

      <view style={styles.onboardSteps}>
        {['open interfrange on your pc', 'settings → pair a phone', 'scan the code'].map((step, index) => (
          <view key={step} style={index === 0 ? styles.onboardStepFirst : styles.onboardStep}>
            <text style={styles.onboardStepNumber}>{`0${index + 1}`}</text>
            <text style={styles.onboardStepText}>{step}</text>
          </view>
        ))}
      </view>

      <view bindtap={scan} style={styles.onboardRow}>
        <svg content={QR_GLYPH} style={styles.onboardGlyph} />
        <text style={styles.onboardRowLabel}>{busy ? 'checking…' : 'scan pairing code'}</text>
      </view>

      {cameraMissing ? <text style={styles.onboardNote}>camera not available — enter the address instead</text> : null}

      {!manual ? (
        <text bindtap={() => setManual(true)} style={styles.onboardManualLink}>
          enter address instead
        </text>
      ) : (
        <view style={styles.onboardManual}>
          <view style={styles.field}>
            <text style={styles.fieldLabel}>ADDRESS</text>
            <Input maxLength={2048} defaultValue={DEFAULT_URL} onInput={(value: string) => { baseUrlRef.current = value }} placeholder="http://192.168.1.10:8787" style={styles.fieldInput} />
          </view>
          <view style={styles.field}>
            <text style={styles.fieldLabel}>TOKEN</text>
            <Input maxLength={2048} defaultValue="" onInput={(value: string) => { tokenRef.current = value }} placeholder="from ~/.hermes-companion/bridge.json" style={styles.fieldInput} />
          </view>
          <view bindtap={connectManual} style={styles.onboardRow}>
            <text style={styles.onboardRowLabel}>{busy ? 'checking…' : 'connect'}</text>
          </view>
        </view>
      )}

      {error ? <text style={styles.errorText}>{error}</text> : null}

      <text style={styles.onboardFoot}>private · same machine or your own network</text>
    </view>
  )
}

const styles = {
  screen: { display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: colors.bg, paddingTop: '14px', paddingLeft: '20px', paddingRight: '20px', paddingBottom: '14px' },
  header: { display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0, height: '36px', paddingBottom: '12px', borderBottomWidth: '1px', borderBottomColor: colors.border },
  overline: { fontSize: '9px', fontFamily: 'monospace', letterSpacing: '1.6px', color: colors.faint },
  title: { fontSize: '15px', fontWeight: '500', color: colors.bright },
  connection: { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '7px' },
  offlineDot: { width: '6px', height: '6px', borderRadius: '99px' },
  offline: { fontSize: '11px', fontFamily: 'monospace', color: colors.dim },
  banner: { display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: '12px', paddingTop: '10px', paddingBottom: '10px', borderBottomWidth: '1px', borderBottomColor: colors.border },
  bannerText: { flexGrow: 1, flexShrink: 1, flexBasis: '0px', fontSize: '11px', lineHeight: '16px', color: colors.dim },
  bannerAction: { fontSize: '11px', color: colors.blue },
  row: { display: 'flex', flexDirection: 'column', width: '100%' },
  // The scroll view fills a positioned box: a flex-sized scroller resolved to zero height on
  // Android ("invalid list container's size"), so nothing after the connect screen rendered.
  messages: { position: 'relative', display: 'flex', flexDirection: 'column', flexGrow: 1, flexShrink: 1, flexBasis: '0px', minHeight: '0px' },
  transcript: { position: 'absolute', top: '0px', left: '0px', right: '0px', bottom: '0px', backgroundColor: colors.bg },
  transcriptEnd: { width: '100%', height: '12px' },
  empty: { flexGrow: 1, flexShrink: 1, flexBasis: '0px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', paddingBottom: '40px' },
  orbit: { display: 'flex', width: '58px', height: '58px', borderRadius: '99px', borderWidth: '1px', borderColor: '#45433D', alignItems: 'center', justifyContent: 'center', marginBottom: '24px' },
  orbitDot: { width: '15px', height: '15px', borderRadius: '99px', backgroundColor: colors.blue },
  emptyTitle: { fontSize: '20px', fontWeight: '600', color: colors.bright, textAlign: 'center' },
  emptyCopy: { fontSize: '14px', lineHeight: '21px', color: colors.dim, marginTop: '10px' },
  emptyCopyCentered: { fontSize: '14px', lineHeight: '21px', color: colors.dim, textAlign: 'center', marginTop: '10px' },
  offlineNote: { fontSize: '11px', fontFamily: 'monospace', color: colors.dim, textAlign: 'center', marginTop: '10px' },
  dateLabel: { fontSize: '11px', fontFamily: 'monospace', color: colors.dim, textAlign: 'center', marginTop: '18px' },
  userWrap: { marginTop: '22px' },
  assistantWrap: { marginTop: '10px', paddingLeft: '18px', paddingRight: '6px' },
  segmentLabel: { fontSize: '10px', fontFamily: 'monospace', color: colors.dim, marginBottom: '4px' },
  userText: { flexGrow: 1, flexShrink: 1, flexBasis: '0px', fontSize: '15px', lineHeight: '22px', color: colors.bright },
  assistantText: { fontSize: '15px', lineHeight: '22px', color: colors.text },
  reasoning: { fontSize: '13px', lineHeight: '20px', color: colors.dim },
  toolCard: { marginTop: '10px', marginLeft: '18px', paddingLeft: '12px', borderLeftWidth: '1px', borderLeftColor: colors.border },
  toolName: { fontSize: '12px', fontFamily: 'monospace', color: colors.dim },
  toolResult: { fontSize: '12px', lineHeight: '17px', fontFamily: 'monospace', color: colors.dim, marginTop: '3px' },
  thinking: { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px', marginTop: '12px', paddingLeft: '18px' },
  liveDot: { width: '6px', height: '6px', borderRadius: '99px', backgroundColor: colors.blue },
  thinkingText: { fontSize: '11px', fontFamily: 'monospace', color: colors.dim },
  errorText: { fontSize: '12px', lineHeight: '18px', color: colors.error, marginTop: '10px' },
  userLine: { display: 'flex', flexDirection: 'row', marginTop: '22px' },
  userMarker: { width: '18px', fontSize: '15px', lineHeight: '22px', color: colors.blue },
  composerRow: { display: 'flex', flexDirection: 'row', alignItems: 'center' },
  // KeyboardAwareRoot sizes itself to its parent: it needs a box of its own or it takes the screen.
  composerWrap: { position: 'relative', flexShrink: 0 },
  composerGlassWrap: { position: 'relative', marginTop: '8px', marginBottom: '4px' },
  composerGlass: { position: 'absolute', top: '0px', left: '0px', right: '0px', bottom: '0px', borderRadius: '18px' },
  composer: { display: 'flex', flexDirection: 'column', borderTopWidth: '1px', borderTopColor: colors.border, paddingTop: '6px', backgroundColor: colors.bg },
  composerBox: { position: 'relative', padding: '9px', paddingRight: '51px', backgroundColor: colors.raised, borderRadius: '15px', borderWidth: '1px', borderColor: colors.border },
  inputWrap: { flexGrow: 1, flexShrink: 1, flexBasis: '0px' },
  input: { width: '100%', height: '40px', fontSize: '15px', color: colors.bright, backgroundColor: 'transparent', paddingTop: '9px', paddingBottom: '9px' },
  sendActive: { fontSize: '12px', fontFamily: 'monospace', color: colors.blue, paddingTop: '12px', paddingBottom: '12px', paddingLeft: '12px' },
  sendDisabled: { fontSize: '12px', fontFamily: 'monospace', color: colors.dim, paddingTop: '12px', paddingBottom: '12px', paddingLeft: '12px' },
  composerFoot: { display: 'flex', flexDirection: 'row', justifyContent: 'space-between', paddingTop: '2px' },
  footText: { fontSize: '10px', fontFamily: 'monospace', color: colors.dim },
  footLink: { fontSize: '10px', fontFamily: 'monospace', color: colors.dim },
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
  onboard: { display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: colors.bg, paddingTop: '18px', paddingLeft: '24px', paddingRight: '24px', paddingBottom: '12px' },
  onboardLockup: { flexGrow: 1, flexShrink: 1, flexBasis: '0px', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '120px' },
  onboardTagline: { fontSize: '13px', color: colors.dim, textAlign: 'center', marginBottom: '26px' },
  onboardSteps: { borderTopWidth: '1px', borderTopColor: colors.border, marginBottom: '22px' },
  onboardStepFirst: { display: 'flex', flexDirection: 'row', alignItems: 'center', paddingTop: '12px', paddingBottom: '12px', borderBottomWidth: '1px', borderBottomColor: colors.border },
  onboardStep: { display: 'flex', flexDirection: 'row', alignItems: 'center', paddingTop: '12px', paddingBottom: '12px', borderBottomWidth: '1px', borderBottomColor: colors.border },
  onboardStepNumber: { fontSize: '11px', fontFamily: 'monospace', color: colors.faint, width: '34px' },
  onboardStepText: { fontSize: '13px', fontFamily: 'monospace', color: colors.dim },
  onboardRow: { display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: '10px', height: '48px', borderWidth: '1px', borderColor: '#413F3A', borderRadius: '12px', marginBottom: '14px' },
  onboardRowLabel: { fontSize: '14px', fontFamily: 'monospace', color: colors.blue },
  onboardGlyph: { width: '18px', height: '18px' },
  onboardNote: { fontSize: '11px', color: colors.dim, textAlign: 'center', marginBottom: '12px' },
  onboardManualLink: { fontSize: '12px', color: colors.dim, textAlign: 'center', padding: '10px' },
  onboardManual: { marginTop: '4px' },
  onboardFoot: { fontSize: '9px', fontFamily: 'monospace', letterSpacing: '0.8px', color: colors.faint, textAlign: 'center', marginTop: 'auto', paddingBottom: '8px' },
} as const