import { api } from '@/core/api'
import type { PostDetail } from './types'

export const postsApi = {
  detail: (postId: number | string, signal?: AbortSignal) => api.get<PostDetail>(`/student/posts/${postId}`, { signal }),
}
