import { describe, expect, it } from 'vitest'
import { quoteText } from './quote.js'

describe('quoteText', () => {
  it('prefixes a single line and ends with a newline', () => {
    expect(quoteText('hello')).toBe('> hello\n')
  })
  it('prefixes every line of multiline text including blanks', () => {
    expect(quoteText('one\n\nthree')).toBe('> one\n> \n> three\n')
  })
})
