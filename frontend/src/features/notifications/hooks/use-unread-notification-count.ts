import { useQuery } from '@tanstack/react-query'
import { getUnreadNotificationCount, unreadNotificationsKey } from '../api'

/** Unread notifications. Kept current by the socket (see ../realtime.ts), so it does not poll. */
export function useUnreadNotificationCount(): number | undefined {
  const { data } = useQuery({
    queryKey: unreadNotificationsKey(),
    queryFn: ({ signal }) => getUnreadNotificationCount(signal),
    staleTime: 60_000,
  })
  return data?.unread_count
}
