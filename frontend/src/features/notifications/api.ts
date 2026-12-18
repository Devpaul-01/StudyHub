import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'

export const notificationKeys = createQueryKeys('notifications')
export const unreadNotificationsKey = () => notificationKeys.sub('unread-count')

export interface UnreadNotificationCount {
  unread_count: number
  enable_notification_sound?: boolean
}

export const getUnreadNotificationCount = (signal?: AbortSignal) =>
  api.get<UnreadNotificationCount>('/student/profile/notifications/unread-count', { signal })
