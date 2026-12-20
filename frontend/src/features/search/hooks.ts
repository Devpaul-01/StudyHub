import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { searchApi, type SearchFilters } from './api'
import { postKeys } from '@/features/posts/public'
import { searchKeys } from './keys'

/** The server needs at least two characters; shorter text never reaches it. */
export const MIN_QUERY = 2

// The two queries that carry posts live under `postKeys.list` so a like or bookmark on a result
// card is patched by the shared optimistic cache (posts/cache.ts), like the feed.
export function useSearchAll(q: string) {
  return useQuery({ queryKey: postKeys.list({ search: 'all', q }), queryFn: ({ signal }) => searchApi.all(q, signal), enabled: q.length >= MIN_QUERY })
}
export function useSearchPosts(f: SearchFilters) {
  return useQuery({ queryKey: postKeys.list({ search: 'posts', ...f }), queryFn: ({ signal }) => searchApi.posts(f, signal), enabled: f.q.length >= MIN_QUERY, placeholderData: keepPreviousData })
}
export function useSearchUsers(f: SearchFilters) {
  return useQuery({ queryKey: searchKeys.list({ tab: 'users', ...f }), queryFn: ({ signal }) => searchApi.users(f, signal), enabled: f.q.length >= MIN_QUERY, placeholderData: keepPreviousData })
}
export function useSearchThreads(f: SearchFilters) {
  return useQuery({ queryKey: searchKeys.list({ tab: 'threads', ...f }), queryFn: ({ signal }) => searchApi.threads(f, signal), enabled: f.q.length >= MIN_QUERY, placeholderData: keepPreviousData })
}

export function useSuggestions(q: string) {
  return useQuery({ queryKey: searchKeys.sub('suggestions', q), queryFn: ({ signal }) => searchApi.suggestions(q, signal), enabled: q.length >= MIN_QUERY, staleTime: 30_000 })
}

export function useSearchHistory() {
  const qc = useQueryClient()
  const key = searchKeys.sub('history')
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => searchApi.history(signal) })
  const save = useMutation({ mutationFn: searchApi.saveQuery, meta: { errorToast: false }, onSuccess: () => qc.invalidateQueries({ queryKey: key }) })
  const clear = useMutation({
    mutationFn: searchApi.clearHistory,
    onMutate: () => qc.setQueryData(key, []),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  })
  return { query, save, clear }
}

export function useDiscovery() {
  return {
    trending: useQuery({ queryKey: searchKeys.sub('trending'), queryFn: ({ signal }) => searchApi.trending(signal), staleTime: 60_000 }),
    contributors: useQuery({ queryKey: searchKeys.sub('contributors'), queryFn: ({ signal }) => searchApi.topContributors(signal), staleTime: 60_000 }),
    forYou: useQuery({ queryKey: searchKeys.sub('for-you'), queryFn: ({ signal }) => searchApi.forYou(signal), staleTime: 60_000 }),
  }
}

export function useFilterOptions() {
  return {
    departments: useQuery({ queryKey: searchKeys.sub('departments'), queryFn: ({ signal }) => searchApi.departments(signal), staleTime: 10 * 60_000 }),
    classLevels: useQuery({ queryKey: searchKeys.sub('class-levels'), queryFn: ({ signal }) => searchApi.classLevels(signal), staleTime: 10 * 60_000 }),
  }
}
