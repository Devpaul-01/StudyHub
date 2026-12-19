import { useInfiniteQuery } from '@tanstack/react-query'
import { cursorPagination, flattenPages } from '@/core/query/pagination'
import { getNotificationPage, notificationListKey } from '../api'

/** One filtered, cursor-paged view of the notifications, newest first, as a flat array. */
export function useNotificationList(filter: string, unreadOnly: boolean) {
  return useInfiniteQuery({
    queryKey: notificationListKey(filter, unreadOnly),
    queryFn: ({ pageParam, signal }) => getNotificationPage(filter, unreadOnly, pageParam, signal),
    ...cursorPagination,
    select: (data) => flattenPages(data.pages),
  })
}
