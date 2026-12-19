import { api, type CursorPage, type OffsetPage } from '@/core/api'
import { toCursorPage, toOffsetPage } from '@/core/query/pagination'
import type { PostCardData } from '@/features/posts/public'

export const FEED_FILTERS = ['all', 'connections', 'department', 'trending', 'unsolved'] as const
export type FeedFilter = (typeof FEED_FILTERS)[number]

export const FEED_POST_TYPES = ['question', 'discussion', 'announcement', 'resource', 'problem'] as const

export interface FeedQuery {
  filter: FeedFilter
  postType?: string
}

interface FeedResponse {
  posts?: PostCardData[]
  has_more?: boolean
  next_cursor?: string | number | null
}

export const feedApi = {
  page: async ({ filter, postType }: FeedQuery, cursor: string | undefined, signal?: AbortSignal): Promise<CursorPage<PostCardData>> => {
    const data = await api.get<FeedResponse>('/student/posts/feed', {
      query: { filter, post_type: postType, cursor, limit: 20 },
      signal,
    })
    return toCursorPage(data?.posts, data)
  },
}

interface MyPostsResponse {
  posts?: PostCardData[]
  pagination?: { page?: number; total?: number; pages?: number }
}

export const myPostsApi = {
  /** The server fixes the page size at 20 and sends no `per_page` back. */
  page: async (page: number, signal?: AbortSignal): Promise<OffsetPage<PostCardData>> => {
    const data = await api.get<MyPostsResponse>('/student/posts/my-posts', { query: { page }, signal })
    return toOffsetPage(data?.posts, data?.pagination, 20)
  },
}
