import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { createQueryKeys } from './keys'
import { useOptimisticMutation } from './optimistic'
import { cursorPagination, flattenPages, toCursorPage, toOffsetPage } from './pagination'

describe('createQueryKeys', () => {
  const keys = createQueryKeys('posts')
  it('nests detail and list keys under the scope so invalidation by prefix works', () => {
    expect(keys.detail(4)).toEqual(['posts', 'detail', '4'])
    expect(keys.list({ filter: 'new' })).toEqual(['posts', 'list', { filter: 'new' }])
    expect(keys.list()).toEqual(['posts', 'list', {}])
    expect(keys.sub('comments', 4)).toEqual(['posts', 'comments', 4])
  })
})

describe('pagination helpers', () => {
  it('normalises cursor pages from top-level or nested keys', () => {
    expect(toCursorPage([1], { has_more: true, next_cursor: 'c1' })).toEqual({ items: [1], hasMore: true, nextCursor: 'c1' })
    expect(toCursorPage([1], { data: { has_more: false, next_cursor: null } })).toEqual({ items: [1], hasMore: false, nextCursor: null })
    expect(toCursorPage(undefined, undefined)).toEqual({ items: [], hasMore: false, nextCursor: null })
  })
  it('stringifies numeric cursors', () => {
    expect(toCursorPage([], { has_more: true, next_cursor: 42 }).nextCursor).toBe('42')
  })
  it('normalises offset pages', () => {
    expect(toOffsetPage(['a'], { page: 2, per_page: 10, total: 31 })).toEqual({ items: ['a'], page: 2, pageSize: 10, total: 31 })
  })
  it('stops paging when there is no next cursor', () => {
    expect(cursorPagination.getNextPageParam({ items: [], hasMore: true, nextCursor: 'x' })).toBe('x')
    expect(cursorPagination.getNextPageParam({ items: [], hasMore: false, nextCursor: 'x' })).toBeUndefined()
    expect(flattenPages([{ items: [1, 2], hasMore: true, nextCursor: 'a' }, { items: [3], hasMore: false, nextCursor: null }])).toEqual([1, 2, 3])
  })
})

describe('useOptimisticMutation', () => {
  function setup() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    return { qc, wrapper }
  }
  const key = ['likes'] as const

  it('applies the change immediately and keeps it when the server agrees', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(key, { count: 1 })
    const { result } = renderHook(
      () => useOptimisticMutation<number, void, { count: number }>({ mutationFn: async () => {}, queryKey: key, update: (old, by) => ({ count: (old?.count ?? 0) + by }), invalidate: [] }),
      { wrapper },
    )
    await act(async () => { result.current.mutate(1) })
    expect(qc.getQueryData(key)).toEqual({ count: 2 })
  })

  it('rolls back when the server rejects', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(key, { count: 1 })
    const { result } = renderHook(
      () => useOptimisticMutation<number, void, { count: number }>({
        mutationFn: async () => { throw new Error('nope') },
        queryKey: key, update: (old, by) => ({ count: (old?.count ?? 0) + by }), invalidate: [], meta: { errorToast: false },
      }),
      { wrapper },
    )
    await act(async () => { result.current.mutate(1) })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(qc.getQueryData(key)).toEqual({ count: 1 })
  })
})

it('retries only transient failures by default', async () => {
  const { queryClient } = await import('./query-client')
  const retry = queryClient.getDefaultOptions().queries!.retry as (n: number, e: unknown) => boolean
  const { ApiError } = await import('@/core/api')
  expect(retry(0, new ApiError({ kind: 'network', message: '' }))).toBe(true)
  expect(retry(0, new ApiError({ kind: 'not_found', message: '' }))).toBe(false)
  expect(retry(2, new ApiError({ kind: 'server', message: '' }))).toBe(false)
})
