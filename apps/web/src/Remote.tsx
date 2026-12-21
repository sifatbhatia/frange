import { useEffect, useRef, useState } from 'react'
import { appInvitation, joinRemote, leaveRemote } from '../../lynx/src/data/remote.js'
import { verifyPairing, type Session } from './api.js'
import { Icon, Lockup } from './Controls.js'
import { RemoteScanner } from './RemoteScanner.js'
import './remote.css'

// Only the dedicated build reads one-time invites. A regular pairing URL
// never triggers an exchange or sends a token to a URL supplied by a link.
let ticket = ''
function takeInvitation() {
  const value = /^#join=([\w-]{43})$/.exec(location.hash)?.[1] ?? ''
  history.replaceState(null, '', '/')
  return value
}
if (import.meta.env.MODE === 'remote') ticket = takeInvitation()

function Signal() {
  return <svg className="link-signal" viewBox="0 0 340 128" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="beam">
        <stop stopColor="currentColor" stopOpacity="0" />
        <stop offset=".5" stopColor="currentColor" />
        <stop offset="1" stopColor="currentColor" stopOpacity="0" />
      </linearGradient>
    </defs>
    <g stroke="url(#beam)" strokeWidth=".8">
      {Array.from({ length: 23 }, (_, i) => {
        const d = (i - 11) * 4.4
        return <path key={i} d={`M0 ${64 + d} C95 ${64 + d} 106 ${64 - d * 1.75} 170 64 S245 ${64 - d} 340 ${64 - d}`} />
      })}
    </g>
    <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <rect x="11" y="47" width="21" height="34" rx="5" /><path d="M19 77h5" />
      <rect x="293" y="49" width="36" height="23" rx="3" /><path d="M311 72v6m-9 1h18" />
    </g>
    <circle cx="170" cy="64" r="3" fill="currentColor" />
  </svg>
}

export function InstallHelp() {
  if (matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone) return null
  return <details className="install-help">
    <summary><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 10H5v11h14V10h-3m-4 5V2M8 6l4-4 4 4" />
    </svg>Add to Home Screen<Icon name="down" size={15} /></summary>
    <p>On iPhone, open in Safari, tap Share, then Add to Home Screen. Leave Open as Web App on. In Chrome on Android, use the menu and choose Add to Home screen.</p>
    <p>Open the new icon and scan a fresh code from this PC. Your browser’s access is not saved in the shortcut.</p>
  </details>
}

export function Remote({ connect, ended }: { connect: (session: Session) => void; ended: boolean }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [scanning, setScanning] = useState(false)
  const [ready, setReady] = useState(!!ticket)
  const [deadline, setDeadline] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const [handoff, setHandoff] = useState(false)
  const attempt = useRef(0)
  const [busy, setBusy] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => () => { attempt.current++ }, [])
  useEffect(() => {
    const changed = () => setOnline(navigator.onLine)
    const incoming = () => {
      const next = takeInvitation()
      if (next && !busy) scanned(`${location.origin}/#join=${next}`)
    }
    window.addEventListener('hashchange', incoming)
    window.addEventListener('online', changed)
    window.addEventListener('offline', changed)
    return () => {
      window.removeEventListener('hashchange', incoming)
      window.removeEventListener('online', changed)
      window.removeEventListener('offline', changed)
    }
  }, [busy])
  useEffect(() => {
    if (!deadline) return
    const update = () => setSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  }, [deadline])
  function reset(message: string) {
    attempt.current++
    setDeadline(0)
    setCode('')
    setBusy(false)
    setReady(false)
    setError(message)
  }
  function scanned(link: string) {
    setScanning(false)
    const prefix = `${location.origin}/#join=`
    if (!link.startsWith(prefix) || !/^[\w-]{43}$/.test(link.slice(prefix.length))) {
      setError('Use a code from this PC. For a different PC, scan with your phone camera instead.')
      return
    }
    ticket = link.slice(prefix.length)
    setError('')
    setReady(true)
    setHandoff(false)
  }
  async function start() {
    if (!ticket || busy) return
    const id = ++attempt.current
    const current = () => id === attempt.current
    setBusy(true)
    setReady(false)
    setError('')
    const invite = { origin: location.origin, ticket }
    ticket = ''
    let session: Session | undefined
    try {
      session = await joinRemote(invite, (number, ttl = 90000) => {
        setSeconds(Math.ceil(ttl / 1000))
        setDeadline(Date.now() + ttl)
        setCode(number)
      }, current)
      if (!current()) { leaveRemote(session); return }
      setCode('')
      setDeadline(0)
      await verifyPairing(session)
      if (current()) connect(session)
      else leaveRemote(session)
    } catch {
      if (session) leaveRemote(session)
      if (current()) reset(session || !navigator.onLine
        ? 'Could not reach Hermes. Check the connection on your PC, then scan a new code.'
        : 'That invitation is no longer available. Get a new code from your PC.')
    }
  }
  const appLink = ready && appInvitation(`${location.origin}/#join=${ticket}`)
  return <main className="remote-page">
    <div className="remote-shell">
      <header><Lockup /><span>OpenTunnel</span></header>
      <section className="remote-stage" aria-labelledby="remote-title">
        <Signal />
        <div role="status">
          <h1 id="remote-title">{code ? 'Approve on your PC' : busy ? 'Connecting…' : ready ? 'Pair with your PC' : ended ? 'Access ended' : 'Connect to your PC'}</h1>
          <p>{!online ? 'You’re offline. Reconnect to the internet to continue.' : error || (code ? 'Enter these six digits in the window that showed the QR code. Only approve your own device.' :
            busy ? 'Checking your connection to Interfrange.' : ready ? 'Request access, then approve this device in the same window on your PC.' :
              'Scan a new code from Pair from anywhere in Interfrange or the phone launcher on your PC.')}</p>
        </div>
        {code && <>
          <strong className="remote-number">{code}</strong>
          <div className="remote-clock">Waiting for approval · {seconds}s</div>
        </>}
        <div className="remote-actions">
          {busy ? <button className="secondary" onClick={() => reset('Request cancelled. Get a new code from your PC.')}>Cancel request</button>
            : ready ? <>
              <button className="connect-btn" disabled={!online} onClick={() => void start()}>Request access</button>
              {appLink && <button className="secondary" onClick={() => { setHandoff(true); location.assign(appLink) }}>Open in Interfrange</button>}
              {handoff && <p>If the app didn’t open, use Request access above or scan from More → Change bridge in the app.</p>}
            </> : <button className="connect-btn" onClick={() => setScanning(true)}>Scan pairing code</button>}
        </div>
        {!busy && <p className="remote-scope">This device can read chats, send messages and approve work. Reloading clears browser access.</p>}
      </section>
      <footer><InstallHelp /></footer>
    </div>
    {scanning && <RemoteScanner close={() => setScanning(false)} found={scanned} />}
  </main>
}
