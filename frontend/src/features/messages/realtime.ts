import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { useRealtimeStatus, useSocket, useSocketEvent } from '@/core/realtime/realtime'
import { useOnReconnect } from '@/lib/use-on-reconnect'
import { conversationsKey, messageKeys, threadKey, threadsPrefix, unreadMessagesKey } from './api'
import {
  bumpConversation, markFailed, markRead, removeMessage, setOnline, setReactions, tombstone, upsertMessage,
  type ThreadData,
} from './cache'
import type { ConversationsData, DirectMessage, ReactionMap, SocketErrorPayload } from './types'

/** Socket events whose `error` replies belong to direct messages (the threads feature shares the socket). */
const DM_EVENTS = new Set(['send_message', 'mark_read', 'delete_message_for_me', 'delete_message_for_everyone', 'add_message_reaction', 'remove_message_reaction', 'sync_state'])
/** The server stops sending typing updates when a user goes quiet; this is the safety net if `typing_stopped` is lost. */
const TYPING_TIMEOUT_MS = 8000

export const typingKey = (userId: number) => messageKeys.sub('typing', userId)

const typingTimers = new Map<number, ReturnType<typeof setTimeout>>()

/**
 * Socket event -> query cache wiring for direct messages (events: services/websocket_messages.py).
 * Mounted once (components/messages-realtime.tsx). On reconnect everything is refetched over REST:
 * simpler and safer than replaying missed events.
 */
export function useMessagesRealtime() {
  const qc = useQueryClient()
  const socket = useSocket()
  const status = useRealtimeStatus()

  const refreshUnread = () => void qc.invalidateQueries({ queryKey: unreadMessagesKey() })
  const refreshConversations = () => void qc.invalidateQueries({ queryKey: conversationsKey() })
  const patchThread = (partnerId: number, fn: (d: ThreadData) => ThreadData) =>
    qc.setQueryData<ThreadData>(threadKey(partnerId), (old) => (old ? fn(old) : old))
  const patchAllThreads = (fn: (d: ThreadData) => ThreadData) =>
    qc.setQueriesData<ThreadData>({ queryKey: threadsPrefix() }, (old) => (old ? fn(old) : old))
  const bump = (partnerId: number, msg: DirectMessage, incrementUnread: boolean) => {
    const current = qc.getQueryData<ConversationsData>(conversationsKey())
    if (!current) return
    const next = bumpConversation(current, partnerId, msg, { incrementUnread })
    if (next) qc.setQueryData(conversationsKey(), next)
    else refreshConversations() // a partner we have not listed yet (new connection)
  }

  useSocketEvent<DirectMessage>('new_message', (m) => {
    patchThread(m.sender_id, (d) => upsertMessage(d, m))
    bump(m.sender_id, m, true)
    refreshUnread()
  })
  // Echo to every tab of the sender; it carries `client_temp_id`, which resolves the optimistic copy.
  useSocketEvent<DirectMessage>('message_sent', (m) => {
    patchThread(m.receiver_id, (d) => upsertMessage(d, m))
    bump(m.receiver_id, m, false)
  })
  useSocketEvent<{ client_temp_id?: string | null; message: string }>('message_error', (e) => {
    if (e.client_temp_id) patchAllThreads((d) => markFailed(d, e.client_temp_id!, e.message))
    else toast.error(e.message)
  })
  useSocketEvent<SocketErrorPayload>('error', (e) => {
    if (!e.event || !DM_EVENTS.has(e.event)) return
    if (e.client_temp_id) patchAllThreads((d) => markFailed(d, e.client_temp_id!, e.message))
    else toast.error(e.message)
  })

  useSocketEvent<{ message_ids: number[]; reader_id: number }>('messages_read', ({ message_ids, reader_id }) => {
    patchThread(reader_id, (d) => markRead(d, message_ids, new Date().toISOString()))
  })
  useSocketEvent<{ message_id: number }>('message_deleted_for_everyone', ({ message_id }) => {
    patchAllThreads((d) => tombstone(d, message_id))
    refreshConversations()
    refreshUnread()
  })
  useSocketEvent<{ message_id: number }>('message_deleted_for_you', ({ message_id }) => {
    patchAllThreads((d) => removeMessage(d, message_id))
    refreshConversations()
    refreshUnread()
  })
  const onReaction = ({ message_id, reactions }: { message_id: number; reactions: ReactionMap }) =>
    patchAllThreads((d) => setReactions(d, message_id, reactions))
  useSocketEvent('reaction_added', onReaction)
  useSocketEvent('reaction_removed', onReaction)

  const setTyping = (userId: number, typing: boolean) => {
    clearTimeout(typingTimers.get(userId))
    typingTimers.delete(userId)
    qc.setQueryData(typingKey(userId), typing)
    if (typing) typingTimers.set(userId, setTimeout(() => qc.setQueryData(typingKey(userId), false), TYPING_TIMEOUT_MS))
  }
  useSocketEvent<{ user_id: number }>('typing_started', ({ user_id }) => setTyping(user_id, true))
  useSocketEvent<{ user_id: number }>('typing_stopped', ({ user_id }) => setTyping(user_id, false))

  // Connections coming and going are pushed; who was already online is asked once per connection.
  useSocketEvent<{ user_id: number; is_online: boolean }>('user_status_changed', ({ user_id, is_online }) => {
    qc.setQueryData<ConversationsData>(conversationsKey(), (old) => (old ? setOnline(old, { [user_id]: is_online }) : old))
  })
  useSocketEvent<{ statuses: Record<string, boolean> }>('online_statuses', ({ statuses }) => {
    qc.setQueryData<ConversationsData>(conversationsKey(), (old) => (old ? setOnline(old, statuses) : old))
  })
  useEffect(() => {
    if (status === 'connected') socket?.emit('get_online_status', {})
  }, [status, socket])

  // Answer to `request_unread_count`: the server already knows the number, so use it directly.
  useSocketEvent<{ count: number }>('unread_count', ({ count }) => {
    qc.setQueryData(unreadMessagesKey(), { unread_count: count })
  })

  useOnReconnect(() => void qc.invalidateQueries({ queryKey: messageKeys.all }))
}
