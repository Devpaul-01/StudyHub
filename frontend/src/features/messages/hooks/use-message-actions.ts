import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { useSocket } from '@/core/realtime/realtime'
import { clearConversation, conversationsKey, deleteMessageForEveryone, deleteMessageForMe, reportMessage, threadKey, unreadMessagesKey } from '../api'
import { removeMessage, tombstone, type ThreadData } from '../cache'
import type { ReactionKey } from '../types'

/** Delete one message. "For me" removes it here; "for everyone" leaves a tombstone for both people. */
export function useDeleteMessage(partnerId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, forEveryone }: { id: number; forEveryone: boolean }) => (forEveryone ? deleteMessageForEveryone(id) : deleteMessageForMe(id)),
    onSuccess: (_d, { id, forEveryone }) => {
      qc.setQueryData<ThreadData>(threadKey(partnerId), (old) => (old ? (forEveryone ? tombstone(old, id) : removeMessage(old, id)) : old))
      void qc.invalidateQueries({ queryKey: conversationsKey() })
      void qc.invalidateQueries({ queryKey: unreadMessagesKey() })
    },
  })
}

/** Clear your copy of the whole conversation. The other person keeps theirs. */
export function useClearConversation(partnerId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => clearConversation(partnerId),
    meta: { successMessage: 'Conversation cleared' },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: threadKey(partnerId) })
      void qc.invalidateQueries({ queryKey: conversationsKey() })
    },
  })
}

export function useReportMessage() {
  return useMutation({
    mutationFn: ({ id, reason, description }: { id: number; reason: string; description?: string }) => reportMessage(id, { reason, description }),
    meta: { successMessage: 'Report sent. Thank you.' },
  })
}

/** Add, change or remove your reaction. The server's `reaction_added`/`reaction_removed` update the cache. */
export function useReact() {
  const socket = useSocket()
  return useCallback(
    (messageId: number, key: ReactionKey, mine: boolean) => {
      socket?.emit(mine ? 'remove_message_reaction' : 'add_message_reaction', mine ? { message_id: messageId } : { message_id: messageId, emoji: key })
    },
    [socket],
  )
}
