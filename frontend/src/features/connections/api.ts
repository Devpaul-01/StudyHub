import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'
import type { BlockedUser, ConnectionRow, ListBody, RequestRow, SendRequestResult } from './types'

export const connectionKeys = createQueryKeys('connections')

/** One key per list, all under the `connections` scope so `connectionKeys.all` invalidates every one. */
export const connectionListKeys = {
  accepted: () => connectionKeys.sub('accepted'),
  received: () => connectionKeys.sub('received'),
  sent: () => connectionKeys.sub('sent'),
  blocked: () => connectionKeys.sub('blocked'),
  unseenReceived: () => connectionKeys.sub('unseen-received'),
}

// The list routes cap a page at 200 rows (`?limit`, default 200) and return top-level `has_more`.
const FIRST_PAGE = { limit: 200 }

export const getAcceptedConnections = async (signal?: AbortSignal) =>
  (await api.raw.get<ListBody<ConnectionRow>>('/student/connections/list', { signal, query: FIRST_PAGE })).data ?? []

export const getReceivedRequests = async (signal?: AbortSignal) =>
  (await api.raw.get<ListBody<RequestRow>>('/student/connections/requests/received', { signal, query: FIRST_PAGE })).data ?? []

export const getSentRequests = async (signal?: AbortSignal) =>
  (await api.raw.get<ListBody<RequestRow>>('/student/connections/requests/sent', { signal, query: FIRST_PAGE })).data ?? []

export const getBlockedUsers = async (signal?: AbortSignal) =>
  (await api.get<{ blocked_users: BlockedUser[]; total: number }>('/student/connections/blocked/list', { signal }))?.blocked_users ?? []

/** Pending requests sent to you that you have not looked at yet (clears when the requests tab is opened). */
export const getUnseenReceivedCount = (signal?: AbortSignal) =>
  api.get<{ count: number }>('/student/connections/unseen/received', { signal })

export const sendConnectionRequest = (userId: number, message?: string) =>
  api.post<SendRequestResult>(`/student/connections/request/${userId}`, message ? { message } : undefined)

export const acceptConnectionRequest = (requestId: number) => api.post(`/student/connections/accept/${requestId}`)
