import { api } from '@/core/api'
import type { PostComment, PostResource } from '../types'

/** Loose shape covering the list, replies and create responses. */
interface RawComment {
  id: number
  post_id: number
  parent_id?: number | null
  text_content: string
  resources?: PostComment['resources'] | null
  likes_count?: number
  replies_count?: number
  helpful_count?: number
  is_solution?: boolean
  is_deleted?: boolean
  is_author?: boolean
  is_you?: boolean
  depth_level?: number
  can_reply?: boolean
  posted_at: string
  author?: Partial<PostComment['author']> | null
  user_interactions?: { has_liked?: boolean; liked?: boolean; has_marked_helpful?: boolean; is_author?: boolean }
  replies?: RawComment[]
}

export function normalizeComment(raw: RawComment): PostComment {
  const ui = raw.user_interactions ?? {}
  return {
    id: raw.id,
    post_id: raw.post_id,
    parent_id: raw.parent_id ?? null,
    text_content: raw.text_content,
    resources: raw.resources ?? [],
    likes_count: raw.likes_count ?? 0,
    replies_count: raw.replies_count ?? 0,
    helpful_count: raw.helpful_count ?? 0,
    is_solution: raw.is_solution ?? false,
    is_deleted: raw.is_deleted ?? false,
    // `is_author` on the list means "wrote the post"; on create/replies it means "wrote this comment".
    is_op: raw.is_author ?? false,
    is_you: raw.is_you ?? ui.is_author ?? false,
    depth_level: raw.depth_level ?? 0,
    can_reply: raw.can_reply ?? (raw.depth_level ?? 0) < 1,
    posted_at: raw.posted_at,
    author: { id: raw.author?.id ?? null, name: raw.author?.name ?? '[deleted]', username: raw.author?.username ?? null, avatar: raw.author?.avatar ?? null },
    liked: ui.has_liked ?? ui.liked ?? false,
    marked_helpful: ui.has_marked_helpful ?? false,
    replies: (raw.replies ?? []).map(normalizeComment),
  }
}

export interface CommentsPage {
  comments: PostComment[]
  page: number
  hasMore: boolean
  total: number
}

export const commentsApi = {
  list: async (postId: number | string, page: number, signal?: AbortSignal): Promise<CommentsPage> => {
    const data = await api.get<{ comments?: RawComment[]; pagination?: { page?: number; total?: number; has_more?: boolean } }>(`/student/posts/${postId}/comments`, { query: { page, per_page: 50 }, signal })
    return { comments: (data?.comments ?? []).map(normalizeComment), page: data?.pagination?.page ?? page, hasMore: data?.pagination?.has_more ?? false, total: data?.pagination?.total ?? 0 }
  },
  /** The server de-duplicates on the idempotency key, so a double click posts once. */
  create: async (input: { post_id: number; text_content: string; parent_id?: number; resources?: PostResource[] }) => {
    const data = await api.post<{ comment: RawComment & { comments_count?: number } }>('/student/comments/create', input, { idempotencyKey: true })
    return { comment: normalizeComment(data.comment), commentsCount: data.comment.comments_count }
  },
  like: (commentId: number) => api.post<{ liked: boolean; count: number }>(`/student/comments/${commentId}/like`),
  markHelpful: (commentId: number) => api.post<{ is_helpful: boolean; count: number }>(`/student/comments/${commentId}/mark-helpful`),
  edit: (commentId: number, text_content: string, resources: PostResource[]) => api.patch<{ edited_at?: string; resources?: PostResource[] }>(`/student/comments/${commentId}`, { text_content, resources }),
  remove: (commentId: number) => api.delete<unknown>(`/student/comments/${commentId}`),
  markSolution: (postId: number, commentId: number) => api.post<unknown>(`/student/posts/${postId}/mark-solution`, { comment_id: commentId }),
  unmarkSolution: (postId: number, commentId: number) => api.post<unknown>(`/student/posts/${postId}/unmark-solution`, { comment_id: commentId }),
}
