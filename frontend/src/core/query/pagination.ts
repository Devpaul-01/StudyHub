import type { CursorPage, OffsetPage } from '@/core/api'

/**
 * Backend list responses come in two shapes:
 *   cursor:  { data: { <items> }, has_more, next_cursor }          (feed, bookmarks, notifications…)
 *   offset:  { data: { <items>, pagination: { page, per_page|pages, total, has_more } } }
 * These helpers normalise both so UI code only deals with `items`.
 */
export function toCursorPage<TItem>(items: TItem[] | undefined, body: { has_more?: boolean; next_cursor?: string | number | null; data?: { has_more?: boolean; next_cursor?: string | number | null } } | undefined): CursorPage<TItem> {
  const hasMore = body?.has_more ?? body?.data?.has_more ?? false
  const cursor = body?.next_cursor ?? body?.data?.next_cursor ?? null
  return { items: items ?? [], hasMore, nextCursor: cursor === null ? null : String(cursor) }
}

export function toOffsetPage<TItem>(items: TItem[] | undefined, pagination: { page?: number; per_page?: number; total?: number } | undefined, fallbackPageSize = 20): OffsetPage<TItem> {
  return {
    items: items ?? [],
    page: pagination?.page ?? 1,
    pageSize: pagination?.per_page ?? fallbackPageSize,
    total: pagination?.total ?? items?.length ?? 0,
  }
}

/** `useInfiniteQuery` option fragment for cursor pages. */
export const cursorPagination = {
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (last: CursorPage<unknown>) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined),
}

export function flattenPages<TItem>(pages: CursorPage<TItem>[] | undefined): TItem[] {
  return pages?.flatMap((p) => p.items) ?? []
}
