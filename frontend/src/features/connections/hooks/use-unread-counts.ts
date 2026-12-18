import { useUnreadMessageCount } from '@/features/messages/public'
import { useUnreadNotificationCount } from '@/features/notifications/public'
import { usePendingRequestCount } from './use-pending-request-count'

export interface UnreadCounts {
  /** Unread direct messages. */
  messages: number
  /** Connection requests received and not yet seen. */
  connectionRequests: number
  /** Unread notifications. */
  notifications: number
  total: number
}

/** All of the signed-in user's unread badges in one place. Each number is 0 until it loads. */
export function useUnreadCounts(): UnreadCounts {
  const messages = useUnreadMessageCount() ?? 0
  const connectionRequests = usePendingRequestCount() ?? 0
  const notifications = useUnreadNotificationCount() ?? 0
  return { messages, connectionRequests, notifications, total: messages + connectionRequests + notifications }
}
