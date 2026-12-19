import { useMutation, useQueryClient } from '@tanstack/react-query'
import { postsApi } from '../api'
import { bookmarkPatch, likePatch, patchPostEverywhere } from '../cache'
import { postKeys } from '../keys'

/**
 * Like / unlike. The card flips instantly in every list and on the detail page; the server's
 * count replaces the guess when it answers, and a rejection puts everything back.
 */
export function useToggleLike() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ postId, liked }: { postId: number; liked: boolean }) => (liked ? postsApi.like(postId) : postsApi.unlike(postId)),
    onMutate: async ({ postId, liked }) => {
      await qc.cancelQueries({ queryKey: postKeys.all })
      return { rollback: patchPostEverywhere(qc, postId, likePatch(liked)) }
    },
    onError: (_e, _v, ctx) => ctx?.rollback(),
    onSuccess: (result, { postId }) => {
      patchPostEverywhere(qc, postId, likePatch(result.liked, result.count))
    },
  })
}

export function useToggleBookmark() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ postId, bookmarked }: { postId: number; bookmarked: boolean }) => (bookmarked ? postsApi.bookmark(postId) : postsApi.unbookmark(postId)),
    onMutate: async ({ postId, bookmarked }) => {
      await qc.cancelQueries({ queryKey: postKeys.all })
      return { rollback: patchPostEverywhere(qc, postId, bookmarkPatch(bookmarked)) }
    },
    onError: (_e, _v, ctx) => ctx?.rollback(),
    onSuccess: (result, { postId }) => {
      patchPostEverywhere(qc, postId, bookmarkPatch(result.bookmarked, result.bookmark_count))
      // The bookmarks page is its own list; it must not show a stale set after a toggle elsewhere.
      void qc.invalidateQueries({ queryKey: postKeys.sub('bookmarks') })
    },
  })
}
