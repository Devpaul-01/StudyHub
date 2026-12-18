import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getProfile, pinPost, profileKeys, unpinPost } from '../api'

export function useProfile(username: string) {
  return useQuery({ queryKey: profileKeys.detail(username), queryFn: ({ signal }) => getProfile(username, signal), enabled: username !== '' })
}

/** Pin or unpin one of your own posts, then refresh the profile that lists it. */
export function usePinPost(username: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ postId, pinned }: { postId: number; pinned: boolean }) => (pinned ? unpinPost(postId) : pinPost(postId)),
    onSuccess: () => qc.invalidateQueries({ queryKey: profileKeys.detail(username) }),
  })
}
