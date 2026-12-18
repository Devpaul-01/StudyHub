import { useQuery } from '@tanstack/react-query'
import { postsApi } from '../api'
import { postKeys } from '../keys'

/** One post with its stats, author, the viewer's interactions and permissions. */
export function usePost(postId: number | string | undefined) {
  return useQuery({
    queryKey: postKeys.detail(postId ?? ''),
    queryFn: ({ signal }) => postsApi.detail(postId as number | string, signal),
    enabled: postId !== undefined && postId !== '',
  })
}
