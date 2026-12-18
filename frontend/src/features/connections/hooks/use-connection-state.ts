import { useQuery } from '@tanstack/react-query'
import { connectionListKeys, getAcceptedConnections, getBlockedUsers, getReceivedRequests, getSentRequests } from '../api'
import type { ConnectionState } from '../types'

const STALE_MS = 60_000

export interface UserConnection {
  state: ConnectionState
  /** For `pending_received`: the request to accept. */
  requestId?: number
  isLoading: boolean
}

/**
 * The relationship with one user, derived from the four connection lists. There is no per-user
 * status endpoint (see docs/handoff/b-backend-gaps.md), so every ConnectButton on a screen shares
 * these four cached queries instead of asking per user. Each list is capped at 200 rows; a user
 * beyond that reads as `none`, and the server resolves the duplicate when a request is sent.
 */
export function useConnectionState(userId: number): UserConnection {
  const accepted = useQuery({ queryKey: connectionListKeys.accepted(), queryFn: ({ signal }) => getAcceptedConnections(signal), staleTime: STALE_MS })
  const received = useQuery({ queryKey: connectionListKeys.received(), queryFn: ({ signal }) => getReceivedRequests(signal), staleTime: STALE_MS })
  const sent = useQuery({ queryKey: connectionListKeys.sent(), queryFn: ({ signal }) => getSentRequests(signal), staleTime: STALE_MS })
  const blocked = useQuery({ queryKey: connectionListKeys.blocked(), queryFn: ({ signal }) => getBlockedUsers(signal), staleTime: STALE_MS })

  const isLoading = accepted.isPending || received.isPending || sent.isPending || blocked.isPending

  if (blocked.data?.some((u) => u.id === userId)) return { state: 'blocked', isLoading }
  if (accepted.data?.some((c) => c.user.id === userId)) return { state: 'connected', isLoading }
  const incoming = received.data?.find((r) => r.user.id === userId)
  if (incoming) return { state: 'pending_received', requestId: incoming.request_id, isLoading }
  if (sent.data?.some((r) => r.user.id === userId)) return { state: 'pending_sent', isLoading }
  return { state: 'none', isLoading }
}
