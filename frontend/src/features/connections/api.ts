import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'
import { toCursorPage } from '@/core/query/pagination'
import type { AvailableEntry, CanHelpEntry, Mutuals, BlockedUser, BroadcastResult, ConnectionRow, FindHelpResult, HelpRequest, HelpVolunteers, ListBody, SendRequestResult, Suggestions } from './types'

export const connectionKeys = createQueryKeys('connections')
export const helpKeys = createQueryKeys('help')

/** One key per list, all under the `connections` scope so `connectionKeys.all` invalidates every one. */
export const connectionListKeys = {
  blocked: () => connectionKeys.sub('blocked'),
  receivedCount: () => connectionKeys.sub('received-count'),
  /** Your relationship with one person, for ConnectButton. */
  status: (userId: number) => connectionKeys.sub('status', userId),
  /** Paged versions of the lists, for the Connections page (the ones above are the first 200 rows). */
  pages: (kind: 'accepted' | 'received' | 'sent') => connectionKeys.sub('pages', kind),
  suggestions: () => connectionKeys.sub('suggestions'),
  online: () => connectionKeys.sub('online'),
  availableNow: (subject: string) => connectionKeys.sub('available-now', subject),
  mutuals: (userId: number) => connectionKeys.sub('mutuals', userId),
  canHelp: () => connectionKeys.sub('can-help'),
  notes: (connectionId: number) => connectionKeys.sub('notes', connectionId),
}

export const getBlockedUsers = async (signal?: AbortSignal) =>
  (await api.get<{ blocked_users: BlockedUser[]; total: number }>('/student/connections/blocked/list', { signal }))?.blocked_users ?? []

/** Requests waiting for your answer (`pending`), and how many of those you have not looked at yet (`unseen`). */
export const getReceivedCounts = (signal?: AbortSignal) =>
  api.get<{ pending: number; unseen: number }>('/student/connections/requests/received/count', { signal })

export const sendConnectionRequest = (userId: number, message?: string) =>
  api.post<SendRequestResult>(`/student/connections/request/${userId}`, message ? { message } : undefined)

export const acceptConnectionRequest = (requestId: number) => api.post(`/student/connections/accept/${requestId}`)


const PAGE_SIZE = 20
const ROUTES = {
  accepted: '/student/connections/list',
  received: '/student/connections/requests/received',
  sent: '/student/connections/requests/sent',
} as const

/** One page of a connection list. `cursor` is the server's offset, passed back as `next_cursor`. */
export async function getConnectionPage<TItem>(kind: keyof typeof ROUTES, cursor: string | undefined, signal?: AbortSignal) {
  const body = await api.raw.get<ListBody<TItem>>(ROUTES[kind], { signal, query: { limit: PAGE_SIZE, cursor } })
  return toCursorPage<TItem>(body.data, { has_more: body.has_more, next_cursor: body.next_cursor })
}

export const getSuggestions = (signal?: AbortSignal) => api.get<Suggestions>('/student/connections/suggestions', { signal })

export const rejectConnectionRequest = (requestId: number) => api.post(`/student/connections/reject/${requestId}`)
export const cancelConnectionRequest = (requestId: number) => api.delete(`/student/connections/cancel/${requestId}`)
export const removeConnection = (userId: number) => api.delete(`/student/connections/remove/${userId}`)
export const blockUser = (userId: number) => api.post(`/student/connections/block/${userId}`)
export const unblockUser = (userId: number) => api.post(`/student/connections/unblock/${userId}`)
export const markReceivedSeen = () => api.post('/student/connections/mark-received-seen')
export const markSentSeen = () => api.post('/student/connections/mark-sent-seen')

export const getHelpRequest = (requestId: number, signal?: AbortSignal) =>
  api.get<HelpRequest>(`/student/connections/help/${requestId}`, { signal })
export const getHelpVolunteers = (requestId: number, signal?: AbortSignal) =>
  api.get<HelpVolunteers>(`/student/connections/help/${requestId}/volunteers`, { signal })
export const volunteerForHelp = (requestId: number) => api.post(`/student/connections/help/${requestId}/volunteer`)
export const broadcastHelpRequest = (values: { subject: string; message?: string }) =>
  api.post<BroadcastResult>('/student/connections/help/broadcast', values)
export const findHelp = (subject: string) => api.post<FindHelpResult>('/student/connections/help/find', { subject })

/** Connections active in the last 30 minutes. Presence is not pushed, so this refetches when the tab is opened or refocused. */
export const getOnlineConnections = async (signal?: AbortSignal) =>
  (await api.raw.get<ListBody<ConnectionRow>>('/student/connections/online', { signal, query: { time_window: 30 } })).data ?? []

export const getConnectionNotes = (connectionId: number, signal?: AbortSignal) =>
  api.get<{ connection_id: number; notes: string }>(`/student/connections/${connectionId}/notes`, { signal })
export const updateConnectionNotes = (connectionId: number, notes: string) =>
  api.put<{ connection_id: number; notes: string }>(`/student/connections/${connectionId}/notes/update`, { notes })

/** Connections who are online, scheduled to study now or, given a subject, strong in it. */
export const getAvailableNow = async (subject: string, signal?: AbortSignal) =>
  (await api.get<{ available_now: AvailableEntry[] }>('/student/connections/available-now', { signal, query: { subject: subject || undefined } }))?.available_now ?? []
export const getMutualConnections = (userId: number, signal?: AbortSignal) =>
  api.get<Mutuals>(`/student/connections/mutual/${userId}`, { signal })
export const getPeopleYouCanHelp = async (signal?: AbortSignal) =>
  (await api.get<{ suggestions: CanHelpEntry[] }>('/student/threads/help/suggestions', { signal, query: { limit: 10 } }))?.suggestions ?? []
