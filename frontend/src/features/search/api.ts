import { api, type OffsetPage } from '@/core/api'
import { toOffsetPage } from '@/core/query/pagination'
import type { PostCardData } from '@/features/posts/public'

export type SearchTab = 'all' | 'posts' | 'users' | 'threads'

export interface PersonResult {
  id: number
  username: string | null
  name: string
  avatar: string | null
  bio: string | null
  department: string | null
  class_level: string | null
  reputation: number
  reputation_level: string | null
  skills: string[]
  /** `none`, `pending`, `accepted`… as the connections feature defines it. */
  connection_status: string | null
  private?: boolean
}

export interface ThreadResult {
  id: number
  title: string
  description: string | null
  avatar: string | null
  department: string | null
  tags: string[]
  is_open: boolean
  member_count: number
  max_members: number
  has_space: boolean
  is_member: boolean
}

export interface SearchFilters {
  q: string
  postType?: string
  solved?: 'solved' | 'unsolved'
  sort?: string
  department?: string
  classLevel?: string
  openOnly?: boolean
  page: number
}

interface Paginated {
  pagination?: { page?: number; per_page?: number; total?: number }
}

const PER_PAGE = 20

export interface AllResults {
  posts: PostCardData[]
  users: PersonResult[]
  threads: ThreadResult[]
  counts: { posts: number; users: number; threads: number; total: number }
}

export const searchApi = {
  /** The server refuses queries under two characters, so the UI never asks. */
  all: async (q: string, signal?: AbortSignal): Promise<AllResults> => {
    const data = await api.get<{ all?: { posts?: PostCardData[]; users?: PersonResult[]; threads?: ThreadResult[] }; counts?: Partial<AllResults['counts']> }>('/student/search/unified', { query: { q, type: 'all', limit: 5 }, signal })
    const a = data?.all ?? {}
    const posts = a.posts ?? []
    const users = a.users ?? []
    const threads = a.threads ?? []
    return { posts, users, threads, counts: { posts: data?.counts?.posts ?? posts.length, users: data?.counts?.users ?? users.length, threads: data?.counts?.threads ?? threads.length, total: data?.counts?.total ?? posts.length + users.length + threads.length } }
  },
  posts: async (f: SearchFilters, signal?: AbortSignal): Promise<OffsetPage<PostCardData>> => {
    const data = await api.get<{ posts?: PostCardData[] } & Paginated>('/student/search/unified', {
      query: { q: f.q, type: 'posts', post_type: f.postType, solved: f.solved === 'solved' ? true : f.solved === 'unsolved' ? false : undefined, sort: f.sort, page: f.page, per_page: PER_PAGE },
      signal,
    })
    return toOffsetPage(data?.posts, data?.pagination, PER_PAGE)
  },
  users: async (f: SearchFilters, signal?: AbortSignal): Promise<OffsetPage<PersonResult>> => {
    const data = await api.get<{ users?: PersonResult[] } & Paginated>('/student/search/unified', { query: { q: f.q, type: 'users', department: f.department, class_level: f.classLevel, sort: f.sort, page: f.page, per_page: PER_PAGE }, signal })
    return toOffsetPage(data?.users, data?.pagination, PER_PAGE)
  },
  threads: async (f: SearchFilters, signal?: AbortSignal): Promise<OffsetPage<ThreadResult>> => {
    const data = await api.get<{ threads?: ThreadResult[] } & Paginated>('/student/search/unified', { query: { q: f.q, type: 'threads', department: f.department, is_open: f.openOnly ? true : undefined, page: f.page, per_page: PER_PAGE }, signal })
    return toOffsetPage(data?.threads, data?.pagination, PER_PAGE)
  },

  suggestions: async (q: string, signal?: AbortSignal) => {
    const data = await api.get<{ suggestions?: Suggestion[] }>('/student/search/suggestions', { query: { q }, signal })
    return data?.suggestions ?? []
  },
  history: async (signal?: AbortSignal) => (await api.get<{ recent_searches?: string[] }>('/student/search/history', { signal }))?.recent_searches ?? [],
  saveQuery: (query: string) => api.post<unknown>('/student/search/history', { query }),
  clearHistory: () => api.delete<unknown>('/student/search/history'),

  trending: async (signal?: AbortSignal) => (await api.get<{ trending_posts?: TrendingPost[] }>('/student/search/posts/trending', { signal }))?.trending_posts ?? [],
  topContributors: async (signal?: AbortSignal) => (await api.get<{ top_contributors?: Contributor[] }>('/student/search/users/top-contributors', { query: { limit: 5 }, signal }))?.top_contributors ?? [],
  forYou: async (signal?: AbortSignal) => {
    const data = await api.get<{ recommended_posts?: ForYouPost[]; recommended_threads?: ForYouThread[]; recommended_users?: ForYouUser[] }>('/student/search/discovery/for-you', { signal })
    return { posts: data?.recommended_posts ?? [], threads: data?.recommended_threads ?? [], users: data?.recommended_users ?? [] }
  },
  departments: async (signal?: AbortSignal) => (await api.get<{ departments?: { name: string; student_count: number }[] }>('/student/search/filters/departments', { signal }))?.departments ?? [],
  classLevels: async (signal?: AbortSignal) => (await api.get<{ class_levels?: { name: string; student_count: number }[] }>('/student/search/filters/class-levels', { signal }))?.class_levels ?? [],
}

export interface Suggestion {
  type: 'user' | 'post' | 'thread'
  id: number
  text: string
  /** Pre-built label with an emoji prefix; the SPA uses `text` and draws its own icon. */
  display: string
  avatar?: string | null
  post_type?: string
  member_count?: number
}

export interface TrendingPost {
  id: number
  title: string
  post_type: string
  department: string | null
  likes_count: number
  comments_count: number
  views: number
  posted_at: string
  author: { username: string | null; name: string; avatar: string | null }
}

export interface Contributor {
  rank: number
  id: number
  username: string | null
  name: string
  avatar: string | null
  department: string | null
  reputation: number
  reputation_level: string | null
  total_posts: number
  total_helpful: number
}

export interface ForYouPost {
  id: number
  title: string
  post_type: string
  likes_count: number
  comments_count: number
  author: { username: string | null }
}
export interface ForYouThread {
  id: number
  title: string
  member_count: number
  max_members: number
}
export interface ForYouUser {
  id: number
  username: string | null
  name: string
  avatar: string | null
  reputation_level: string | null
}
