import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'
import type { ProfileView } from './types'

export const profileKeys = createQueryKeys('profile')

export const getProfile = (username: string, signal?: AbortSignal) =>
  api.get<ProfileView>(`/student/profile/${encodeURIComponent(username)}`, { signal })

export const pinPost = (postId: number) => api.post<void>(`/student/profile/pin-post/${postId}`)
export const unpinPost = (postId: number) => api.post<void>(`/student/profile/unpin-post/${postId}`)
