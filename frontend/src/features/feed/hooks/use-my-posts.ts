import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { postKeys } from '@/features/posts/public'
import { myPostsApi } from '../api'

export function useMyPosts(page: number) {
  return useQuery({
    queryKey: postKeys.list({ scope: 'mine', page }),
    queryFn: ({ signal }) => myPostsApi.page(page, signal),
    placeholderData: keepPreviousData,
  })
}
