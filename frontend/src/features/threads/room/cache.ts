import type { InfiniteData } from '@tanstack/react-query'
import type { ChatPage, ChatReactions, RoomMessage } from '../types'

/**
 * Pure helpers that apply one socket event to a thread's cached messages. They never mutate their
 * input and return it unchanged when the event does not apply.
 */
export type ChatData = InfiniteData<ChatPage, number | undefined>

function mapMessages(d: ChatData, fn: (m: RoomMessage) => RoomMessage | null): ChatData {
  let changed = false
  const pages = d.pages.map((p) => {
    const messages: RoomMessage[] = []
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

/** Pages are newest first; flatten to one chronological list. */
export function flattenChat(d: ChatData | undefined): RoomMessage[] {
  return d ? [...d.pages].reverse().flatMap((p) => p.messages) : []
}

/** Add a message, or replace the one it confirms (matched by id, or by `client_temp_id` for our optimistic copy). */
export function upsertMessage(d: ChatData, msg: RoomMessage): ChatData {
  const matches = (m: RoomMessage) => m.id === msg.id || (!!msg.client_temp_id && m.client_temp_id === msg.client_temp_id)
  if (d.pages.some((p) => p.messages.some(matches))) return mapMessages(d, (m) => (matches(m) ? msg : m))
  const [first, ...rest] = d.pages
  return first ? { ...d, pages: [{ ...first, messages: [...first.messages, msg] }, ...rest] } : d
}

export const removeMessage = (d: ChatData, id: number) => mapMessages(d, (m) => (m.id === id ? null : m))
export const removeByTempId = (d: ChatData, tempId: string) => mapMessages(d, (m) => (m.client_temp_id === tempId && m.local ? null : m))

export const setReactions = (d: ChatData, id: number, reactions: ChatReactions) => mapMessages(d, (m) => (m.id === id ? { ...m, reactions } : m))

export const setEdited = (d: ChatData, id: number, text: string, editedAt: string | null) =>
  mapMessages(d, (m) => (m.id === id ? { ...m, text_content: text, is_edited: true, edited_at: editedAt } : m))

export const setPinned = (d: ChatData, id: number, pinned: boolean) => mapMessages(d, (m) => (m.id === id && m.is_pinned !== pinned ? { ...m, is_pinned: pinned } : m))

export const markFailed = (d: ChatData, tempId: string, error?: string) =>
  mapMessages(d, (m) => (m.client_temp_id === tempId && m.local ? { ...m, local: 'failed', error } : m))

export const markSending = (d: ChatData, tempId: string) =>
  mapMessages(d, (m) => (m.client_temp_id === tempId && m.local ? { ...m, local: 'sending', error: undefined } : m))

/** Messages from other people, newest id: what the read marker should reach. */
export const latestIncomingId = (messages: RoomMessage[], me: number): number | null => {
  const incoming = messages.filter((m) => m.sender_id !== me && !m.local)
  return incoming.length ? Math.max(...incoming.map((m) => m.id)) : null
}
