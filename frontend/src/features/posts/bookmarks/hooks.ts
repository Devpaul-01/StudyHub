import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { cursorPagination } from '@/core/query/pagination'
import { bookmarkPatch, patchPostEverywhere } from '../cache'
import { postKeys } from '../keys'
import { bookmarksApi, type BookmarkFilters } from './api'

const root = () => postKeys.sub('bookmarks')

export function useBookmarks(filters: BookmarkFilters) {
  const query = useInfiniteQuery({
    queryKey: postKeys.sub('bookmarks', filters),
    queryFn: ({ pageParam, signal }) => bookmarksApi.list(filters, pageParam, signal),
    ...cursorPagination,
  })
  const first = query.data?.pages[0]
  return { ...query, items: query.data?.pages.flatMap((p) => p.items) ?? [], total: first?.total ?? 0, folders: first?.folders ?? [] }
}

export function useFolderActions() {
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: root() })
  const quiet = { errorToast: false }
  return {
    create: useMutation({ mutationFn: bookmarksApi.createFolder, onSuccess: refresh, meta: quiet }),
    rename: useMutation({ mutationFn: ({ id, name }: { id: number; name: string }) => bookmarksApi.renameFolder(id, name), onSuccess: refresh, meta: quiet }),
    remove: useMutation({ mutationFn: ({ id, mode }: { id: number; mode: 'move' | 'delete' }) => bookmarksApi.deleteFolder(id, mode), onSuccess: refresh, meta: quiet }),
  }
}

export function useMoveBookmarks() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ postIds, folderId }: { postIds: number[]; folderId: number }) => bookmarksApi.move(postIds, folderId),
    onSuccess: () => qc.invalidateQueries({ queryKey: root() }),
  })
}

/** Remove bookmarks. Every card for those posts (feed, detail…) shows them as not saved straight away. */
export function useRemoveBookmarks() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (postIds: number[]) => bookmarksApi.bulkRemove(postIds),
    onSuccess: (_r, postIds) => {
      for (const id of postIds) patchPostEverywhere(qc, id, bookmarkPatch(false))
      return qc.invalidateQueries({ queryKey: root() })
    },
  })
}

/** Save (or clear) the private note on a bookmark. */
export function useSaveNote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ bookmarkId, notes }: { bookmarkId: number; notes: string }) => bookmarksApi.saveNote(bookmarkId, notes),
    meta: { errorToast: false },
    onSuccess: () => qc.invalidateQueries({ queryKey: root() }),
  })
}
