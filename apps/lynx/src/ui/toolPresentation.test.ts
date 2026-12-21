import { describe, expect, it } from 'vitest'
import { toolLines, toolTitle } from './toolPresentation.js'

describe('tool excerpts', () => {
  it('shows the returned list once and does not present a failed request as completed', () => {
    const input = '{"todos":[{"content":"Proof","status":"pending"}]}'
    expect(toolLines('todo_list', input, input.replace('pending', 'in_progress'))).toEqual([{ text: 'Proof', detail: 'In progress' }])
    expect(toolLines('todo_list', input, '{"success":false,"error":"Busy"}')[0].text).toBe('Busy')
  })
  it('keeps readable lines for search and skill responses', () => {
    expect(toolTitle('hermes_web_search')).toBe('Web search')
    expect(toolLines('web_search', '{"query":"maps"}', '{"data":{"web":[{"url":"https://example.org/a","title":"Notes"}]}}'))
      .toEqual([{ text: 'maps' }, { text: 'Notes', detail: 'example.org' }])
    expect(toolLines('skill_view', '{"name":"atlas","file_path":"a.md"}', '{"content":"# Walk\\n## North"}'))
      .toEqual([{ text: 'atlas', detail: 'a.md' }, { text: 'Walk North' }])
  })
  it('keeps partial input, plain multiline output and unfamiliar responses legible', () => {
    expect(toolLines('terminal', '{"command":', 'a\nb')).toEqual([{ text: '{"command":' }, { text: 'a\nb' }])
    expect(toolLines('web_search', '', '{"data":{"web":[null]}}')[0].text).toContain('null')
    expect(toolLines('read_file', '{}', 'a'.repeat(9000))[0].text.length).toBeLessThan(300)
  })
})
