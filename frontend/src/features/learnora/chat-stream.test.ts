import { describe, expect, it } from 'vitest'
import { checkAttachment } from './attachments'
import { buildChatForm } from './api'
import { parseStreamEvent } from './chat-stream'

describe('parseStreamEvent', () => {
  it('reads the events the backend emits', () => {
    expect(parseStreamEvent('{"type":"start","model":"m","provider":"p"}')).toEqual({ kind: 'start', model: 'm', provider: 'p' })
    expect(parseStreamEvent('{"content":"Hel"}')).toEqual({ kind: 'content', text: 'Hel' })
    expect(parseStreamEvent('{"type":"provider_switch","new_provider":"q"}')).toEqual({ kind: 'provider_switch', provider: 'q' })
    expect(parseStreamEvent('{"error":"busy","code":"provider_busy"}')).toEqual({ kind: 'error', message: 'busy', code: 'provider_busy' })
    expect(parseStreamEvent('{"type":"done","complete":false,"can_continue":true,"quota":{"daily_used":3,"daily_limit":50,"remaining":47}}')).toEqual({
      kind: 'done', complete: false, canContinue: true, code: undefined, quota: { daily_used: 3, daily_limit: 50, remaining: 47 },
    })
  })

  it('ignores bookkeeping and garbage instead of throwing', () => {
    expect(parseStreamEvent('{"complete":true}').kind).toBe('ignored')
    expect(parseStreamEvent('{"type":"model_retry"}').kind).toBe('ignored')
    expect(parseStreamEvent('not json').kind).toBe('ignored')
    expect(parseStreamEvent('42').kind).toBe('ignored')
  })

  it('treats a done event without a quota as having none', () => {
    expect(parseStreamEvent('{"type":"done","complete":true,"can_continue":false}')).toMatchObject({ kind: 'done', complete: true, quota: undefined })
  })
})

describe('buildChatForm', () => {
  it('gives every attachment its own field so the server sees all of them', () => {
    const form = buildChatForm({ conversationId: 7, text: 'hi', mode: 'explain', files: [new File(['a'], 'a.py'), new File(['b'], 'b.txt')], postId: 3 })
    expect(form.get('conversation_id')).toBe('7')
    expect(form.get('message')).toBe('hi')
    expect(form.get('mode')).toBe('explain')
    expect(form.get('post_id')).toBe('3')
    expect([...form.keys()].filter((k) => k.startsWith('file_'))).toEqual(['file_0', 'file_1'])
    expect(form.has('is_continue')).toBe(false)
  })

  it('marks a continuation', () => {
    expect(buildChatForm({ conversationId: 1, text: '', mode: 'fast_response', files: [], isContinue: true }).get('is_continue')).toBe('true')
  })
})

describe('checkAttachment', () => {
  it('accepts supported files and explains rejections', () => {
    expect(checkAttachment(new File(['x'], 'notes.pdf'))).toBeUndefined()
    expect(checkAttachment(new File(['x'], 'run.exe'))).toMatch(/isn’t a supported file type/)
    expect(checkAttachment(new File([], 'empty.txt'))).toMatch(/empty/)
    expect(checkAttachment(new File([new Uint8Array(400_001)], 'big.py'))).toMatch(/limit for this kind of file/)
    expect(checkAttachment(new File([new Uint8Array(400_001)], 'photo.png'))).toBeUndefined()
  })
})
