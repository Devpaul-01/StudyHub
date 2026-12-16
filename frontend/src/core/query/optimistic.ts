import { useMutation, useQueryClient, type MutationKey, type QueryKey } from '@tanstack/react-query'

interface OptimisticOptions<TVars, TResult, TCache> {
  mutationFn: (vars: TVars) => Promise<TResult>
  mutationKey?: MutationKey
  /** The cached query this mutation optimistically edits. */
  queryKey: QueryKey
  /** Pure function: previous cache value + variables → next cache value. */
  update: (previous: TCache | undefined, vars: TVars) => TCache | undefined
  /** Extra keys to invalidate once the server has answered (default: just `queryKey`). */
  invalidate?: QueryKey[]
  /** Passed through to the query client's mutation toasts. */
  meta?: { errorToast?: boolean; successMessage?: string }
}

/**
 * The standard optimistic-update recipe (reactions, bookmarks, follows, read marks…):
 * cancel in-flight reads, apply the change to the cache, roll back if the server rejects it,
 * and refetch to reconcile either way.
 */
export function useOptimisticMutation<TVars, TResult = unknown, TCache = unknown>(opts: OptimisticOptions<TVars, TResult, TCache>) {
  const qc = useQueryClient()
  return useMutation<TResult, Error, TVars, { previous: TCache | undefined }>({
    mutationKey: opts.mutationKey,
    mutationFn: opts.mutationFn,
    meta: opts.meta,
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: opts.queryKey })
      const previous = qc.getQueryData<TCache>(opts.queryKey)
      qc.setQueryData<TCache | undefined>(opts.queryKey, (old) => opts.update(old, vars))
      return { previous }
    },
    onError: (_err, _vars, ctx) => {
      qc.setQueryData(opts.queryKey, ctx?.previous)
    },
    onSettled: async () => {
      await Promise.all((opts.invalidate ?? [opts.queryKey]).map((queryKey) => qc.invalidateQueries({ queryKey })))
    },
  })
}
