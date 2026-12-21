import { useEffect, useRef, useState } from 'react'
import { joinRemote, leaveRemote } from '../../lynx/src/data/remote.js'
import { verifyPairing, type Session } from './api.js'
import { Lockup } from './Controls.js'

// Only the dedicated build reads one-time invites. A regular pairing URL
// never triggers an exchange or sends a token to a URL supplied by a link.
let ticket = ''
if (import.meta.env.MODE === 'remote') {
  ticket = /^#join=([\w-]{43})$/.exec(location.hash)?.[1] ?? ''
  history.replaceState(null, '', '/')
}

export function Remote({ connect }: { connect: (session: Session) => void }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const active = useRef(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => () => { active.current = false }, [])
  async function start() {
    if (!ticket || active.current) return
    active.current = true
    setBusy(true)
    const invite = { origin: location.origin, ticket }
    ticket = ''
    let session: Session | undefined
    try {
      session = await joinRemote(invite, setCode, () => active.current)
      await verifyPairing(session)
      if (active.current) connect(session)
      else leaveRemote(session)
    } catch {
      if (session) leaveRemote(session)
      if (active.current) setError('Could not connect. Check the PC and scan a fresh code.')
    }
  }
  return <main className="pairing"><div className="pairing-col">
    <Lockup />
    <p role="status">{error || (code ? 'Enter this number on your PC to approve this device.' :
      busy ? 'Waiting for your PC...' : ticket ? 'Connect to your PC through OpenTunnel?' : 'Scan a new code from Interfrange on your PC.')}</p>
    {code && !error && <strong className="remote-number">{code}</strong>}
    {ticket && <button className="connect-btn" onClick={() => void start()}>Request access</button>}
    {busy && !error && <button className="quiet" onClick={() => location.reload()}>Cancel</button>}
    <span className="pairing-note">Use a device you trust. Access includes conversations and approvals. Reloading clears this tab’s access.</span>
  </div></main>
}
