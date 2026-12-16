import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { isApiError, toApiError } from '@/core/api'

/** Don't retry errors that will fail the same way again. Do retry blips. */
function shouldRetry(failureCount: number, error: unknown) {
  if (failureCount >= 2) return false
  if (!isApiError(error)) return false
  return error.kind === 'network' || error.kind === 'timeout' || error.kind === 'server'
}

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /** Set `false` to suppress the default error toast when the form shows the error itself. */
      errorToast?: boolean
      /** Shown as a success toast when the mutation resolves. */
      successMessage?: string
    }
    queryMeta: {
      /** Set `false` to suppress the "couldn't refresh" toast for background refetch failures. */
      errorToast?: boolean
    }
  }
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      // Only surface a toast for background refetches that failed while we still have data on screen.
      // First-load failures are rendered by the component (ErrorState).
      if (query.state.data !== undefined && query.meta?.errorToast !== false) {
        const e = toApiError(error)
        if (e.kind !== 'aborted' && e.kind !== 'session_expired') toast.error('Couldn’t refresh this data', { description: e.message, id: 'refetch-failed' })
      }
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, _vars, _ctx, mutation) => {
      const e = toApiError(error)
      if (mutation.meta?.errorToast === false || e.kind === 'aborted' || e.kind === 'session_expired') return
      toast.error(e.message)
    },
    onSuccess: (_data, _vars, _ctx, mutation) => {
      if (mutation.meta?.successMessage) toast.success(mutation.meta.successMessage)
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      retry: shouldRetry,
      refetchOnWindowFocus: true,
    },
    mutations: { retry: false },
  },
})
