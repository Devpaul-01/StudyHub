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
}
