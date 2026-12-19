import { api, type OffsetPage } from '@/core/api'
import { toOffsetPage } from '@/core/query/pagination'
import type { PostCardData } from '../types'

export interface TagCount {
  tag: string
  count: number
}

export const tagsApi = {
  /** The endpoint returns `data: {tag: count}` and, beside it, an ordered `ranked` list; the list is used. */
  popular: async (signal?: AbortSignal): Promise<TagCount[]> => {
    const body = await api.raw.get<{ data?: Record<string, number>; ranked?: TagCount[] }>('/student/posts/tags', { signal })
    if (Array.isArray(body.ranked)) return body.ranked
    return Object.entries(body.data ?? {})
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
  },
  posts: async (tag: string, page: number, signal?: AbortSignal): Promise<OffsetPage<PostCardData>> => {
    const data = await api.get<{ posts?: PostCardData[]; pagination?: { page?: number; per_page?: number; total?: number } }>(`/student/posts/tags/${encodeURIComponent(tag)}`, { query: { page, per_page: 20 }, signal })
    return toOffsetPage(data?.posts, data?.pagination, 20)
  },
}
