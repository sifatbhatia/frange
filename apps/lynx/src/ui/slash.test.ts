import { describe, expect, it } from 'vitest'
import { applyCompletion, localSlash, slashCommand, slashKey } from './slash.js'

describe('applyCompletion', () => {
  it('replaces the first token when replace_from is zero', () => {
    expect(applyCompletion('/mo', '/model', 0)).toBe('/model ')
  })
  it('replaces inside arguments using a codepoint offset', () => {
    expect(applyCompletion('/search old', '/searching', 0)).toBe('/searching ')
    expect(applyCompletion('/search qu', 'query', 8)).toBe('/search query ')
  })
  it('falls back to the last whitespace-bound token when the offset is invalid', () => {
    expect(applyCompletion('/search qu', 'query')).toBe('/search query ')
    expect(applyCompletion('/search qu', 'query', null)).toBe('/search query ')
    expect(applyCompletion('/search qu', 'query', 99)).toBe('/search query ')
    expect(applyCompletion('/search qu', 'query', -2)).toBe('/search query ')
  })
  it('never doubles the slash and appends exactly one trailing space', () => {
    expect(applyCompletion('/mo', 'model', 0)).toBe('/model ')
    expect(applyCompletion('/mo', '/model ', 0)).toBe('/model ')
  })
  it('counts Unicode code points rather than UTF-16 units', () => {
    const draft = '/run 😀x'
    // Offset 6 in code points is just after the emoji; UTF-16 would split its surrogate pair.
    expect(applyCompletion(draft, 'y', 6)).toBe('/run 😀y ')
    expect(applyCompletion('/😀 ab', 'x', 4)).toBe('/😀 ax ')
    expect(applyCompletion('/😀 ab', 'x', 3)).toBe('/😀 x ')
  })
})

describe('slashKey', () => {
  it('treats slash-prefixed, bare, and trailing-space forms as one command', () => {
    expect(slashKey('/new')).toBe('new')
    expect(slashKey('new ')).toBe('new')
    expect(slashKey('/NEW')).toBe('new')
    expect(slashKey('/newer')).toBe('newer')
  })
})

describe('localSlash', () => {
  it('recognizes only the exact bare commands', () => {
    expect(localSlash('/new')).toBe('new')
    expect(localSlash(' /clear ')).toBe('clear')
    expect(localSlash('/model')).toBe('model')
    expect(localSlash('/model gpt-5')).toBeNull()
    expect(localSlash('/newer')).toBeNull()
    expect(localSlash('hello /new')).toBeNull()
  })
})

describe('slashCommand', () => {
  it('accepts commands with or without arguments', () => {
    expect(slashCommand('/search quantum')).toBe('/search quantum')
    expect(slashCommand('/new')).toBe('/new')
  })
  it('rejects paths and ordinary text', () => {
    expect(slashCommand('/usr/bin')).toBeNull()
    expect(slashCommand('hello')).toBeNull()
    expect(slashCommand(' /')).toBeNull()
  })
})
