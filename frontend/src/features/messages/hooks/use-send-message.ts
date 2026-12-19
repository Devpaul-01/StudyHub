import { useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { useCurrentUser } from '@/core/auth/use-auth'
import { useRealtimeStatus, useSocket } from '@/core/realtime/realtime'
import { conversationsKey, threadKey } from '../api'
import { bumpConversation, flattenThread, markFailed, markSending, removeByTempId, upsertMessage, type ThreadData } from '../cache'
import type { ConversationsData, Resource, ThreadMessage } from '../types'

/** If the server neither confirms nor rejects a send in this time, offer a retry. Retrying is safe: the server dedupes on `client_temp_id`. */
const CONFIRM_TIMEOUT_MS = 15_000

let localId = 0
const newTempId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

/**
 * Send direct messages over the socket with an optimistic copy. The server answers with
 * `message_sent` (replaces the copy; see ../realtime.ts) or `message_error` (marks it failed).
 */
export function useSendMessage(partnerId: number) {
  const qc = useQueryClient()
  const socket = useSocket()
  const status = useRealtimeStatus()
  const me = useCurrentUser()
  const connected = status === 'connected' && !!socket

  const patch = useCallback((fn: (d: ThreadData) => ThreadData) => qc.setQueryData<ThreadData>(threadKey(partnerId), (old) => (old ? fn(old) : old)), [qc, partnerId])

  const emit = useCallback(
    (tempId: string, body: string, resources: Resource[]) => {
      socket?.emit('send_message', { receiver_id: partnerId, body, resources, client_temp_id: tempId })
      // No-op once confirmed: markFailed only touches messages that are still local.
      setTimeout(() => patch((d) => markFailed(d, tempId, 'Not confirmed. Tap to retry.')), CONFIRM_TIMEOUT_MS)
    },
    [socket, partnerId, patch],
  )

  const send = useCallback(
    (body: string, resources: Resource[] = []) => {
      if (!connected) return false
      const tempId = newTempId()
      const optimistic: ThreadMessage = {
        id: --localId,
        sender_id: me.id,
        receiver_id: partnerId,
        body: body || null,
        status: 'sending',
        reactions: {},
        resources,
        sent_at: new Date().toISOString(),
        is_read: false,
        read_at: null,
        from_me: true,
        is_deleted: false,
        client_temp_id: tempId,
        local: 'sending',
      }
      patch((d) => upsertMessage(d, optimistic))
      const convs = qc.getQueryData<ConversationsData>(conversationsKey())
      const next = convs && bumpConversation(convs, partnerId, optimistic, { incrementUnread: false })
      if (next) qc.setQueryData(conversationsKey(), next)
      emit(tempId, body, resources)
      return true
    },
    [connected, me.id, partnerId, patch, qc, emit],
  )

  const retry = useCallback(
    (tempId: string) => {
      if (!connected) return
      const original = flattenThread(qc.getQueryData<ThreadData>(threadKey(partnerId))).find((m) => m.client_temp_id === tempId && m.local)
      if (!original) return
      patch((d) => markSending(d, tempId))
      emit(tempId, original.body ?? '', original.resources)
    },
    [connected, qc, partnerId, patch, emit],
  )

  const discard = useCallback((tempId: string) => patch((d) => removeByTempId(d, tempId)), [patch])

  return { send, retry, discard, connected }
}
