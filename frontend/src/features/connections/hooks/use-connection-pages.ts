import { useInfiniteQuery } from '@tanstack/react-query'
import { cursorPagination, flattenPages } from '@/core/query/pagination'
import { connectionListKeys, getConnectionPage } from '../api'

/** A cursor-paged connection list (accepted connections, or requests received/sent) as a flat array. */
export function useConnectionPages<TItem>(kind: 'accepted' | 'received' | 'sent') {
  return useInfiniteQuery({
    queryKey: connectionListKeys.pages(kind),
    queryFn: ({ pageParam, signal }) => getConnectionPage<TItem>(kind, pageParam, signal),
    ...cursorPagination,
    select: (data) => flattenPages(data.pages),
  })
}
