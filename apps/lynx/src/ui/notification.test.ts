import { describe, expect, it } from 'vitest'
import { notificationDestination, notificationNonce } from './notification.js'

describe('notificationDestination', () => {
  it('ignores malformed JSON and missing or empty thread ids', () => {
    expect(notificationDestination('not json')).toBeNull()
    expect(notificationDestination('{}')).toBeNull()
    expect(notificationDestination('{"threadId":""}')).toBeNull()
    expect(notificationDestination('{"threadId":"  "}')).toBeNull()
    expect(notificationDestination('42')).toBeNull()
    expect(notificationDestination('null')).toBeNull()
  })
  it('routes bot selections to the bot surface with the profile as recipient', () => {
    expect(notificationDestination(JSON.stringify({ threadId: 't1', selection: 'bot:chef', title: 'Chef' })))
      .toEqual({ kind: 'bot', id: 'chef', title: 'Chef', recipient: 'chef' })
  })
  it('routes agent threads by their id suffix', () => {
    expect(notificationDestination(JSON.stringify({ threadId: 't2', selection: 'agentThread:abc', title: '' })))
      .toEqual({ kind: 'agent', id: 'abc', title: 'Interfrange', recipient: 'Hermes' })
  })
  it('routes sessions to threads by their id suffix', () => {
    expect(notificationDestination(JSON.stringify({ threadId: 't3', selection: 'session:s1', title: 'Chat' })))
      .toEqual({ kind: 'thread', id: 's1', title: 'Chat', recipient: 'Hermes' })
  })
  it('falls back to the bare thread id for missing or unrecognized selections', () => {
    expect(notificationDestination(JSON.stringify({ threadId: 't4' })))
      .toEqual({ kind: 'thread', id: 't4', title: 'Interfrange', recipient: 'Hermes' })
    expect(notificationDestination(JSON.stringify({ threadId: 't5', selection: 'other:x', title: 'T' })))
      .toEqual({ kind: 'thread', id: 't5', title: 'T', recipient: 'Hermes' })
  })
  it('reads the nonce for delivery dedupe', () => {
    expect(notificationNonce(JSON.stringify({ nonce: '99', threadId: 't' }))).toBe('99')
    expect(notificationNonce('junk')).toBe('')
  })
})
