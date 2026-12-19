import { useInfiniteQuery } from '@tanstack/react-query'
import { getThreadPage, threadKey } from '../api'
import { flattenThread, type ThreadData } from '../cache'

/**
 * The messages with one partner, newest page first. `fetchNextPage` loads older history. The
 * socket appends live messages to the cache (see ../realtime.ts), so there is no polling.
 */
export function useThread(partnerId: number) {
  const query = useInfiniteQuery({
    queryKey: threadKey(partnerId),
    queryFn: ({ pageParam, signal }) => getThreadPage(partnerId, pageParam, signal),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.hasMore && last.nextBeforeId ? last.nextBeforeId : undefined),
    staleTime: 60_000,
  })
  const data = query.data as ThreadData | undefined
  return {
    ...query,
    messages: flattenThread(data),
    isBlockedByMe: data?.pages[0]?.isBlockedByMe ?? false,
    blockedByPartner: data?.pages[0]?.blockedByPartner ?? false,
  }
}
