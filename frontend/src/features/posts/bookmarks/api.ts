import { api, type CursorPage } from '@/core/api'
import { toCursorPage } from '@/core/query/pagination'
import type { PostCardData } from '../types'

export interface BookmarkFolder {
  id: number
  name: string
  description: string | null
  icon: string
  color: string
  is_default: boolean
  position: number
  count: number
}

export interface BookmarkItem {
  bookmark_id: number
  folder_id: number | null
  folder: string | null
  notes: string | null
  tags?: string[]
  bookmarked_at: string
  post: PostCardData
}

/** The first page also carries the folder list and the grand total. */
export type BookmarksPage = CursorPage<BookmarkItem> & { total?: number; folders?: BookmarkFolder[] }

export const NOTE_MAX = 1000

export interface BookmarkFilters {
  /** `undefined` = every folder. */
  folderId?: number
  type?: string
  q?: string
  sort: 'recent' | 'oldest'
}

interface Raw {
  bookmarks?: BookmarkItem[]
  next_cursor?: string | null
  has_more?: boolean
  total?: number
  folders?: BookmarkFolder[]
}

export const bookmarksApi = {
  list: async (f: BookmarkFilters, cursor: string | undefined, signal?: AbortSignal): Promise<BookmarksPage> => {
    const data = await api.get<Raw>('/student/posts/bookmarked', { query: { folder_id: f.folderId, type: f.type, q: f.q || undefined, sort: f.sort, cursor, limit: 12 }, signal })
    return { ...toCursorPage(data?.bookmarks, data), total: data?.total, folders: data?.folders }
  },
  createFolder: (name: string) => api.post<{ folder: BookmarkFolder }>('/student/posts/bookmarks/folders', { name }),
  /** Empty text clears the note. */
  saveNote: (bookmarkId: number, notes: string) => api.patch<{ bookmark_id: number; notes: string | null }>(`/student/posts/bookmarks/${bookmarkId}`, { notes }),
  renameFolder: (id: number, name: string) => api.patch<{ folder: BookmarkFolder }>(`/student/posts/bookmarks/folders/${id}`, { name }),
  deleteFolder: (id: number, mode: 'move' | 'delete') => api.delete<unknown>(`/student/posts/bookmarks/folders/${id}`, { query: { mode } }),
  move: (postIds: number[], folderId: number) => api.post<unknown>('/student/posts/bookmarks/move', { post_ids: postIds, folder_id: folderId }),
  bulkRemove: (postIds: number[]) => api.post<{ removed: number }>('/student/posts/bookmarks/bulk-remove', { post_ids: postIds }),
}
