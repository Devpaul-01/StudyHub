import { describe, expect, it } from 'vitest'
import { SseParser } from './sse'

describe('SseParser', () => {
  it('parses complete events', () => {
    const p = new SseParser()
    expect(p.push('data: {"a":1}\n\ndata: {"a":2}\n\n')).toEqual([
      { event: 'message', data: '{"a":1}', id: undefined },
      { event: 'message', data: '{"a":2}', id: undefined },
    ])
  })

  it('reassembles events split across chunks, even mid-line', () => {
    const p = new SseParser()
    expect(p.push('event: tok')).toEqual([])
    expect(p.push('en\ndata: hel')).toEqual([])
    expect(p.push('lo\n\n')).toEqual([{ event: 'token', data: 'hello', id: undefined }])
  })

  it('joins multi-line data, handles CRLF and ignores comments', () => {
    const p = new SseParser()
    expect(p.push(': keep-alive\r\nid: 7\r\ndata: a\r\ndata: b\r\n\r\n')).toEqual([{ event: 'message', data: 'a\nb', id: '7' }])
  })

  it('does not emit an event until the blank line arrives', () => {
    const p = new SseParser()
    expect(p.push('data: pending\n')).toEqual([])
    expect(p.push('\n')).toHaveLength(1)
  })
})
