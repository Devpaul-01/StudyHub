import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { ErrorState } from '@/components/ui/error-state'
import { Skeleton } from '@/components/ui/skeleton'

interface QueryBoundaryProps<TData> {
  query: Pick<UseQueryResult<TData>, 'data' | 'error' | 'isPending' | 'isError' | 'refetch'>
  /** Rendered with the data once loaded. */
  children: (data: TData) => ReactNode
  /** Skeleton shown while loading the first time. Defaults to three generic blocks. */
  loading?: ReactNode
  /** Return true to show `empty` instead of `children` (e.g. `(d) => d.items.length === 0`). */
  isEmpty?: (data: TData) => boolean
  empty?: ReactNode
}

/**
 * The standard loading → error → empty → content switch for a query. Using it everywhere keeps
 * the four states consistent and guarantees a failed request is never a blank area.
 */
export function QueryBoundary<TData>({ query, children, loading, isEmpty, empty }: QueryBoundaryProps<TData>) {
  if (query.isPending) {
    return <div aria-busy="true">{loading ?? <DefaultSkeleton />}</div>
  }
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />
  const data = query.data as TData
  if (isEmpty?.(data)) return <>{empty}</>
  return <>{children(data)}</>
}

function DefaultSkeleton() {
  return (
    <div className="grid gap-3" role="status" aria-label="Loading">
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  )
}
