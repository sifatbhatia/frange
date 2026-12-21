import { useEffect, useRef, useState } from '@lynx-js/react'
import { Input } from '@lynx-js/lynx-ui'
import { PhaseEmblem } from '../brand/PhaseEmblem.js'
import { frames } from '../brand/kaomoji.generated.js'
import { wordmark } from '../brand/motion.generated.js'
import { useReduceMotion } from '../brand/reduce-motion.js'
import type { BridgePhase } from '../brand/motion-state.js'
import type { Phase } from '../brand/companion.js'
import { WorkLabel } from '../brand/WorkLabel.js'
import type { Section } from './Workspace.js'
import type { BridgeClient, RenameFence } from '../data/index.js'
import type { useDrawer } from './drawer.js'
import { ink, useTheme } from './theme.js'

export type ChatMenu = 'title' | 'bridge' | null
const row = { display: 'flex', flexDirection: 'row', alignItems: 'center' } as const
const hit = { ...row, justifyContent: 'center', height: '44px', minWidth: '44px', flexShrink: 0 } as const
const flexible = { flexGrow: 1, flexBasis: '0px', flexShrink: 1, minWidth: '0px' }
const ellipsis = { whiteSpace: 'nowrap', textOverflow: 'ellipsis' } as const
const icons = {
  sidebar: 'M5 3.5h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM9 4v16',
  plus: 'M4 12h16M12 4v16',
  down: 'm6 9 6 6 6-6',
  close: 'M6 6l12 12M18 6 6 18',
}
function Icon({ name }: { name: keyof typeof icons }) {
  const { colors } = useTheme()
  const size = name === 'down' ? '15px' : '23px'
  return <svg style={{ width: size, height: size, flexShrink: 0 }} content={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${icons[name]}" stroke="${name === 'down' ? colors.dim : colors.bright}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>`} />
}

interface HeaderProps {
  title: string
  phase: Phase
  lines: string[]
  sidebar: () => void
  menu: (name: ChatMenu) => void
}

export function NewThreadButton({ create }: { create: () => void }) {
  const reduced = useReduceMotion()
  return <view className={reduced ? '' : 'press'} style={hit} bindtap={create}
    accessibility-element={true} accessibility-label="New thread"><Icon name="plus" /></view>
}

export function ChatHeader({ title, phase, lines, sidebar, menu }: HeaderProps) {
  const { colors } = useTheme()
  const [gag, setGag] = useState(0)
  const reduced = useReduceMotion()
  useEffect(() => {
    if (!gag) return
    const timer = setTimeout(() => setGag(gag === 1 && !reduced ? 2 : 0), gag === 1 ? 1600 : 2100)
    return () => clearTimeout(timer)
  }, [gag, reduced])
  return <view style={{ ...row, height: '56px', paddingLeft: '8px', paddingRight: '8px' }}>
    <view className={reduced ? '' : 'press'} style={hit} bindtap={sidebar} accessibility-element={true} accessibility-label="Open sidebar"><Icon name="sidebar" /></view>
    <view style={{ ...flexible, height: '48px', justifyContent: 'center', paddingLeft: '6px', paddingRight: '6px' }}
      bindtap={() => menu('title')} accessibility-element={true} accessibility-label={`${title}, conversation menu`}>
      <view style={{ ...row, gap: '4px' }}>
        <text text-maxline="1" style={{ ...ellipsis, flexShrink: 1, color: colors.bright, fontSize: '16px', fontWeight: '500' }}>{title}</text>
        <Icon name="down" />
      </view>
      {lines.length ? <WorkLabel key={phase} lines={lines} rotate={phase === 'working' || phase === 'streaming'} /> : null}
    </view>
    <view style={hit} accessibility-element={true} accessibility-label={`Bridge details, ${phase}`}
      bindtap={() => menu('bridge')} bindlongpress={() => setGag(1)}>
      <PhaseEmblem phase={phase} size={22} compact={phase === 'connected' || !!lines.length} />
    </view>
    {gag ? <text bindtap={() => setGag(0)} style={{ position: 'absolute', right: '16px', top: '54px', padding: '14px', borderRadius: '16px', backgroundColor: colors.raised, color: colors.bright, fontSize: '14px' }}>{frames[gag === 1 ? 18 : 19]}</text> : null}
  </view>
}

interface DetailsProps {
  menu: NonNullable<ChatMenu>
  title: string
  model?: string
  agent?: boolean
  bridge: BridgePhase
  address: string
  error: string | null
  reconnect: () => void
  close: () => void
  models: () => void
  threads: () => void
  diagnostics: () => void
  change: () => void
  rename?: { client: BridgeClient; threadId: string; input: string; saved: (title: string) => void }
}
export function ChatDetails(props: DetailsProps) {
  const { colors: c } = useTheme()
  const connection = props.menu === 'bridge'
  const reduced = useReduceMotion()
  const [proposal, setProposal] = useState<RenameFence>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // inFlight is the synchronous double-submit guard: busy state applies asynchronously,
  // so two rapid taps must never both reach the bridge.
  const inFlight = useRef(false)
  const editedTitle = useRef('')
  const rename = async () => {
    if (inFlight.current || !props.rename) return
    inFlight.current = true
    const { client, threadId, input, saved } = props.rename
    setBusy(true)
    setError('')
    try {
      if (proposal) {
        const title = editedTitle.current.trim()
        if (!title) { setError('Enter a title first.'); return }
        // The wire payload is the original fence plus the trimmed edited title; the
        // proposal's `source` label never leaves the device (stripped in the client).
        const renamed = await client.rename({ ...proposal, title })
        if (!renamed?.title) throw new Error('The bridge did not confirm the new title. Refresh and try again.')
        saved(renamed.title)
        setProposal(undefined)
      } else {
        const suggested = await client.suggestTitle(threadId, input)
        editedTitle.current = suggested.title
        setProposal(suggested)
        if (suggested.source === 'manual') setError('Hermes could not write a title. Type one below and save it yourself.')
      }
    } catch (failure) {
      // Stale 409s, auth rejections and fence failures all carry precise messages
      // from the client — show them instead of a generic shrug.
      const precise = failure instanceof Error && failure.message ? failure.message : ''
      setError(precise || (proposal ? 'Title not saved. Refresh the conversation and try again.' : 'Could not generate a title. Try again.'))
      setProposal(undefined)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  const item = (name: string, tap: () => void, value?: string) =>
    <view style={{ ...row, minHeight: '48px', gap: '12px', borderTopWidth: '1px', borderTopColor: c.border }} bindtap={tap}>
      <text style={{ fontSize: '15px', color: c.bright }}>{name}</text>
      <text text-maxline="1" style={{ ...flexible, ...ellipsis, textAlign: 'right', fontSize: '13px', color: c.dim }}>{value || ''}</text>
      <text style={{ color: c.dim, fontSize: '18px' }}>›</text>
    </view>
  return <view style={{ ...cover, zIndex: 20 }}>
    <view style={cover} bindtap={props.close} />
    <view className={reduced ? '' : 'menu-in'} flatten={false} style={{ transformOrigin: connection ? '95% 0%' : '30% 0%', position: 'absolute', top: '54px', left: connection ? '15%' : '8%', right: connection ? '4%' : '8%', paddingLeft: '16px', paddingRight: '16px', paddingBottom: '4px', backgroundColor: c.raised, borderWidth: '1px', borderColor: c.border, borderRadius: '18px', boxShadow: '0px 6px 22px rgba(0,0,0,0.18)' }}>
      <text style={{ fontSize: '16px', lineHeight: '22px', fontWeight: '600', color: c.bright, marginTop: '16px', marginBottom: '12px' }}>{connection ? 'Bridge' : props.title}</text>
      {connection ? <>
        <PhaseEmblem phase={props.bridge} size={22} />
        <text style={{ fontSize: '13px', color: c.dim, marginTop: '8px', marginBottom: '12px' }}>{props.address}</text>
        {props.error ? <text style={{ color: c.error, fontSize: '13px', marginBottom: '12px' }}>{props.error}</text> : null}
        {item('Reconnect', props.reconnect)}
        {item('Change bridge', props.change)}
        {item('Diagnostics', props.diagnostics)}
      </> : <>
        {props.model ? item(props.agent ? 'Agent model' : 'Model & thinking', props.models, props.model) : null}
        {props.rename ? <>
          {proposal ? <>
            <text style={{ fontSize: '12px', color: c.dim, marginBottom: '6px' }}>{proposal.source === 'local' ? 'Local suggestion' : proposal.source === 'manual' ? 'Type a title' : 'Hermes proposal'}</text>
            <Input key={proposal.sessionId + ':' + proposal.revision + ':' + proposal.title} defaultValue={proposal.title} maxLength={64}
              placeholder="Conversation title" onInput={(value: string) => { editedTitle.current = value }}
              style={{ color: c.bright, height: '44px', backgroundColor: c.bg, borderWidth: '1px', borderColor: c.border, borderRadius: '10px', paddingLeft: '10px', paddingRight: '10px', marginBottom: '8px', fontSize: '15px' }} />
          </> : null}
          {item(busy ? proposal ? 'Saving…' : 'Naming…' : proposal ? 'Save title' : 'Suggest title', () => void rename(), proposal ? '' : 'Hermes')}
          {error ? <text style={{ color: c.error, fontSize: '13px' }}>{error}</text> : null}
        </> : null}
        {item('Browse threads', props.threads)}
      </>}
    </view>
  </view>
}

const cover = { position: 'absolute', top: '0px', bottom: '0px', left: '0px', right: '0px' } as const
interface SidebarProps {
  drawer: ReturnType<typeof useDrawer>
  sections: Section[]
  selected: Section
  select: (name: Section) => void
  close: () => void
  children: import('@lynx-js/react').ReactNode
}
export function Sidebar({ sections, selected, select, close, children, drawer }: SidebarProps) {
  const { colors: c } = useTheme()
  const { panel, shade, width } = drawer
  return <>
    <view main-thread:ref={shade} flatten={false} style={{ ...cover, zIndex: 30, transform: 'translateX(-100%)', opacity: 0, backgroundColor: 'rgba(0,0,0,0.36)' }} bindtap={close} />
    <view main-thread:ref={panel} main-thread:bindlayoutchange={e => {
      'main thread'
      width.current = e.params?.width || e.detail.width
    }} flatten={false} style={{ ...cover, zIndex: 31, transform: 'translateX(-100%)', right: '12%', maxWidth: '410px', display: 'flex', flexDirection: 'column', backgroundColor: c.bg, paddingLeft: '18px', paddingRight: '18px' }}>
      <view style={{ ...row, justifyContent: 'space-between', height: '58px' }}>
        <svg content={ink(wordmark, c)} style={{ width: '112px', height: '24px' }} />
        <view style={hit} bindtap={close} accessibility-element={true} accessibility-label="Close sidebar"><Icon name="close" /></view>
      </view>
      <view style={{ ...row, justifyContent: 'space-between', borderBottomWidth: '1px', borderBottomColor: c.border }}>
        {sections.map(name => <text key={name} bindtap={() => select(name)} style={{ lineHeight: '46px', fontSize: '14px', color: name === selected ? c.blue : c.text, borderBottomWidth: '2px', borderBottomColor: name === selected ? c.blue : 'transparent' }}>{name}</text>)}
      </view>
      {children}
    </view>
  </>
}
