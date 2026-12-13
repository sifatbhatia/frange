import { useReducer, useState } from '@lynx-js/react'
import { Input, KeyboardAwareResponder, KeyboardAwareRoot, KeyboardAwareTrigger, List } from '@lynx-js/lynx-ui'
import { Diagnostics } from './ui/Diagnostics.js'
import { chatReducer, initialChatState } from './ui/store.js'

const colors = { bg: '#121110', raised: '#232220', border: '#302E2B', text: '#D6D3C8', bright: '#EFEBDF', dim: '#9A978D', faint: '#8A8780', blue: '#8DB8E8', error: '#E07B6A' }

export function App() {
  const [state, dispatch] = useReducer(chatReducer, initialChatState)
  const [draft, setDraft] = useState('')
  const [tab, setTab] = useState<'chat' | 'diagnostics'>('chat')
  const send = () => {
    if (!draft.trim()) return
    dispatch({ type: 'send', text: draft })
    setDraft('')
  }
  if (tab === 'diagnostics') return <view style={{ flex: 1, backgroundColor: colors.bg }}>
    <view style={styles.nav}><text bindtap={() => setTab('chat')} style={styles.navAction}>‹  Chat</text><text style={styles.navTitle}>Diagnostics</text></view>
    <Diagnostics />
  </view>
  return <view style={styles.screen}>
    <view style={styles.header}>
      <view><text style={styles.overline}>INTERFRANGE</text><text style={styles.title}>Hermes</text></view>
      <view style={styles.connection}><view style={styles.offlineDot} /><text style={styles.offline}>Offline</text></view>
    </view>
    <view id="chat-backdrop" flatten={false} style={styles.messages}>
    <List listId="chat-transcript" listType="single" spanCount={1} scrollOrientation="vertical" useRefactorList={true} bounces={false} style={styles.transcript}>
      {state.segments.length === 0 ? <list-item key="empty" item-key="empty"><view style={styles.empty}>
        <view style={styles.orbit}><view style={styles.orbitDot} /></view>
        <text style={styles.emptyTitle}>Your agents, close at hand.</text>
        <text style={styles.emptyCopy}>A private window into Hermes and your coding agents, running on your own machine.</text>
        <text style={styles.offlineNote}>Connect your bridge to begin a conversation.</text>
      </view></list-item> : state.segments.map((segment) => segment.kind === 'message' ?
        <list-item key={segment.id} item-key={segment.id}><view style={segment.role === 'user' ? styles.userWrap : styles.assistantWrap}>
          {segment.role !== 'user' && <text style={styles.segmentLabel}>{segment.role === 'reasoning' ? 'THINKING' : 'HERMES'}</text>}
          <text style={segment.role === 'user' ? styles.userText : segment.role === 'reasoning' ? styles.reasoning : styles.assistantText}>{segment.text}</text>
        </view></list-item> : <list-item key={segment.id} item-key={segment.id}><view style={styles.toolCard}>
          <text style={styles.toolName}>{segment.prompt ? 'Approval requested' : segment.name}</text>
          <text style={styles.toolResult}>{segment.result || 'Working…'}</text>
          {segment.prompt && <view style={styles.promptActions}><text style={styles.promptButton}>Decline</text><text style={styles.promptButton}>Allow</text></view>}
        </view></list-item>
      )}
      {state.running && <list-item key="waiting" item-key="waiting"><view style={styles.thinking}><view style={styles.liveDot}/><text style={styles.thinkingText}>Waiting for bridge…</text></view></list-item>}
    </List>
    </view>
    <blur-view blur-effect="glass" glass-style="regular" glass-interactive={true} spacing={12} android-capture-target="chat-backdrop" flatten={false} style={styles.composerGlass}>
    <KeyboardAwareRoot>
    <KeyboardAwareResponder style={styles.composer}>
      {state.segments.some((s) => s.kind === 'tool') && <text style={styles.worked}>⌄  Worked for 4 seconds</text>}
      <view style={styles.composerBox}>
        <KeyboardAwareTrigger style={styles.inputWrap}>
        <Input value={draft} onInput={setDraft} placeholder="Message your agent…" confirmType="send" onConfirm={send} style={styles.input} />
        </KeyboardAwareTrigger>
        <text bindtap={() => state.running ? dispatch({ type: 'stop' }) : send()} style={draft.trim() || state.running ? styles.sendActive : styles.sendDisabled}>{state.running ? '■' : '↑'}</text>
      </view>
      <view style={styles.composerFoot}><text style={styles.footText}>PRIVATE · RUNNING ON YOUR MACHINE</text><text bindtap={() => setTab('diagnostics')} style={styles.footLink}>Bridge status</text></view>
    </KeyboardAwareResponder>
    </KeyboardAwareRoot>
    </blur-view>
  </view>
}

const styles = {
  screen: { display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: colors.bg, paddingTop: '18px', paddingLeft: '20px', paddingRight: '20px', paddingBottom: '12px' },
  header: { display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '18px', borderBottomWidth: '1px', borderBottomColor: colors.border },
  overline: { fontSize: '9px', fontFamily: 'monospace', letterSpacing: '1.6px', color: colors.faint },
  title: { display: 'block', fontSize: '22px', fontWeight: '600', color: colors.bright, marginTop: '3px' },
  connection: { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '7px', padding: '8px', backgroundColor: colors.raised, borderRadius: '999px' },
  offlineDot: { width: '6px', height: '6px', borderRadius: '99px', backgroundColor: colors.faint },
  offline: { fontSize: '11px', color: colors.dim },
  messages: { flex: 1 },
  transcript: { flex: 1 },
  empty: { alignItems: 'center', paddingTop: '78px', paddingLeft: '14px', paddingRight: '14px' },
  orbit: { width: '58px', height: '58px', borderRadius: '99px', borderWidth: '1px', borderColor: '#45433D', alignItems: 'center', justifyContent: 'center', marginBottom: '24px' },
  orbitDot: { width: '15px', height: '15px', borderRadius: '99px', backgroundColor: colors.blue },
  emptyTitle: { fontSize: '20px', fontWeight: '600', color: colors.bright, textAlign: 'center' },
  emptyCopy: { fontSize: '14px', lineHeight: '21px', color: colors.dim, textAlign: 'center', marginTop: '10px' },
  offlineNote: { fontSize: '12px', color: colors.faint, textAlign: 'center', marginTop: '24px' },
  userWrap: { alignSelf: 'flex-end', maxWidth: '88%', marginTop: '18px', padding: '12px', backgroundColor: colors.raised, borderRadius: '16px' },
  assistantWrap: { marginTop: '18px', paddingRight: '10px' },
  segmentLabel: { fontSize: '9px', fontFamily: 'monospace', color: colors.faint, marginBottom: '7px' },
  userText: { fontSize: '15px', lineHeight: '22px', color: colors.text },
  assistantText: { fontSize: '15px', lineHeight: '23px', color: colors.text },
  reasoning: { fontSize: '13px', lineHeight: '20px', color: colors.dim },
  toolCard: { marginTop: '14px', padding: '13px', backgroundColor: colors.raised, borderRadius: '12px', borderWidth: '1px', borderColor: colors.border },
  toolName: { fontSize: '13px', fontFamily: 'monospace', color: colors.blue },
  toolResult: { fontSize: '13px', lineHeight: '19px', color: colors.dim, marginTop: '7px' },
  promptActions: { display: 'flex', flexDirection: 'row', justifyContent: 'flex-end', gap: '16px', marginTop: '12px' },
  promptButton: { fontSize: '12px', color: colors.blue, padding: '5px' },
  thinking: { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px', marginTop: '18px' },
  liveDot: { width: '6px', height: '6px', borderRadius: '99px', backgroundColor: colors.blue },
  thinkingText: { fontSize: '12px', color: colors.dim },
  composerGlass: { marginTop: '8px', marginBottom: '4px', borderRadius: '18px', padding: '1px' },
  composer: { paddingTop: '12px', paddingLeft: '10px', paddingRight: '10px', paddingBottom: '8px' },
  worked: { fontSize: '11px', fontFamily: 'monospace', color: colors.faint, marginBottom: '9px' },
  composerBox: { display: 'flex', flexDirection: 'row', alignItems: 'flex-end', padding: '9px', backgroundColor: colors.raised, borderRadius: '15px', borderWidth: '1px', borderColor: colors.border },
  inputWrap: { flex: 1 },
  input: { width: '100%', height: '36px', fontSize: '15px', color: colors.text, backgroundColor: 'transparent', padding: '7px' },
  sendActive: { width: '34px', height: '34px', lineHeight: '34px', textAlign: 'center', color: colors.bg, backgroundColor: colors.blue, borderRadius: '99px', fontSize: '18px', fontWeight: '600' },
  sendDisabled: { width: '34px', height: '34px', lineHeight: '34px', textAlign: 'center', color: colors.faint, backgroundColor: '#34322E', borderRadius: '99px', fontSize: '18px' },
  composerFoot: { display: 'flex', flexDirection: 'row', justifyContent: 'space-between', paddingTop: '10px' },
  footText: { fontSize: '8px', fontFamily: 'monospace', letterSpacing: '0.7px', color: colors.faint },
  footLink: { fontSize: '10px', color: colors.dim },
  nav: { display: 'flex', flexDirection: 'row', justifyContent: 'space-between', padding: '18px' },
  navAction: { fontSize: '14px', color: colors.blue },
  navTitle: { fontSize: '14px', color: colors.bright },
} as const
