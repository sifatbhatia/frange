import { useRef, useState } from 'react'
import { manualPairing, parsePairingLink, verifyPairing, friendlyError } from './api.js'
import type { Session } from './api.js'
import emblem from '../../../brand/emblem.svg'
import wordmark from '../../../brand/wordmark-bone.svg'

export function Pairing({ onConnected }: { onConnected: (session: Session) => void }) {
  const [address, setAddress] = useState('http://127.0.0.1:8787')
  const [token, setToken] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const flying = useRef(false)

  const pasteLink = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text/plain').trim()
    if (!/^(?:hermescompanion|hc):\/\/|^https?:\/\/.*#pair=/i.test(text)) return
    event.preventDefault()
    const pair = parsePairingLink(text)
    if (!pair) { setError('That pairing link is incomplete.'); return }
    setAddress(pair.baseURL)
    setToken(pair.token)
    setError('')
  }

  const connect = async () => {
    if (flying.current) return
    const trimmedAddress = address.trim()
    if (!trimmedAddress) { setError('Enter the bridge address first.'); return }
    if (!token.trim()) { setError('Paste the bridge token first.'); return }
    const link = manualPairing(trimmedAddress, token)
    if (!link) { setError('That address does not look right — use the host and port, like 192.168.1.10:8787.'); return }
    flying.current = true
    setBusy(true)
    setError('')
    try {
      const candidate = { baseUrl: link.baseURL, token: link.token }
      await verifyPairing(candidate)
      onConnected(candidate)
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : friendlyError(failure).message)
    } finally {
      flying.current = false
      setBusy(false)
    }
  }

  return (
    <main className="pairing">
      <div className="pairing-col">
        <img className="emblem" src={emblem} alt="" />
        <img className="wordmark" src={wordmark} alt="Interfrange" />
        <form className="pairing-form" onSubmit={event => { event.preventDefault(); void connect() }}>
          <div>
            <label htmlFor="bridge-address">Bridge address</label>
            <input id="bridge-address" value={address} onPaste={pasteLink} disabled={busy} onChange={event => setAddress(event.target.value)}
              placeholder="Address or pairing link" autoComplete="off" spellCheck={false} />
          </div>
          <div>
            <label htmlFor="bridge-token">Bridge token</label>
            <input id="bridge-token" type="password" value={token} onPaste={pasteLink} disabled={busy} onChange={event => setToken(event.target.value)}
              placeholder="Paste your bridge token" autoComplete="off" />
          </div>
          {error ? <p className="pairing-error" role="alert">{error}</p> : null}
          <button className="connect-btn" type="submit" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</button>
          <span className="pairing-note">The token stays in this tab until you disconnect.</span>
        </form>
      </div>
    </main>
  )
}
