import { useQuery } from '@tanstack/react-query'
import { getUnreadMessageCount, unreadMessagesKey } from '../api'

/** Unread direct messages. Kept current by the socket (see ../realtime.ts), so it does not poll. */
export function useUnreadMessageCount(): number | undefined {
  const { data } = useQuery({
    queryKey: unreadMessagesKey(),
    queryFn: ({ signal }) => getUnreadMessageCount(signal),
    staleTime: 60_000,
  })
  return data?.unread_count
}
