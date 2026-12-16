/** The backend's success envelope: `data` is omitted when empty, and some routes add top-level extras. */
export interface ApiEnvelope<TData = undefined, TExtra = unknown> {
  status: 'success'
  message?: string
  data?: TData
  redirect?: string
  /** Routes that add top-level keys (`has_more`, `next_cursor`, `total`, `ranked`, `authenticated`…). */
  extra?: TExtra
}

/** Cursor-paginated list shape used by the feed, bookmarks, notifications and similar routes. */
export interface CursorPage<TItem> {
  items: TItem[]
  hasMore: boolean
  nextCursor: string | null
}

/** Offset-paginated list shape (`pagination: { page, per_page|pages, total, has_more }`). */
export interface OffsetPage<TItem> {
  items: TItem[]
  page: number
  pageSize: number
  total: number
}

/** Timestamps are naive UTC strings ("2026-12-14T09:30:00"). Always parse them through `parseServerDate`. */
export type ServerTimestamp = string
