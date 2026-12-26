import { useQuery } from '@tanstack/react-query'
import { connectionListKeys, getReceivedCounts } from '../api'

/** Requests received: all still waiting, and the ones not looked at yet. Kept current by the socket. */
export function useReceivedCounts() {
  return useQuery({ queryKey: connectionListKeys.receivedCount(), queryFn: ({ signal }) => getReceivedCounts(signal), staleTime: 60_000 })
}

/** Badge for the Connections nav item: requests waiting for your answer. It does not poll. */
export function usePendingRequestCount(): number | undefined {
  return useReceivedCounts().data?.pending
}
