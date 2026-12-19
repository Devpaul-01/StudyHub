import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  getInvites, getMyThreads, getOpenThreads, getPendingRequests, getPopular, getRecommended, getSentRequests,
  invitesKey, myThreadsKey, openThreadsKey, pendingRequestsKey, popularKey, recommendedKey, sentRequestsKey,
} from '../api'

const STALE = 60_000

export const useMyThreads = () => useQuery({ queryKey: myThreadsKey(), queryFn: ({ signal }) => getMyThreads(signal), staleTime: STALE })
export const useRecommendedThreads = () => useQuery({ queryKey: recommendedKey(), queryFn: ({ signal }) => getRecommended(signal), staleTime: 5 * STALE })
export const usePopularThreads = () => useQuery({ queryKey: popularKey(), queryFn: ({ signal }) => getPopular(signal), staleTime: 5 * STALE })
export const useThreadInvites = () => useQuery({ queryKey: invitesKey(), queryFn: ({ signal }) => getInvites(signal), staleTime: STALE })
export const useSentRequests = () => useQuery({ queryKey: sentRequestsKey(), queryFn: ({ signal }) => getSentRequests(signal), staleTime: STALE })
export const usePendingRequests = () => useQuery({ queryKey: pendingRequestsKey(), queryFn: ({ signal }) => getPendingRequests(signal), staleTime: STALE })

export function useOpenThreads() {
  return useInfiniteQuery({
    queryKey: openThreadsKey(),
    queryFn: ({ pageParam, signal }) => getOpenThreads(pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.hasMore && last.nextOffset !== null ? last.nextOffset : undefined),
    select: (data) => data.pages.flatMap((p) => p.threads),
  })
}
