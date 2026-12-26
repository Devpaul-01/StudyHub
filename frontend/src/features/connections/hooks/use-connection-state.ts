import { useQuery } from '@tanstack/react-query'
import { connectionListKeys } from '../api'
import { loadRelationship } from '../status-loader'
import type { ConnectionState } from '../types'

export interface UserConnection {
  state: ConnectionState
  /** For the pending states: the request to accept or cancel. */
  requestId?: number
  isLoading: boolean
}

/**
 * The relationship with one user. Lookups made at the same time are sent as one request (see
 * ../status-loader.ts). If it cannot be loaded the state reads `none`: the server is the
 * authority, and sending a request it already has is answered harmlessly.
 */
export function useConnectionState(userId: number): UserConnection {
  const { data, isPending } = useQuery({ queryKey: connectionListKeys.status(userId), queryFn: () => loadRelationship(userId), staleTime: 60_000 })
  return { state: data?.state ?? 'none', requestId: data?.request_id, isLoading: isPending }
}
