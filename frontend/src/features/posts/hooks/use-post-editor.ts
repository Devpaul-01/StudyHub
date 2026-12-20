import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/core/api'
import { postKeys } from '../keys'
import type { PostResource } from '../types'

export interface CreatePostInput {
  title: string
  text_content: string
  post_type: string
  department?: string
  tags: string[]
  resources: PostResource[]
  thread_enabled: boolean
  thread_title?: string
}

export interface EditPostInput {
  title: string
  text_content: string
  tags: string[]
  resources: PostResource[]
  thread_enabled?: boolean
  thread_title?: string
}

export function useCreatePost() {
  const qc = useQueryClient()
  return useMutation({
    // The server de-duplicates on the key, so a double click or a retry posts once.
    mutationFn: (input: CreatePostInput) => api.post<{ post: { id: number } }>('/student/posts/create', input, { idempotencyKey: true }),
    meta: { errorToast: false },
    onSuccess: () => void qc.invalidateQueries({ queryKey: postKeys.lists() }),
  })
}

export function useEditPost(postId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: EditPostInput) => api.patch<{ changes?: string[] }>(`/student/posts/${postId}/edit`, input),
    meta: { errorToast: false },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: postKeys.detail(postId) })
      void qc.invalidateQueries({ queryKey: postKeys.lists() })
    },
  })
}

export function uploadPostResource(file: File, opts: { onProgress: (fraction: number) => void; signal: AbortSignal }) {
  const form = new FormData()
  form.append('file', file)
  return api.upload<PostResource & { url: string; type: string; filename: string }>('/student/posts/resource/upload', form, opts)
}
