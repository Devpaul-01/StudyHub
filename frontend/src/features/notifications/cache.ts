import type { InfiniteData } from '@tanstack/react-query'
import type { CursorPage } from '@/core/api'
import type { NotificationItem } from './types'

/** Pure edits to a cached notification list, so the mutations stay small and the rules are testable. */
export type NotificationPages = InfiniteData<CursorPage<NotificationItem>, string | undefined>

function mapItems(data: NotificationPages, fn: (n: NotificationItem) => NotificationItem | null): NotificationPages {
  let changed = false
  const pages = data.pages.map((page) => {
    const items: NotificationItem[] = []
    let pageChanged = false
    for (const n of page.items) {
      const next = fn(n)
      if (next !== n) pageChanged = true
      if (next) items.push(next)
    }
    if (pageChanged) changed = true
    return pageChanged ? { ...page, items } : page
  })
  return changed ? { ...data, pages } : data
}

export const markItemRead = (d: NotificationPages, id: number) =>
  mapItems(d, (n) => (n.id === id && !n.is_read ? { ...n, is_read: true, read_at: new Date().toISOString() } : n))

export const removeItem = (d: NotificationPages, id: number) => mapItems(d, (n) => (n.id === id ? null : n))

export const findItem = (lists: Array<NotificationPages | undefined>, id: number) =>
  lists.flatMap((d) => d?.pages.flatMap((p) => p.items) ?? []).find((n) => n.id === id)
