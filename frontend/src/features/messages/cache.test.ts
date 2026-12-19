import { describe, expect, it } from 'vitest'
import {
  bumpConversation, clearUnread, flattenThread, markFailed, markRead, markSending, removeByTempId, removeMessage,
  setOnline, setReactions, tombstone, unreadIncomingIds, upsertMessage, type ThreadData,
} from './cache'
import type { Conversation, ConversationsData, ThreadMessage } from './types'

const msg = (id: number, over: Partial<ThreadMessage> = {}): ThreadMessage => ({
  id, sender_id: 2, receiver_id: 1, body: `m${id}`, status: 'sent', reactions: {}, resources: [], sent_at: `2026-12-19T10:0${id}:00`,
  is_read: false, read_at: null, from_me: false, is_deleted: false, client_temp_id: null, ...over,
})
const page = (messages: ThreadMessage[]) => ({ messages, hasMore: false, nextBeforeId: null, isBlockedByMe: false, blockedByPartner: false })
// Newest page first, as the infinite query stores it.
const thread = (): ThreadData => ({ pages: [page([msg(3), msg(4)]), page([msg(1), msg(2)])], pageParams: [undefined, 3] })

describe('thread cache helpers', () => {
  it('flattens pages into one chronological list', () => {
    expect(flattenThread(thread()).map((m) => m.id)).toEqual([1, 2, 3, 4])
    expect(flattenThread(undefined)).toEqual([])
  })

  it('appends a new message to the newest page', () => {
    const next = upsertMessage(thread(), msg(5))
    expect(flattenThread(next).map((m) => m.id)).toEqual([1, 2, 3, 4, 5])
  })

  it('replaces the optimistic copy in place when the server confirms it', () => {
    const optimistic = msg(-1, { from_me: true, sender_id: 1, receiver_id: 2, client_temp_id: 'tmp1', local: 'sending' })
    const withLocal = upsertMessage(thread(), optimistic)
    const confirmed = upsertMessage(withLocal, msg(9, { from_me: true, sender_id: 1, receiver_id: 2, client_temp_id: 'tmp1' }))
    const ids = flattenThread(confirmed).map((m) => m.id)
    expect(ids).toEqual([1, 2, 3, 4, 9])
    expect(flattenThread(confirmed).at(-1)?.local).toBeUndefined()
  })

  it('does not duplicate a message that arrives twice', () => {
    const once = upsertMessage(thread(), msg(5))
    expect(flattenThread(upsertMessage(once, msg(5))).filter((m) => m.id === 5)).toHaveLength(1)
  })

  it('returns the same object when nothing changes', () => {
    const d = thread()
    expect(removeMessage(d, 999)).toBe(d)
    expect(markRead(d, [999])).toBe(d)
    expect(setReactions(d, 999, {})).toBe(d)
  })

  it('marks failed, retries and discards a local message', () => {
    const d = upsertMessage(thread(), msg(-1, { client_temp_id: 'tmp1', local: 'sending' }))
    const failed = markFailed(d, 'tmp1', 'Rate limited')
    expect(flattenThread(failed).at(-1)).toMatchObject({ local: 'failed', error: 'Rate limited' })
    expect(flattenThread(markSending(failed, 'tmp1')).at(-1)).toMatchObject({ local: 'sending', error: undefined })
    expect(flattenThread(removeByTempId(failed, 'tmp1')).map((m) => m.id)).toEqual([1, 2, 3, 4])
  })

  it('never touches a confirmed message through the temp id helpers', () => {
    const d = upsertMessage(thread(), msg(5, { client_temp_id: 'tmp1' }))
    expect(markFailed(d, 'tmp1')).toBe(d)
    expect(removeByTempId(d, 'tmp1')).toBe(d)
  })

  it('applies read receipts, reactions, deletes and tombstones', () => {
    const d = thread()
    expect(flattenThread(markRead(d, [2, 3], '2026-12-19T11:00:00')).filter((m) => m.is_read).map((m) => m.id)).toEqual([2, 3])
    expect(flattenThread(setReactions(d, 4, { love: { count: 1, users: [2] } })).at(-1)?.reactions).toEqual({ love: { count: 1, users: [2] } })
    expect(flattenThread(removeMessage(d, 1)).map((m) => m.id)).toEqual([2, 3, 4])
    const dead = flattenThread(tombstone(d, 2)).find((m) => m.id === 2)
    expect(dead).toMatchObject({ is_deleted: true, body: null, resources: [] })
  })

  it('lists only real incoming unread messages to mark as read', () => {
    const list = [msg(1), msg(2, { is_read: true }), msg(3, { from_me: true }), msg(4, { is_deleted: true }), msg(5, { local: 'sending' })]
    expect(unreadIncomingIds(list)).toEqual([1])
  })
})

const conv = (id: number, unread = 0, sentAt: string | null = null): Conversation => ({
  partner: { id, username: `u${id}`, name: `User ${id}`, avatar: null, last_active: null },
  partner_online: false, unread_count: unread, is_blocked_by_me: false, blocked_by_partner: false,
  last_message: sentAt ? { id: id * 10, preview: 'old', sent_at: sentAt, body: 'old', is_read: true, is_deleted: false, from_me: false, resources: null } : null,
})
const list = (): ConversationsData => ({ conversations: [conv(2, 0, '2026-12-19T09:00:00'), conv(3, 1, '2026-12-19T08:00:00'), conv(4)], total_unread: 1, total_conversations: 3 })

describe('conversation list helpers', () => {
  it('moves the conversation to the top with the new preview and unread count', () => {
    const next = bumpConversation(list(), 3, msg(7, { sender_id: 3, body: 'hello there', sent_at: '2026-12-19T12:00:00' }), { incrementUnread: true })!
    expect(next.conversations.map((c) => c.partner.id)).toEqual([3, 2, 4])
    expect(next.conversations[0]).toMatchObject({ unread_count: 2, last_message: { preview: 'hello there', from_me: false } })
    expect(next.total_unread).toBe(2)
  })

  it('does not raise unread for messages you sent', () => {
    const next = bumpConversation(list(), 2, msg(8, { from_me: true, sent_at: '2026-12-19T12:00:00' }), { incrementUnread: false })!
    expect(next.conversations[0]).toMatchObject({ unread_count: 0 })
    expect(next.total_unread).toBe(1)
  })

  it('previews an attachment when there is no text', () => {
    const next = bumpConversation(list(), 2, msg(8, { body: null, resources: [{ url: 'https://x', type: 'image' }], sent_at: '2026-12-19T12:00:00' }), { incrementUnread: true })!
    expect(next.conversations[0]?.last_message?.preview).toBe('image')
  })

  it('reports an unknown partner so the caller can refetch', () => {
    expect(bumpConversation(list(), 99, msg(1), { incrementUnread: true })).toBeUndefined()
  })

  it('clears unread and recomputes the total', () => {
    const next = clearUnread(list(), 3)
    expect(next.conversations.find((c) => c.partner.id === 3)?.unread_count).toBe(0)
    expect(next.total_unread).toBe(0)
  })

  it('updates online dots from online_statuses', () => {
    const next = setOnline(list(), { '2': true })
    expect(next.conversations.find((c) => c.partner.id === 2)?.partner_online).toBe(true)
    expect(next.conversations.find((c) => c.partner.id === 3)?.partner_online).toBe(false)
  })
})
