import { dark, useTheme } from './theme.js'
import { useCallback, useEffect, useState } from '@lynx-js/react'

/**
 * M0 spike.
 *
 * The one question this screen exists to answer: can a Lynx app talk to the Interfrange bridge the
 * way the native clients do — authenticated REST, and the live event stream? Everything else in the
 * rewrite is ordinary UI work; this is the only part that could invalidate the plan.
 *
 * It reports what actually happened rather than a green tick, because the answer decides the
 * transport for the whole app.
 */

/** Where the bridge listens. On a phone this is the PC's LAN address or its Tailscale name. */
const BRIDGE = 'http://127.0.0.1:8787'

/**
 * The pairing token from `~/.hermes-companion/bridge.json`.
 *
 * Spiked as a constant on purpose: the real home for this is the platform keychain, handed to the
 * bundle by the native shell, and that plumbing comes after the transport question is settled.
 */
const TOKEN = ''

const EVENTS_PATH = '/api/frange/events'

type Phase = 'idle' | 'running' | 'ok' | 'failed' | 'skipped'

interface Probe {
  id: string
  label: string
  phase: Phase
  detail: string
}

const initial: Probe[] = [
  { id: 'runtime', label: 'Runtime', phase: 'idle', detail: 'fetch and EventSource presence' },
  { id: 'health', label: 'Health (no auth)', phase: 'idle', detail: 'GET /health' },
  { id: 'rest', label: 'Authenticated REST', phase: 'idle', detail: 'GET /api/fusion/status with a bearer token' },
  { id: 'stream', label: 'Streaming body', phase: 'idle', detail: 'read chunks from the event stream' },
  { id: 'sse', label: 'EventSource', phase: 'idle', detail: 'the browser-style SSE client' },
]

export function Diagnostics() {
  const { colors } = useTheme()
  const styles = makeStyles(colors)
  const [probes, setProbes] = useState<Probe[]>(initial)
  const [ranAt, setRanAt] = useState('')

  const update = useCallback((id: string, phase: Phase, detail: string) => {
    setProbes((current) => current.map((probe) => (probe.id === id ? { ...probe, phase, detail } : probe)))
  }, [])

  const run = useCallback(async () => {
    setProbes(initial)
    setRanAt(new Date().toLocaleTimeString())

    // 1. What does this runtime actually give us?
    const g = globalThis as any
    const hasFetch = typeof g.fetch === 'function'
    const eventSourceCtor = g.EventSource ?? g.lynx?.EventSource
    update(
      'runtime',
      hasFetch ? 'ok' : 'failed',
      `fetch: ${hasFetch ? 'yes' : 'no'} · EventSource: ${eventSourceCtor ? 'yes' : 'no'} · TextCodecHelper: ${g.TextCodecHelper ? 'yes' : 'no'}`,
    )

    // 2. Health needs no token, so it isolates "can I reach the bridge at all" from auth.
    try {
      const response = await g.fetch(`${BRIDGE}/health`)
      const body = await response.json()
      update('health', response.ok ? 'ok' : 'failed', `HTTP ${response.status} · gateway ${body.gateway} · ${body.hermes}`)
    } catch (error) {
      update('health', 'failed', describe(error))
    }

    if (!TOKEN) {
      update('rest', 'skipped', 'no token set in TOKEN — paste one from bridge.json')
      update('stream', 'skipped', 'needs the token')
      update('sse', 'skipped', 'needs the token')
      return
    }

    const auth = { Authorization: `Bearer ${TOKEN}` }

    // 3. Authenticated REST. Smallest possible call that proves headers survive the bridge.
    try {
      const response = await g.fetch(`${BRIDGE}/api/fusion/status`, { headers: auth })
      update('rest', response.ok ? 'ok' : 'failed', `HTTP ${response.status} · ${(await response.text()).slice(0, 80)}`)
    } catch (error) {
      update('rest', 'failed', describe(error))
    }

    // 4. Streaming with an Authorization header: the fallback if EventSource cannot send one.
    //    Lynx gates response.body behind the host's `enableFetchAPIStandardStreaming` page config,
    //    so a missing reader is a host setting, not a transport failure.
    try {
      const response = await g.fetch(`${BRIDGE}${EVENTS_PATH}`, { headers: auth })
      const reader = response.body?.getReader?.()
      if (!reader) {
        update('stream', 'failed', `HTTP ${response.status} · no body reader (host must enable streaming)`)
      } else {
        const first = await reader.read()
        if (first?.done) {
          update('stream', 'failed', `HTTP ${response.status} · stream closed immediately`)
        } else {
          const bytes = first.value
          const text = g.TextCodecHelper ? g.TextCodecHelper.decode(bytes) : `[${bytes?.byteLength ?? 0} bytes]`
          update('stream', 'ok', `HTTP ${response.status} · first chunk ${String(text).slice(0, 120)}`)
        }
        reader.cancel?.()
      }
    } catch (error) {
      update('stream', 'failed', describe(error))
    }

    // 5. EventSource, the cheap path — but it cannot set headers, so the token goes in the query.
    if (typeof eventSourceCtor !== 'function') {
      update('sse', 'skipped', 'no EventSource in this runtime')
      return
    }
    update('sse', 'running', 'connecting…')
    const source = new eventSourceCtor(`${BRIDGE}${EVENTS_PATH}?token=${encodeURIComponent(TOKEN)}`)
    source.onopen = () => {
      update('sse', 'ok', 'connected (query-token accepted)')
      source.close?.()
    }
    source.onerror = () => {
      update('sse', 'failed', 'refused — the bridge does not accept a query token yet')
      source.close?.()
    }
  }, [update])

  useEffect(() => {
    run()
  }, [run])

  const worst: Phase = probes.some((p) => p.phase === 'failed')
    ? 'failed'
    : probes.every((p) => p.phase === 'ok' || p.phase === 'skipped')
      ? 'ok'
      : 'idle'

  return (
    <view style={styles.page}>
      <view style={styles.header}>
        <text style={styles.title}>Bridge transport</text>
        <text style={styles.subtitle}>{ranAt ? `ran at ${ranAt}` : 'starting…'}</text>
        <view style={styles.capsule}>
          <view style={{ ...styles.dot, backgroundColor: colour(worst, colors) }} />
          <text style={styles.capsuleText}>{worst === 'ok' ? 'Reachable' : worst === 'failed' ? 'Needs attention' : 'Running'}</text>
        </view>
      </view>

      <scroll-view scroll-y style={styles.list}>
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
        <text style={styles.footerText}>Bridge {BRIDGE === 'http://127.0.0.1:8787' ? 'is still the default address' : BRIDGE}</text>
      </view>
    </view>
  )
}

function describe(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.length > 140 ? `${message.slice(0, 140)}…` : message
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

// Warm near-black with one accent, so the spike already looks like the app it will become.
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
    fontSize: '11px',
    color: colors.faint,
  },
} as const)
