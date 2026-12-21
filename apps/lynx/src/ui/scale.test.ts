import { expect, it } from 'vitest'
import { comparison } from './scale.js'
import { chatReducer, historyToSegments, initialChatState } from './store.js'

const scale = { type: 'scale', id: 'tape', label: 'Minutes', unit: 'MB', min: 5, max: 180, step: 5, initial: 45, rows: [] }
const header = { status: 'building', scale }
const ready = { status: 'ready', scale: { ...scale, rows: [{ label: 'PCM', rate: 11.52 }] } }

it('keeps a local choice through activity updates and reconnect, not across pairings or chats', () => {
  const phone = {}
  const start = chatReducer(initialChatState, { type: 'card', id: 'live', content: header })
  comparison(phone, 'a', header)!.choose(60)
  const next = chatReducer(start, { type: 'card', id: 'live', content: ready })
  expect(next.segments).toHaveLength(1)
  const history = historyToSegments([{ id: 'saved-42', role: 'activity', activityType: 'open-generative-ui', activityContent: ready }])
  for (const row of [next.segments[0], history[0]]) {
    if (row.kind !== 'message') throw Error('Expected a card')
    const result = comparison(phone, 'a', JSON.parse(row.text))!
    expect(result.read() * result.rows[0].rate).toBeCloseTo(691.2)
  }
  expect(comparison(phone, 'b', ready)!.read()).toBe(45)
  expect(comparison({}, 'a', ready)!.read()).toBe(45)
})

it('rejects malformed data and ignores off-grid edits', () => {
  const control = comparison({}, 'a', header)!
  for (const value of [0, 44, Infinity, 181]) control.choose(value)
  expect(control.read()).toBe(45)
  for (const invalid of [{ step: 0 }, { rows: [null] }, { rows: [{ label: 'a', rate: -1 }] }, { id: {} }]) {
    expect(comparison({}, 'a', { ...header, scale: { ...scale, ...invalid } })).toBeUndefined()
  }
})
