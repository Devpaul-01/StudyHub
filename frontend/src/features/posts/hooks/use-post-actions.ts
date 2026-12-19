import { useMutation, useQueryClient } from '@tanstack/react-query'
import { postsApi } from '../api'
import { isApiError } from '@/core/api'
import { bookmarkPatch, likePatch, patchPostEverywhere, removePostEverywhere } from '../cache'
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

export function useToggleFollow(postId: number) {
  const qc = useQueryClient()
  const set = (following: boolean) =>
    patchPostEverywhere(qc, postId, {
      card: (p) => ({ ...p, user_interactions: p.user_interactions ? { ...p.user_interactions, user_followed: following } : p.user_interactions }),
      detail: (d) => ({ ...d, user_interaction: { ...d.user_interaction, following } }),
    })
  return useMutation({
    mutationFn: async (following: boolean) => {
      try {
        await (following ? postsApi.follow(postId) : postsApi.unfollow(postId))
      } catch (e) {
        // "Already following" (409) is the state the person asked for.
        if (!(isApiError(e) && e.kind === 'conflict')) throw e
      }
    },
    onMutate: async (following) => {
      await qc.cancelQueries({ queryKey: postKeys.detail(postId) })
      return { rollback: set(following) }
    },
    onError: (_e, _v, ctx) => ctx?.rollback(),
  })
}

/** Author-only. The solved flag moves in every cached copy of the post. */
export function useToggleSolved(postId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (solved: boolean) => (solved ? postsApi.markSolved(postId) : postsApi.unmarkSolved(postId)),
    onSuccess: (_r, solved) => {
      patchPostEverywhere(qc, postId, { card: (p) => ({ ...p, is_solved: solved }), detail: (d) => ({ ...d, post: { ...d.post, is_solved: solved } }) })
      // Un-solving also clears the accepted answer on the server.
      void qc.invalidateQueries({ queryKey: postKeys.sub('comments', String(postId)) })
    },
  })
}

export function useDeletePost(postId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => postsApi.remove(postId),
    onSuccess: () => {
      removePostEverywhere(qc, postId)
      void qc.invalidateQueries({ queryKey: postKeys.lists() })
    },
  })
}

export function useReportPost(postId: number) {
  return useMutation({
    mutationFn: (input: { reason: string; description?: string }) => postsApi.report(postId, input),
    meta: { errorToast: false },
  })
}
