import { useQueryClient } from '@tanstack/react-query'
import { useSocketEvent } from '@/core/realtime/realtime'
import { useOnReconnect } from '@/lib/use-on-reconnect'
import { notificationKeys } from './api'

/** `new_notification` payload (services/notification_service.py `_queue_push`). */
export interface NewNotificationPayload {
  id: number
  title: string
  body: string
  type: string
  link: string | null
  related_type: string | null
  related_id: number | null
  created_at: string | null
}

/** Socket event -> query cache wiring for notifications. Mounted by the header bell. */
export function useNotificationsRealtime() {
  const qc = useQueryClient()
  const refresh = () => void qc.invalidateQueries({ queryKey: notificationKeys.all })

  useSocketEvent<NewNotificationPayload>('new_notification', refresh)
  useOnReconnect(refresh)
}
