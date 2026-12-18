import { useQuery } from '@tanstack/react-query'
import { connectionListKeys, getUnseenReceivedCount } from '../api'

/**
 * Badge for the Connections nav item: requests sent to you that you have not looked at yet. Kept
 * current by the socket (see ../realtime.ts), so it does not poll.
 */
export function usePendingRequestCount(): number | undefined {
  const { data } = useQuery({
    queryKey: connectionListKeys.unseenReceived(),
    queryFn: ({ signal }) => getUnseenReceivedCount(signal),
    staleTime: 60_000,
  })
  return data?.count
}
