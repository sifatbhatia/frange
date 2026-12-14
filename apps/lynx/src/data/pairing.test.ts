import { describe, expect, it } from 'vitest'
import { normalizeBaseURL, parsePairingLink } from './pairing.js'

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
