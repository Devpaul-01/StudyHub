import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from './button'
import { Spinner } from './spinner'

interface PaginationProps {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
}

/** Numbered pagination for offset-paged lists (1-based `page`). */
export function Pagination({ page, pageSize, total, onPageChange }: PaginationProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (pages <= 1) return null
  const from = (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-3 pt-4">
      <p className="tabular text-sm text-muted" aria-live="polite">{from}–{to} of {total}</p>
      <div className="flex items-center gap-1">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)} aria-label="Previous page">
          <ChevronLeft aria-hidden="true" /> Previous
        </Button>
        <span className="tabular px-2 text-sm">Page {page} of {pages}</span>
        <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => onPageChange(page + 1)} aria-label="Next page">
          Next <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </nav>
  )
}

interface LoadMoreProps {
  hasMore: boolean
  loading: boolean
  onLoadMore: () => void
  label?: string
}

/** Footer for cursor/infinite lists: an explicit button (keyboard friendly) that features may also trigger on scroll. */
export function LoadMore({ hasMore, loading, onLoadMore, label = 'Load more' }: LoadMoreProps) {
  if (!hasMore && !loading) return null
  return (
    <div className="flex justify-center py-4">
      <Button variant="secondary" onClick={onLoadMore} disabled={loading}>
        {loading ? <Spinner className="size-4" label="Loading more" /> : null}
        {label}
      </Button>
    </div>
  )
}
