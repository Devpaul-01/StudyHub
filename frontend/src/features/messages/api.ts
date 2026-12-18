import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'

export const messageKeys = createQueryKeys('messages')
export const unreadMessagesKey = () => messageKeys.sub('unread-count')

export interface UnreadMessageCount {
  unread_count: number
}

export const getUnreadMessageCount = (signal?: AbortSignal) =>
  api.get<UnreadMessageCount>('/student/messages/unread-count', { signal })
