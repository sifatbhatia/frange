import { describe, expect, it } from 'vitest'
import { manualPairing, normalizeBaseURL, parsePairingLink } from './pairing.js'

// Mirrors the Kotlin pairing tests in apps/android HelperTests.kt.
describe('normalizeBaseURL', () => {
  it('normalizes host, host:port and full origins', () => {
    expect(normalizeBaseURL('localhost')).toBe('http://localhost:8787')
    expect(normalizeBaseURL('192.168.1.5:9000')).toBe('http://192.168.1.5:9000')
    expect(normalizeBaseURL('https://bridge.example.com')).toBe('https://bridge.example.com:8787')
  })

  it('rejects blanks and non-http schemes', () => {
    expect(normalizeBaseURL('  ')).toBeNull()
    expect(normalizeBaseURL('ftp://bridge.example.com')).toBeNull()
  })
})

describe('parsePairingLink', () => {
  it('uses the hosted HTTPS port consistently for manual, fragment and QR links', () => {
    const expected = { baseURL: 'https://bridge.example.com:443', token: 'test' }
    expect(manualPairing('https://bridge.example.com', 'test', 443)).toEqual(expected)
    expect(parsePairingLink('https://bridge.example.com/#pair=test', 443)).toEqual(expected)
    expect(parsePairingLink('hc://pair?host=https%3A%2F%2Fbridge.example.com&token=test', 443)).toEqual(expected)
    expect(parsePairingLink('https://bridge.example.com:9443/#pair=test', 443)?.baseURL).toBe('https://bridge.example.com:9443')
    expect(manualPairing('localhost', 'test', 443)?.baseURL).toBe('http://localhost:8787')
  })

  it('parses the QR link and the web fragment link identically', () => {
    const qr = parsePairingLink('hermescompanion://pair?host=localhost%3A8787&token=test%2Btoken')
    const web = parsePairingLink('http://localhost:8787/#pair=test%2Btoken')
    expect(qr?.baseURL).toBe('http://localhost:8787')
    expect(qr?.token).toBe('test+token')
    expect(web).toEqual(qr)
  })

  it('parses the short hc scheme', () => {
    const link = parsePairingLink('hc://pair?host=192.168.1.5&token=abc')
    expect(link).toEqual({ baseURL: 'http://192.168.1.5:8787', token: 'abc' })
  })

  it('rejects missing token and empty fragment token', () => {
    expect(parsePairingLink('hermescompanion://pair?host=localhost')).toBeNull()
    expect(parsePairingLink('http://localhost:8787/#pair=')).toBeNull()
  })

  it('rejects unknown schemes and non-pair hosts', () => {
    expect(parsePairingLink('ftp://x/#pair=abc')).toBeNull()
    expect(parsePairingLink('hermescompanion://other?host=localhost&token=abc')).toBeNull()
  })
})

describe('manualPairing', () => {
  it('accepts host:port, bare hosts and explicit https origins', () => {
    expect(manualPairing('192.168.1.10:8787', 'tok')).toEqual({ baseURL: 'http://192.168.1.10:8787', token: 'tok' })
    expect(manualPairing('bridge.local', 'tok')).toEqual({ baseURL: 'http://bridge.local:8787', token: 'tok' })
    expect(manualPairing('https://bridge.example.com', 'tok')).toEqual({ baseURL: 'https://bridge.example.com:8787', token: 'tok' })
    expect(manualPairing('https://bridge.example.com:9443', 'tok')).toEqual({ baseURL: 'https://bridge.example.com:9443', token: 'tok' })
  })

  it('rejects whitespace, query, fragment, userinfo and non-http schemes', () => {
    expect(manualPairing('192.168.1.10 8787', 'tok')).toBeNull()
    expect(manualPairing('http://bridge:8787?x=1', 'tok')).toBeNull()
    expect(manualPairing('http://bridge:8787#frag', 'tok')).toBeNull()
    expect(manualPairing('http://user@bridge:8787', 'tok')).toBeNull()
    expect(manualPairing('ftp://bridge', 'tok')).toBeNull()
    expect(manualPairing('   ', 'tok')).toBeNull()
  })

  it('requires a nonempty trimmed token', () => {
    expect(manualPairing('bridge:8787', '')).toBeNull()
    expect(manualPairing('bridge:8787', '   ')).toBeNull()
    expect(manualPairing('bridge:8787', '  tok  ')).toEqual({ baseURL: 'http://bridge:8787', token: 'tok' })
  })
})
