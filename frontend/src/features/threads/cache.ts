import type { MyThread, ThreadListUpdate } from './types'

/**
 * Show a new message on "My threads": latest preview, activity time, one more unread, and the thread
 * moves to the top. Returns `undefined` when the thread is not in the list, so the caller refetches.
 */
export function applyListUpdate(list: MyThread[], update: ThreadListUpdate): MyThread[] | undefined {
  if (!list.some((t) => t.id === update.thread_id)) return undefined
  const updated = list.map((t) =>
    t.id === update.thread_id
      ? { ...t, last_message: update.last_message, last_activity: update.last_activity, unread_count: t.unread_count + 1, message_count: t.message_count + 1 }
      : t,
  )
  return updated.sort((a, b) => Date.parse(b.last_activity) - Date.parse(a.last_activity))
}

export const clearThreadUnread = (list: MyThread[], threadId: number) =>
  list.map((t) => (t.id === threadId && t.unread_count > 0 ? { ...t, unread_count: 0 } : t))
