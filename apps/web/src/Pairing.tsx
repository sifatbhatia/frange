import { useLayoutEffect, useRef, useState } from 'react'
import { manualPairing, parsePairingLink, verifyPairing, friendlyError } from './api.js'
import type { Session } from './api.js'
import { Icon, Lockup } from './Controls.js'

const onSite = import.meta.env.BASE_URL === '/app/'
const httpsPort = onSite ? 443 : 8787

type Field = 'address' | 'token'
interface PairingError {
  field?: Field
  message: string
}

export function Pairing({ onConnected }: { onConnected: (session: Session) => void }) {
  const [address, setAddress] = useState(onSite ? 'http://127.0.0.1:8788' : 'http://127.0.0.1:8787')
  const [token, setToken] = useState('')
  const [fromLink, setFromLink] = useState(false)
  const [error, setError] = useState<PairingError | null>(null)
  const [busy, setBusy] = useState(false)
  const flying = useRef(false)
  const addressInput = useRef<HTMLInputElement>(null)
  const tokenInput = useRef<HTMLInputElement>(null)

  // Wait for the message and re-enabled input to exist before moving focus.
  useLayoutEffect(() => {
    if (!error?.field) return
    const input = error.field === 'address' ? addressInput.current : tokenInput.current
    if (document.activeElement === document.body || input?.form?.contains(document.activeElement)) input?.focus()
  }, [error])

  const edit = (field: Field, value: string) => {
    setFromLink(false)
    if (field === 'address') setAddress(value)
    else setToken(value)
    if (!error?.field || error.field === field) setError(null)
  }

  const validation = (field: Field) => error?.field === field
    ? { 'aria-invalid': true, 'aria-describedby': 'pairing-error' }
    : {}

  const pasteLink = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text/plain').trim()
    if (!/^(?:hermescompanion|hc):\/\/|^https?:\/\/.*#pair=/i.test(text)) return
    event.preventDefault()
    const pair = parsePairingLink(text, httpsPort)
    if (!pair) {
      setFromLink(false)
      setError({ message: 'That pairing link is incomplete. Paste the full link or enter both fields manually.' })
      return
    }
    setAddress(pair.baseURL)
    setToken(pair.token)
    setFromLink(true)
    setError(null)
  }

  const connect = async () => {
    if (flying.current) return
    const trimmedAddress = address.trim()
    if (!trimmedAddress) { setError({ field: 'address', message: 'Enter the bridge address first.' }); return }
    if (!token.trim()) { setError({ field: 'token', message: 'Paste the bridge token first.' }); return }
    const link = manualPairing(trimmedAddress, token, httpsPort)
    if (!link || !URL.canParse(link.baseURL)) {
      setError({ field: 'address', message: 'Enter a bridge host and port, or paste your pairing link.' })
      return
    }
    const target = new URL(link.baseURL)
    if (target.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      setError({ field: 'address', message: 'Use an HTTPS address for a bridge on another device. HTTP only works on this PC.' })
      return
    }
    flying.current = true
    setBusy(true)
    setError(null)
    try {
      const candidate = { baseUrl: link.baseURL, token: link.token }
      await verifyPairing(candidate)
      onConnected(candidate)
    } catch (failure) {
      if (failure instanceof Error && 'kind' in failure && failure.kind === 'unauthorized') {
        setError({ field: 'token', message: 'The bridge rejected this token. Paste the current token from your PC.' })
      } else {
        setError({ message: failure instanceof Error && failure.message ? failure.message : friendlyError(failure).message })
      }
    } finally {
      flying.current = false
      setBusy(false)
    }
  }

  return (
    <main className="pairing">
      <div className="pairing-col">
        {onSite ? <a href="/" aria-label="Interfrange home"><Lockup animate /></a> : <Lockup animate />}
        <p role="status">{fromLink
          ? 'Both fields are filled in. Check the bridge address before you connect.'
          : 'Paste a pairing link into either field, or enter the bridge details from your PC.'}</p>
        <form className="pairing-form" onSubmit={event => { event.preventDefault(); void connect() }}>
          <div>
            <label htmlFor="bridge-address">Bridge address</label>
            <input id="bridge-address" ref={addressInput} {...validation('address')} value={address} onPaste={pasteLink} disabled={busy} autoCapitalize="none" inputMode="url" onChange={event => edit('address', event.target.value)}
              placeholder="Address or pairing link" autoComplete="off" spellCheck={false} />
            {error?.field === 'address' && <p id="pairing-error" className="pairing-error" role="alert">{error.message}</p>}
          </div>
          <div>
            <label htmlFor="bridge-token">Bridge token</label>
            <input id="bridge-token" ref={tokenInput} {...validation('token')} type="password" value={token} onPaste={pasteLink} disabled={busy} onChange={event => edit('token', event.target.value)}
              placeholder="Paste your bridge token" autoComplete="off" />
            {error?.field === 'token' && <p id="pairing-error" className="pairing-error" role="alert">{error.message}</p>}
          </div>
          {error && !error.field && <p className="pairing-error" role="alert">{error.message}</p>}
          <button className="connect-btn" type="submit" disabled={busy} aria-busy={busy}>
            {busy ? 'Connecting…' : 'Connect'}<Icon name="next" size={16} />
          </button>
          <span className="pairing-note">Closing or reloading this tab clears your token.</span>
        </form>
      </div>
      <details className="pairing-help">
        <summary><Icon name="next" size={16} />Where do I find a pairing link?</summary>
        <p>In Interfrange on Windows, open <strong>Settings</strong>, choose <strong>Pair a phone</strong>, then <strong>Copy pairing link</strong>. Keep the link private. It contains your token.</p>
        <p>On this PC, use the original address. On another device, enter your private HTTPS bridge address.</p>
      </details>
    </main>
  )
}
