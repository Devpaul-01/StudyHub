import { api } from '@/core/api'
import type { PostDetail } from './types'

export interface LikeResult {
  liked: boolean
  count: number
  changed: boolean
}

export interface BookmarkResult {
  post_id: number
  bookmarked: boolean
  bookmark_count: number
  already?: boolean
}

export const postsApi = {
  detail: (postId: number | string, signal?: AbortSignal) => api.get<PostDetail>(`/student/posts/${postId}`, { signal }),
  like: (postId: number) => api.put<LikeResult>(`/student/posts/${postId}/like`),
  unlike: (postId: number) => api.delete<LikeResult>(`/student/posts/${postId}/like`),
  bookmark: (postId: number) => api.put<BookmarkResult>(`/student/posts/${postId}/bookmark`, {}),
  unbookmark: (postId: number) => api.delete<BookmarkResult>(`/student/posts/${postId}/bookmark`),
  follow: (postId: number) => api.post<unknown>(`/student/posts/${postId}/follow`),
  unfollow: (postId: number) => api.delete<unknown>(`/student/posts/${postId}/unfollow`),
  markSolved: (postId: number) => api.post<unknown>(`/student/posts/${postId}/mark-solved`),
  unmarkSolved: (postId: number) => api.post<unknown>(`/student/posts/${postId}/unmark-solved`),
  remove: (postId: number) => api.delete<unknown>(`/student/posts/${postId}`),
  report: (postId: number, input: { reason: string; description?: string }) => api.raw.post<{ message?: string }>(`/student/posts/${postId}/report`, input),
  /** Counts a unique view. Fire and forget: the page never depends on it. */
  recordView: (postId: number) => api.post<unknown>(`/student/posts/${postId}/view`),
}

export interface RefinedPost {
  title: string
  content: string
}

export const postAiApi = {
  ask: (postId: number, question: string) =>
    api.post<{ question: string; answer: string }>(`/student/posts/${postId}/ask-learnora`, question ? { question } : {}, { timeoutMs: 90_000 }),
  applyRefinement: (postId: number, refined: RefinedPost) => api.patch<{ edited_at?: string }>(`/student/posts/${postId}/apply-refinement`, refined),
}
