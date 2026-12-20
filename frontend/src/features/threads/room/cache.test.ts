import { describe, expect, it } from 'vitest'
import { flattenChat, latestIncomingId, markFailed, markSending, removeByTempId, removeMessage, setEdited, setPinned, setReactions, upsertMessage, type ChatData } from './cache'
import type { RoomMessage } from '../types'

const msg = (id: number, over: Partial<RoomMessage> = {}): RoomMessage => ({
  id, thread_id: 1, sender_id: 2, sender: { id: 2, name: 'Ada', username: 'ada', avatar: null }, text_content: `m${id}`, is_ai_response: false,
  is_edited: false, is_pinned: false, reply_to: null, reply_to_id: null, attachments: [], reactions: {}, status: 'sent', sent_at: `2026-12-19T10:0${id}:00Z`, edited_at: null, ...over,
})
const page = (messages: RoomMessage[]) => ({ messages, hasMore: false, oldestId: messages[0]?.id ?? null })
const chat = (): ChatData => ({ pages: [page([msg(3), msg(4)]), page([msg(1), msg(2)])], pageParams: [undefined, 3] })

describe('room cache helpers', () => {
  it('flattens newest-first pages into chronological order', () => {
    expect(flattenChat(chat()).map((m) => m.id)).toEqual([1, 2, 3, 4])
    expect(flattenChat(undefined)).toEqual([])
  })

  it('appends new messages and ignores a repeat', () => {
    const once = upsertMessage(chat(), msg(5))
    expect(flattenChat(once).map((m) => m.id)).toEqual([1, 2, 3, 4, 5])
    expect(flattenChat(upsertMessage(once, msg(5))).filter((m) => m.id === 5)).toHaveLength(1)
  })

  it('replaces our optimistic copy in place when the broadcast arrives', () => {
    const local = msg(-1, { client_temp_id: 't1', local: 'sending', sender_id: 1 })
    const confirmed = upsertMessage(upsertMessage(chat(), local), msg(9, { client_temp_id: 't1', sender_id: 1 }))
    expect(flattenChat(confirmed).map((m) => m.id)).toEqual([1, 2, 3, 4, 9])
    expect(flattenChat(confirmed).at(-1)?.local).toBeUndefined()
  })

  it('returns the same object when an event changes nothing', () => {
    const d = chat()
    expect(removeMessage(d, 99)).toBe(d)
    expect(setPinned(d, 99, true)).toBe(d)
    expect(setEdited(d, 99, 'x', null)).toBe(d)
    expect(setReactions(d, 99, {})).toBe(d)
    expect(setPinned(d, 1, false)).toBe(d)
  })

  it('applies edits, pins, reactions and deletes', () => {
    const d = chat()
    expect(flattenChat(setEdited(d, 2, 'fixed', '2026-12-19T11:00:00Z')).find((m) => m.id === 2)).toMatchObject({ text_content: 'fixed', is_edited: true })
    expect(flattenChat(setPinned(d, 3, true)).find((m) => m.id === 3)?.is_pinned).toBe(true)
    expect(flattenChat(setReactions(d, 4, { '🔥': { emoji: '🔥', count: 1, users: [2] } })).at(-1)?.reactions).toHaveProperty('🔥')
    expect(flattenChat(removeMessage(d, 1)).map((m) => m.id)).toEqual([2, 3, 4])
  })

  it('fails, retries and discards only local messages', () => {
    const d = upsertMessage(chat(), msg(-1, { client_temp_id: 't1', local: 'sending' }))
    const failed = markFailed(d, 't1', 'Slow down')
    expect(flattenChat(failed).at(-1)).toMatchObject({ local: 'failed', error: 'Slow down' })
    expect(flattenChat(markSending(failed, 't1')).at(-1)).toMatchObject({ local: 'sending' })
    expect(flattenChat(removeByTempId(failed, 't1')).map((m) => m.id)).toEqual([1, 2, 3, 4])
    const confirmed = upsertMessage(chat(), msg(5, { client_temp_id: 't2' }))
    expect(markFailed(confirmed, 't2')).toBe(confirmed)
  })

  it('finds the newest message from someone else', () => {
    expect(latestIncomingId([msg(1), msg(7), msg(9, { sender_id: 1 }), msg(-2, { local: 'sending' })], 1)).toBe(7)
    expect(latestIncomingId([msg(9, { sender_id: 1 })], 1)).toBeNull()
  })
})
