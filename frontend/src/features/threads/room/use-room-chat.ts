import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useCurrentUser } from '@/core/auth/use-auth'
import { useRealtimeStatus, useSocket } from '@/core/realtime/realtime'
import { chatKey, deleteThreadMessage, editThreadMessage, getChatPage, getPinned, myThreadsKey, pinnedKey, threadKeys } from '../api'
import { clearThreadUnread } from '../cache'
import type { ChatAttachment, MyThread, RoomMessage } from '../types'
import { flattenChat, latestIncomingId, markFailed, markSending, removeByTempId, removeMessage, setEdited, upsertMessage, type ChatData } from './cache'
import { typingKey, type TypingMap } from './realtime'

const CONFIRM_TIMEOUT_MS = 15_000
let localId = 0
const newTempId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

/** The room's messages, newest page first in the cache and flattened here. `fetchNextPage` loads older history. */
export function useRoomChat(threadId: number, enabled: boolean) {
  const query = useInfiniteQuery({
    queryKey: chatKey(threadId),
    queryFn: ({ pageParam, signal }) => getChatPage(threadId, pageParam, signal),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.hasMore && last.oldestId ? last.oldestId : undefined),
    staleTime: 60_000,
    enabled,
  })
  return { ...query, messages: flattenChat(query.data as ChatData | undefined) }
}

export const useRoomPinned = (threadId: number, enabled: boolean) =>
  useQuery({ queryKey: pinnedKey(threadId), queryFn: ({ signal }) => getPinned(threadId, signal), staleTime: 60_000, enabled })

export const useTypingUsers = (threadId: number): string[] => {
  const { data } = useQuery({ queryKey: typingKey(threadId), queryFn: (): TypingMap => ({}), enabled: false, initialData: {} as TypingMap, staleTime: Infinity })
  return Object.values(data)
}

/** Send a message over the socket with an optimistic copy. The room broadcast replaces it; `thread_message_error` fails it. */
export function useSendRoomMessage(threadId: number) {
  const qc = useQueryClient()
  const socket = useSocket()
  const status = useRealtimeStatus()
  const me = useCurrentUser()
  const connected = status === 'connected' && !!socket

  const patch = useCallback((fn: (d: ChatData) => ChatData) => qc.setQueryData<ChatData>(chatKey(threadId), (old) => (old ? fn(old) : old)), [qc, threadId])

  const emit = useCallback(
    (tempId: string, text: string, attachments: ChatAttachment[], replyToId: number | null) => {
      socket?.emit('send_thread_message', { thread_id: threadId, text_content: text, client_temp_id: tempId, reply_to_id: replyToId, attachments })
      setTimeout(() => patch((d) => markFailed(d, tempId, 'Not confirmed. Tap to retry.')), CONFIRM_TIMEOUT_MS)
    },
    [socket, threadId, patch],
  )

  const send = useCallback(
    (text: string, attachments: ChatAttachment[] = [], replyTo: RoomMessage | null = null) => {
      if (!connected) return false
      const tempId = newTempId()
      const optimistic: RoomMessage = {
        id: --localId,
        thread_id: threadId,
        sender_id: me.id,
        sender: { id: me.id, name: me.name, username: me.username ?? '', avatar: me.avatar ?? null },
        text_content: text,
        is_ai_response: false,
        is_edited: false,
        is_pinned: false,
        reply_to: replyTo ? { id: replyTo.id, text: replyTo.text_content.slice(0, 120), sender: replyTo.sender.name, sender_id: replyTo.sender_id } : null,
        reply_to_id: replyTo?.id ?? null,
        attachments,
        reactions: {},
        status: 'sending',
        sent_at: new Date().toISOString(),
        edited_at: null,
        client_temp_id: tempId,
        local: 'sending',
      }
      patch((d) => upsertMessage(d, optimistic))
      emit(tempId, text, attachments, replyTo?.id ?? null)
      return true
    },
    [connected, me, threadId, patch, emit],
  )

  const retry = useCallback(
    (tempId: string) => {
      if (!connected) return
      const original = flattenChat(qc.getQueryData<ChatData>(chatKey(threadId))).find((m) => m.client_temp_id === tempId && m.local)
      if (!original) return
      patch((d) => markSending(d, tempId))
      emit(tempId, original.text_content, original.attachments, original.reply_to_id)
    },
    [connected, qc, threadId, patch, emit],
  )

  const discard = useCallback((tempId: string) => patch((d) => removeByTempId(d, tempId)), [patch])
  return { send, retry, discard, connected }
}

/** Tell the server you have read up to the newest message from others, while the tab is visible. */
export function useMarkThreadRead(threadId: number, messages: RoomMessage[], enabled: boolean) {
  const qc = useQueryClient()
  const socket = useSocket()
  const me = useCurrentUser()
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  const sentUpTo = useRef<number | null>(null)

  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])

  const latest = latestIncomingId(messages, me.id)
  useEffect(() => {
    if (!enabled || !visible || !socket) return
    const list = qc.getQueryData<MyThread[]>(myThreadsKey())
    const listedUnread = list?.find((t) => t.id === threadId)?.unread_count ?? 0
    if (latest === null && listedUnread === 0) return
    if (latest !== null && sentUpTo.current !== null && latest <= sentUpTo.current && listedUnread === 0) return
    sentUpTo.current = latest ?? sentUpTo.current ?? 0
    socket.emit('mark_thread_read', { thread_id: threadId })
    qc.setQueryData<MyThread[]>(myThreadsKey(), (old) => (old ? clearThreadUnread(old, threadId) : old))
  }, [enabled, visible, socket, latest, threadId, qc])
}

const TYPING_STOP_MS = 2500
/** Call `typed()` on every keystroke; the room sees you typing, then that you stopped. */
export function useSendRoomTyping(threadId: number) {
  const socket = useSocket()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const active = useRef(false)

  const stop = useCallback(() => {
    clearTimeout(timer.current)
    if (active.current) socket?.emit('thread_typing_stop', { thread_id: threadId })
    active.current = false
  }, [socket, threadId])

  const typed = useCallback(() => {
    if (!active.current) socket?.emit('thread_typing', { thread_id: threadId })
    active.current = true
    clearTimeout(timer.current)
    timer.current = setTimeout(stop, TYPING_STOP_MS)
  }, [socket, threadId, stop])

  useEffect(() => stop, [stop])
  return { typed, stop }
}

/** Edit your message (15 minutes; moderators any time). The server broadcasts the change to the room. */
export function useEditRoomMessage(threadId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, text }: { id: number; text: string }) => editThreadMessage(threadId, id, text),
    onSuccess: (_d, { id, text }) => qc.setQueryData<ChatData>(chatKey(threadId), (old) => (old ? setEdited(old, id, text, new Date().toISOString()) : old)),
  })
}

export function useDeleteRoomMessage(threadId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => deleteThreadMessage(threadId, id),
    onSuccess: (_d, id) => {
      qc.setQueryData<ChatData>(chatKey(threadId), (old) => (old ? removeMessage(old, id) : old))
      void qc.invalidateQueries({ queryKey: pinnedKey(threadId) })
      void qc.invalidateQueries({ queryKey: threadKeys.sub('mine') })
    },
  })
}

/** Reactions and pins are socket-only; the broadcast updates every member's cache, including yours. */
export function useRoomSocketActions() {
  const socket = useSocket()
  return {
    react: useCallback((messageId: number, emoji: string, mine: boolean) => socket?.emit(mine ? 'remove_thread_reaction' : 'add_thread_reaction', mine ? { message_id: messageId } : { message_id: messageId, emoji }), [socket]),
    pin: useCallback((messageId: number, pinned: boolean) => socket?.emit(pinned ? 'unpin_thread_message' : 'pin_thread_message', { message_id: messageId }), [socket]),
  }
}
