import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query'
import { commentsApi, type CommentsPage } from '../comments/api'
import { patchPostEverywhere } from '../cache'
import { postKeys } from '../keys'
import type { PostComment, PostResource } from '../types'

const commentsKey = (postId: number | string) => postKeys.sub('comments', String(postId))

export function useComments(postId: number | string | undefined) {
  const query = useInfiniteQuery({
    queryKey: commentsKey(postId ?? ''),
    queryFn: ({ pageParam, signal }) => commentsApi.list(postId as number | string, pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    enabled: postId !== undefined && postId !== '',
  })
  return { ...query, comments: query.data?.pages.flatMap((p) => p.comments) ?? [], total: query.data?.pages[0]?.total ?? 0 }
}

type Data = InfiniteData<CommentsPage>

function mapComments(list: PostComment[], id: number, fn: (c: PostComment) => PostComment): PostComment[] {
  return list.map((c) => {
    const next = c.id === id ? fn(c) : c
    return next.replies.length ? { ...next, replies: mapComments(next.replies, id, fn) } : next
  })
}

/** Patch one comment (a top-level one or a reply) in the cached thread. Returns an undo. */
function patchComment(qc: QueryClient, postId: number, commentId: number, fn: (c: PostComment) => PostComment) {
  const key = commentsKey(postId)
  const previous = qc.getQueryData<Data>(key)
  if (previous) qc.setQueryData<Data>(key, { ...previous, pages: previous.pages.map((p) => ({ ...p, comments: mapComments(p.comments, commentId, fn) })) })
  return () => {
    if (previous) qc.setQueryData(key, previous)
  }
}

const countPatch = (delta: number, exact?: number) => ({
  card: <T extends { comments_count?: number }>(p: T): T => ({ ...p, comments_count: exact ?? Math.max(0, (p.comments_count ?? 0) + delta) }),
  detail: <T extends { stats: { comments_count: number } }>(d: T): T => ({ ...d, stats: { ...d.stats, comments_count: exact ?? Math.max(0, d.stats.comments_count + delta) } }),
})

export function useCreateComment(postId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { text_content: string; parent_id?: number; resources?: PostResource[] }) => commentsApi.create({ post_id: postId, ...input }),
    meta: { errorToast: false },
    onSuccess: ({ commentsCount }) => {
      patchPostEverywhere(qc, postId, countPatch(1, commentsCount))
      void qc.invalidateQueries({ queryKey: commentsKey(postId) })
    },
  })
}

export function useToggleCommentLike(postId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (c: PostComment) => commentsApi.like(c.id),
    onMutate: async (c) => {
      await qc.cancelQueries({ queryKey: commentsKey(postId) })
      return { undo: patchComment(qc, postId, c.id, (x) => ({ ...x, liked: !c.liked, likes_count: Math.max(0, x.likes_count + (c.liked ? -1 : 1)) })) }
    },
    onError: (_e, _c, ctx) => ctx?.undo(),
    onSuccess: (result, c) => {
      patchComment(qc, postId, c.id, (x) => ({ ...x, liked: result.liked, likes_count: result.count }))
    },
  })
}

export function useToggleHelpful(postId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (c: PostComment) => commentsApi.markHelpful(c.id),
    onMutate: async (c) => {
      await qc.cancelQueries({ queryKey: commentsKey(postId) })
      return { undo: patchComment(qc, postId, c.id, (x) => ({ ...x, marked_helpful: !c.marked_helpful, helpful_count: Math.max(0, x.helpful_count + (c.marked_helpful ? -1 : 1)) })) }
    },
    onError: (_e, _c, ctx) => ctx?.undo(),
    onSuccess: (result, c) => {
      patchComment(qc, postId, c.id, (x) => ({ ...x, marked_helpful: result.is_helpful, helpful_count: result.count }))
    },
  })
}

export function useEditComment(postId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, text, resources }: { id: number; text: string; resources: PostResource[] }) => commentsApi.edit(id, text, resources),
    meta: { errorToast: false },
    onSuccess: (_r, { id, text, resources }) => {
      patchComment(qc, postId, id, (x) => ({ ...x, text_content: text, resources }))
    },
  })
}

export function useDeleteComment(postId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => commentsApi.remove(id),
    onSuccess: () => {
      patchPostEverywhere(qc, postId, countPatch(-1))
      void qc.invalidateQueries({ queryKey: commentsKey(postId) })
    },
  })
}

/** Accept (or withdraw) a comment as the solution. The post's solved state follows, so refresh both. */
export function useSolution(postId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ commentId, solution }: { commentId: number; solution: boolean }) => (solution ? commentsApi.markSolution(postId, commentId) : commentsApi.unmarkSolution(postId, commentId)),
    onSuccess: (_r, { solution }) => {
      patchPostEverywhere(qc, postId, {
        card: (p) => ({ ...p, is_solved: solution }),
        detail: (d) => ({ ...d, post: { ...d.post, is_solved: solution } }),
      })
      void qc.invalidateQueries({ queryKey: commentsKey(postId) })
    },
  })
}
