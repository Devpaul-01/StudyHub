import { useInfiniteQuery } from '@tanstack/react-query'
import { cursorPagination, flattenPages } from '@/core/query/pagination'
import { postKeys } from '@/features/posts/public'
import { feedApi, type FeedQuery } from '../api'

/** The home timeline. Cached under `postKeys.list` so a like or bookmark anywhere updates it in place. */
export function useFeed(query: FeedQuery) {
  const result = useInfiniteQuery({
    queryKey: postKeys.list({ scope: 'feed', ...query }),
    queryFn: ({ pageParam, signal }) => feedApi.page(query, pageParam, signal),
    ...cursorPagination,
  })
  return { ...result, posts: flattenPages(result.data?.pages) }
}
