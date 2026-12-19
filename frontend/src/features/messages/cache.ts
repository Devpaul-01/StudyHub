import type { InfiniteData } from '@tanstack/react-query'
import type { Conversation, ConversationsData, DirectMessage, ReactionMap, ThreadMessage, ThreadPage } from './types'

/**
 * Pure helpers that apply one socket event to the cached data. They never mutate their input, and
 * return it unchanged when the event does not apply, so realtime.ts stays a thin wiring layer and
 * the rules live in one testable place.
 */

export type ThreadPageData = ThreadPage & { isBlockedByMe: boolean; blockedByPartner: boolean }
/** Pages are newest first; messages inside a page are oldest first. */
export type ThreadData = InfiniteData<ThreadPageData, number | undefined>

function mapMessages(d: ThreadData, fn: (m: ThreadMessage) => ThreadMessage | null): ThreadData {
  let changed = false
  const pages = d.pages.map((p) => {
    const messages: ThreadMessage[] = []
    let pageChanged = false
    for (const m of p.messages) {
      const next = fn(m)
      if (next !== m) pageChanged = true
      if (next) messages.push(next)
    }
    if (pageChanged) changed = true
    return pageChanged ? { ...p, messages } : p
  })
  return changed ? { ...d, pages } : d
}

/** Flatten to one chronological list (oldest first). */
export function flattenThread(d: ThreadData | undefined): ThreadMessage[] {
  if (!d) return []
  return [...d.pages].reverse().flatMap((p) => p.messages)
}

/**
 * Add a message, or replace the one it confirms: matched by id, or by `client_temp_id` for the
 * optimistic copy this device created. New messages go at the end of the newest page.
 */
export function upsertMessage(d: ThreadData, msg: ThreadMessage): ThreadData {
  const matches = (m: ThreadMessage) => m.id === msg.id || (!!msg.client_temp_id && m.client_temp_id === msg.client_temp_id)
  if (d.pages.some((p) => p.messages.some(matches))) return mapMessages(d, (m) => (matches(m) ? msg : m))
  const [first, ...rest] = d.pages
  if (!first) return d
  return { ...d, pages: [{ ...first, messages: [...first.messages, msg] }, ...rest] }
}

export const removeMessage = (d: ThreadData, id: number) => mapMessages(d, (m) => (m.id === id ? null : m))
export const removeByTempId = (d: ThreadData, tempId: string) => mapMessages(d, (m) => (m.client_temp_id === tempId && m.local ? null : m))

export const setReactions = (d: ThreadData, id: number, reactions: ReactionMap) =>
  mapMessages(d, (m) => (m.id === id ? { ...m, reactions } : m))

/** Deleted for everyone: keep a tombstone so the other person is not left wondering. */
export const tombstone = (d: ThreadData, id: number) =>
  mapMessages(d, (m) => (m.id === id ? { ...m, is_deleted: true, body: null, resources: [], reactions: {} } : m))

export const markRead = (d: ThreadData, ids: number[], readAt: string | null = null) => {
  const set = new Set(ids)
  return mapMessages(d, (m) => (set.has(m.id) && !m.is_read ? { ...m, is_read: true, read_at: readAt ?? m.read_at } : m))
}

export const markFailed = (d: ThreadData, tempId: string, error?: string) =>
  mapMessages(d, (m) => (m.client_temp_id === tempId && m.local ? { ...m, local: 'failed', error } : m))

export const markSending = (d: ThreadData, tempId: string) =>
  mapMessages(d, (m) => (m.client_temp_id === tempId && m.local ? { ...m, local: 'sending', error: undefined } : m))

/** Ids of messages from the partner that are still unread: what to mark as read once they are on screen. */
export const unreadIncomingIds = (messages: ThreadMessage[]) => messages.filter((m) => !m.from_me && !m.is_read && !m.is_deleted && !m.local).map((m) => m.id)

// ---- conversations list ----

const timeOf = (c: Conversation) => (c.last_message?.sent_at ? Date.parse(c.last_message.sent_at) : 0)
const sortByRecent = (list: Conversation[]) => [...list].sort((a, b) => timeOf(b) - timeOf(a))
const withTotals = (conversations: Conversation[]): ConversationsData => ({
  conversations,
  total_conversations: conversations.length,
  total_unread: conversations.reduce((n, c) => n + c.unread_count, 0),
})

export function previewOf(msg: Pick<DirectMessage, 'body' | 'resources'>): string {
  if (msg.body) return msg.body.slice(0, 100)
  return msg.resources[0]?.type ?? 'Attachment'
}

/**
 * Show `msg` as the latest message of the conversation with `partnerId` and move it to the top.
 * Returns `undefined` when that partner is not in the list (a brand-new connection), so the
 * caller can refetch instead of guessing at the partner's profile.
 */
export function bumpConversation(data: ConversationsData, partnerId: number, msg: DirectMessage, opts: { incrementUnread: boolean }): ConversationsData | undefined {
  if (!data.conversations.some((c) => c.partner.id === partnerId)) return undefined
  const updated = data.conversations.map((c) =>
    c.partner.id !== partnerId
      ? c
      : {
          ...c,
          unread_count: opts.incrementUnread ? c.unread_count + 1 : c.unread_count,
          last_message: {
            id: msg.id,
            preview: previewOf(msg),
            sent_at: msg.sent_at,
            body: msg.body,
            is_read: msg.is_read,
            is_deleted: msg.is_deleted,
            from_me: msg.from_me,
            resources: msg.resources,
          },
        },
  )
  return withTotals(sortByRecent(updated))
}

export const clearUnread = (data: ConversationsData, partnerId: number) =>
  withTotals(data.conversations.map((c) => (c.partner.id === partnerId && c.unread_count > 0 ? { ...c, unread_count: 0 } : c)))

/** Apply `online_statuses` (`{ "<userId>": boolean }`). */
export const setOnline = (data: ConversationsData, statuses: Record<string, boolean>): ConversationsData => ({
  ...data,
  conversations: data.conversations.map((c) => {
    const online = statuses[String(c.partner.id)]
    return online === undefined || online === c.partner_online ? c : { ...c, partner_online: online }
  }),
})
