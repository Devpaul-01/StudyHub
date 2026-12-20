import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { paths } from '@/app/paths'
import { useCurrentUser } from '@/core/auth/use-auth'
import { useRealtimeStatus, useSocket, useSocketEvent } from '@/core/realtime/realtime'
import { useOnReconnect } from '@/lib/use-on-reconnect'
import { chatKey, membersKey, pinnedKey, threadDetailKey, threadKeys } from '../api'
import type { ChatReactions, RoomMessage } from '../types'
import { markFailed, removeMessage, setEdited, setPinned, setReactions, upsertMessage, type ChatData } from './cache'

export const typingKey = (threadId: number) => threadKeys.sub('typing', threadId)
/** `{ [userId]: name }` of people typing right now. */
export type TypingMap = Record<number, string>

const TYPING_TIMEOUT_MS = 8000
const typingTimers = new Map<string, ReturnType<typeof setTimeout>>()

/**
 * Joins the thread's live room and wires its socket events to the cache while the room is open
 * (events: services/websocket_threads.py). Rooms are lost when the socket drops, so the room is
 * joined again on every reconnect and the thread is refetched to catch up on what was missed.
 */
export function useRoomRealtime(threadId: number, enabled: boolean) {
  const qc = useQueryClient()
  const socket = useSocket()
  const status = useRealtimeStatus()
  const navigate = useNavigate()
  const me = useCurrentUser()

  useEffect(() => {
    if (!enabled || !socket || status !== 'connected') return
    socket.emit('join_thread_room', { thread_id: threadId })
    return () => void socket.emit('leave_thread_room', { thread_id: threadId })
  }, [enabled, socket, status, threadId])

  const patchChat = (fn: (d: ChatData) => ChatData) => qc.setQueryData<ChatData>(chatKey(threadId), (old) => (old ? fn(old) : old))
  const refreshRoster = () => {
    void qc.invalidateQueries({ queryKey: threadDetailKey(threadId) })
    void qc.invalidateQueries({ queryKey: membersKey(threadId) })
  }
  const leaveRoom = (message: string) => {
    toast.error(message)
    void qc.invalidateQueries({ queryKey: threadKeys.all })
    navigate(paths.threads, { replace: true })
  }

  useSocketEvent<RoomMessage>('new_thread_message', (m) => {
    if (m.thread_id !== threadId) return
    patchChat((d) => upsertMessage(d, m))
  })
  // The ack carries no body, only the ids. It matters when the broadcast was missed.
  useSocketEvent<{ id: number; client_temp_id: string | null; sent_at: string; status: string }>('thread_message_sent', (a) => {
    if (!a.client_temp_id) return
    patchChat((d) => {
      let found: RoomMessage | undefined
      for (const p of d.pages) found ??= p.messages.find((m) => m.client_temp_id === a.client_temp_id)
      return found?.local ? upsertMessage(d, { ...found, id: a.id, sent_at: a.sent_at, status: a.status, local: undefined, error: undefined }) : d
    })
  })
  useSocketEvent<{ client_temp_id?: string | null; message: string }>('thread_message_error', (e) => {
    if (e.client_temp_id) patchChat((d) => markFailed(d, e.client_temp_id!, e.message))
    else toast.error(e.message)
  })
  useSocketEvent<{ message: string }>('thread_error', (e) => toast.error(e.message))

  useSocketEvent<{ message_id: number; text_content: string; edited_at: string | null }>('thread_message_edited', (e) => patchChat((d) => setEdited(d, e.message_id, e.text_content, e.edited_at)))
  useSocketEvent<{ message_id: number }>('thread_message_deleted', (e) => {
    patchChat((d) => removeMessage(d, e.message_id))
    void qc.invalidateQueries({ queryKey: pinnedKey(threadId) })
  })
  const onPin = (pinned: boolean) => (e: { message_id: number }) => {
    patchChat((d) => setPinned(d, e.message_id, pinned))
    void qc.invalidateQueries({ queryKey: pinnedKey(threadId) })
  }
  useSocketEvent('thread_message_pinned', onPin(true))
  useSocketEvent('thread_message_unpinned', onPin(false))
  useSocketEvent<{ message_id: number; reactions: ChatReactions }>('thread_reactions_updated', (e) => patchChat((d) => setReactions(d, e.message_id, e.reactions)))

  const setTyping = (userId: number, name: string | null) => {
    const key = `${threadId}:${userId}`
    clearTimeout(typingTimers.get(key))
    typingTimers.delete(key)
    qc.setQueryData<TypingMap>(typingKey(threadId), (old) => {
      const next = { ...(old ?? {}) }
      if (name) next[userId] = name
      else delete next[userId]
      return next
    })
    if (name) typingTimers.set(key, setTimeout(() => setTyping(userId, null), TYPING_TIMEOUT_MS))
  }
  useSocketEvent<{ thread_id: number; user_id: number; user_name: string }>('thread_typing_started', (e) => {
    if (e.thread_id === threadId && e.user_id !== me.id) setTyping(e.user_id, e.user_name)
  })
  useSocketEvent<{ thread_id: number; user_id: number }>('thread_typing_stopped', (e) => {
    if (e.thread_id === threadId) setTyping(e.user_id, null)
  })

  useSocketEvent('thread_member_joined', refreshRoster)
  useSocketEvent('thread_member_left', refreshRoster)
  useSocketEvent('thread_member_role_updated', refreshRoster)
  useSocketEvent<{ user_id: number }>('thread_member_removed', (e) => {
    if (e.user_id === me.id) leaveRoom('You were removed from this thread.')
    else refreshRoster()
  })
  useSocketEvent<{ thread_id: number }>('thread_deleted', (e) => {
    if (e.thread_id === threadId) leaveRoom('This thread was deleted.')
  })
  useSocketEvent<{ thread_id: number }>('thread_updated', (e) => {
    if (e.thread_id === threadId) void qc.invalidateQueries({ queryKey: threadDetailKey(threadId) })
  })

  useOnReconnect(() => {
    void qc.invalidateQueries({ queryKey: chatKey(threadId) })
    void qc.invalidateQueries({ queryKey: pinnedKey(threadId) })
    refreshRoster()
  })
}
