import { dark, useTheme } from './theme.js'
import { useEffect, useState } from '@lynx-js/react'
import { verifyPairing, type BridgeClient, type BridgeConfig } from '../data/index.js'
import type { Connection } from './connection.js'

type Phase = 'idle' | 'running' | 'ok' | 'failed' | 'skipped'

interface Probe {
  id: string
  label: string
  phase: Phase
  detail: string
}

const initial: Probe[] = [
  { id: 'access', label: 'Gateway and pairing', phase: 'running', detail: 'Checking this device’s access' },
  { id: 'stream', label: 'Live updates', phase: 'idle', detail: 'Waiting for the gateway' },
]

export function Diagnostics({ config, client, connection }: { config: BridgeConfig; client: BridgeClient; connection: Connection }) {
  const { colors } = useTheme()
  const styles = makeStyles(colors)
  const [probes, setProbes] = useState<Probe[]>(initial)
  const [ranAt, setRanAt] = useState('')

  const [revision, setRevision] = useState(0)
  useEffect(() => {
    setProbes(initial)
    setRanAt(new Date().toLocaleTimeString())
    let live = true
    let close: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout>
    const update = (id: string, phase: Phase, detail: string) => {
      if (live) setProbes(old => old.map(p => p.id === id ? { ...p, phase, detail } : p))
    }
    const stop = () => { live = false; clearTimeout(timer); close?.() }
    const finish = (ok: boolean) => {
      update('stream', ok ? 'ok' : 'failed', ok ? 'Stream opened' : 'No live stream available')
      stop()
    }
    void verifyPairing(config).then(() => {
      if (!live) return
      update('access', 'ok', 'Your PC accepted this device')
      update('stream', 'running', 'Opening the event stream')
      timer = setTimeout(() => finish(false), 8000)
      close = client.openEvents({
        onState: ({ state }) => { if (state === 'open') finish(true) },
        onError: () => finish(false),
      })
    }, () => {
      update('access', 'failed', 'Check the network and pairing on your PC')
      update('stream', 'skipped', 'Access required')
    })
    return stop
  }, [client, config, revision])

  const worst: Phase = probes.some((p) => p.phase === 'failed')
    ? 'failed'
    : probes.every((p) => p.phase === 'ok' || p.phase === 'skipped')
      ? 'ok'
      : 'idle'

  return (
    <view style={styles.page}>
      <view style={styles.header}>
        <text style={styles.title}>{connection.address}</text>
        <text style={styles.subtitle}>{ranAt ? `ran at ${ranAt}` : 'starting…'}</text>
        <view style={styles.capsule}>
          <view style={{ ...styles.dot, backgroundColor: colour(worst, colors) }} />
          <text style={styles.capsuleText}>{worst === 'ok' ? 'Reachable' : worst === 'failed' ? 'Needs attention' : 'Running'}</text>
        </view>
      </view>

      <scroll-view scroll-orientation="vertical" style={styles.list}>
        {probes.map((probe) => (
          <view key={probe.id} style={styles.row}>
            <view style={styles.rowHead}>
              <view style={{ ...styles.dot, backgroundColor: colour(probe.phase, colors) }} />
              <text style={styles.label}>{probe.label}</text>
              <text style={{ ...styles.phase, color: colour(probe.phase, colors) }}>{probe.phase}</text>
            </view>
            <text style={styles.detail}>{probe.detail}</text>
          </view>
        ))}
      </scroll-view>

      <view style={styles.footer}>
        <text style={styles.footerText} bindtap={() => setRevision(n => n + 1)}>Run checks again</text>
        <text style={styles.footerText} bindtap={connection.change}>Change bridge</text>
      </view>
    </view>
  )
}

function colour(phase: Phase, colors: typeof dark): string {
  switch (phase) {
    case 'ok':
      return colors.blue
    case 'failed':
      return colors.error
    case 'running':
      return '#E0B462'
    case 'skipped':
      return colors.faint
    default:
      return '#4A4843'
  }
}

const makeStyles = (colors: typeof dark) => ({
  page: {
    display: 'flex',
    flexDirection: 'column',
    flexGrow: 1, flexShrink: 1, flexBasis: '0px',
    backgroundColor: colors.bg,
    padding: '20px',
  },
  header: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    paddingBottom: '16px',
  },
  title: {
    fontSize: '22px',
    fontWeight: '600',
    color: colors.bright,
  },
  subtitle: {
    fontSize: '12px',
    color: colors.faint,
  },
  capsule: {
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
    gap: '8px',
    marginTop: '12px',
    paddingTop: '8px',
    paddingBottom: '8px',
    paddingLeft: '14px',
    paddingRight: '14px',
    borderRadius: '999px',
    backgroundColor: colors.raised,
    alignSelf: 'flex-start',
  },
  capsuleText: {
    fontSize: '13px',
    color: colors.dim,
  },
  dot: {
    width: '7px',
    height: '7px',
    borderRadius: '999px',
  },
  list: {
    flexGrow: 1, flexShrink: 1, flexBasis: '0px',
  },
  row: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    paddingTop: '12px',
    paddingBottom: '12px',
    borderBottomWidth: '1px',
    borderBottomColor: colors.border,
  },
  rowHead: {
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
    gap: '8px',
  },
  label: {
    fontSize: '15px',
    color: colors.text,
  },
  phase: {
    fontSize: '11px',
    marginLeft: 'auto',
  },
  detail: {
    fontSize: '12px',
    color: colors.faint,
  },
  footer: {
    paddingTop: '12px',
  },
  footerText: {
    fontSize: '16px',
    lineHeight: '48px',
    color: colors.blue,
  },
} as const)
