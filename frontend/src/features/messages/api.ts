import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'
import type { CanMessage, ConversationsData, Resource, ThreadPage, ThreadResponse } from './types'

export const messageKeys = createQueryKeys('messages')
export const unreadMessagesKey = () => messageKeys.sub('unread-count')

export interface UnreadMessageCount {
  unread_count: number
}

export const getUnreadMessageCount = (signal?: AbortSignal) =>
  api.get<UnreadMessageCount>('/student/messages/unread-count', { signal })

export const conversationsKey = () => messageKeys.sub('conversations')
export const threadKey = (partnerId: number) => messageKeys.sub('thread', partnerId)
/** Prefix matching every open thread, for events that do not say which one they belong to. */
export const threadsPrefix = () => messageKeys.sub('thread')
export const canMessageKey = (userId: number) => messageKeys.sub('can-message', userId)

export const getConversations = (signal?: AbortSignal) => api.get<ConversationsData>('/student/messages/conversations', { signal })

export async function getThreadPage(partnerId: number, beforeId: number | undefined, signal?: AbortSignal): Promise<ThreadPage & { isBlockedByMe: boolean; blockedByPartner: boolean }> {
  const d = await api.get<ThreadResponse>(`/student/messages/conversation/${partnerId}`, { signal, query: { limit: 30, before_id: beforeId } })
  return {
    messages: d.messages,
    hasMore: d.pagination.has_more,
    nextBeforeId: d.pagination.next_before_id,
    isBlockedByMe: d.is_blocked_by_me,
    blockedByPartner: d.blocked_by_partner,
  }
}

export const getCanMessage = (userId: number, signal?: AbortSignal) => api.get<CanMessage>(`/student/messages/can-message/${userId}`, { signal })

export const markConversationRead = (partnerId: number) => api.post(`/student/messages/mark-all-read/${partnerId}`)
export const deleteMessageForMe = (messageId: number) => api.delete(`/student/messages/${messageId}/delete-for-me`)
export const deleteMessageForEveryone = (messageId: number) => api.delete(`/student/messages/${messageId}/delete-for-everyone`)
export const clearConversation = (partnerId: number) => api.delete(`/student/messages/clear/${partnerId}`)
export const reportMessage = (messageId: number, values: { reason: string; description?: string }) =>
  api.post(`/student/messages/report/${messageId}`, values)

/**
 * Upload one attachment. The result goes straight into `send_message`'s `resources`. `api.upload`
 * goes straight to the API origin with a stream token (the Vercel proxy caps request bodies) and
 * reports progress.
 */
export function uploadMessageResource(file: File, opts: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {}) {
  const form = new FormData()
  form.append('file', file)
  return api.upload<Resource>('/student/messages/resources/upload', form, opts)
}
