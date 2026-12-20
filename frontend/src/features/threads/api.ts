import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'
import type { AddMembersResult, ChatAttachment, MeetingNotesEntry, ChatMessage, ChatPage, CreateThreadBody, PinnedMessage, SearchHit, ThreadDetailResponse, ThreadMemberRow, CreatedThread, InvitableConnection, JoinResult, MyThread, PendingJoinRequest, SentJoinRequest, ThreadInvite, ThreadSummary } from './types'

export const threadKeys = createQueryKeys('threads')
export const myThreadsKey = () => threadKeys.sub('mine')
export const recommendedKey = () => threadKeys.sub('recommended')
export const popularKey = () => threadKeys.sub('popular')
export const openThreadsKey = () => threadKeys.sub('open')
export const invitesKey = () => threadKeys.sub('invites')
export const sentRequestsKey = () => threadKeys.sub('requests', 'sent')
export const pendingRequestsKey = () => threadKeys.sub('requests', 'pending')

export const getMyThreads = async (signal?: AbortSignal) => (await api.get<{ threads: MyThread[] }>('/student/threads/my-threads', { signal }))?.threads ?? []
export const getRecommended = async (signal?: AbortSignal) =>
  (await api.get<{ recommendations: ThreadSummary[] }>('/student/threads/recommended', { signal, query: { limit: 10 } }))?.recommendations ?? []
export const getPopular = async (signal?: AbortSignal) =>
  (await api.get<{ threads: ThreadSummary[] }>('/student/threads/popular', { signal, query: { limit: 10 } }))?.threads ?? []

/** Open threads are offset-paged: `offset` in, `next_offset` out. */
export interface OpenThreadsPage {
  threads: ThreadSummary[]
  hasMore: boolean
  nextOffset: number | null
}
export async function getOpenThreads(offset: number, signal?: AbortSignal): Promise<OpenThreadsPage> {
  const d = await api.get<{ threads: ThreadSummary[]; has_more: boolean; next_offset: number | null }>('/student/threads/open', { signal, query: { limit: 20, offset } })
  return { threads: d?.threads ?? [], hasMore: d?.has_more ?? false, nextOffset: d?.next_offset ?? null }
}

export const getInvites = async (signal?: AbortSignal) => (await api.get<{ invites: ThreadInvite[] }>('/student/threads/invites', { signal }))?.invites ?? []
export const getSentRequests = async (signal?: AbortSignal) =>
  (await api.get<{ my_requests: SentJoinRequest[] }>('/student/threads/my-requests', { signal }))?.my_requests ?? []
export const getPendingRequests = async (signal?: AbortSignal) =>
  (await api.get<{ pending_requests: PendingJoinRequest[] }>('/student/threads/pending-requests', { signal }))?.pending_requests ?? []

export const joinThread = (threadId: number, message?: string) =>
  api.post<JoinResult>(`/student/threads/${threadId}/join`, message ? { message } : undefined)
export const acceptInvite = (inviteId: number) => api.post<{ thread_id: number }>(`/student/threads/invites/${inviteId}/accept`)
export const declineInvite = (inviteId: number) => api.post(`/student/threads/invites/${inviteId}/decline`)
export const cancelJoinRequest = (requestId: number) => api.delete(`/student/threads/requests/${requestId}/cancel`)
export const approveJoinRequest = (threadId: number, requestId: number) => api.post(`/student/threads/${threadId}/requests/${requestId}/approve`)
export const rejectJoinRequest = (threadId: number, requestId: number) => api.post(`/student/threads/${threadId}/requests/${requestId}/reject`)

/** Create a thread. With `postId` it is attached to that post (you must be its author); without, it is a standalone study group. */
export const createThread = (body: CreateThreadBody, postId?: number) =>
  postId
    ? api.post<CreatedThread>('/student/threads/create', { ...body, post_id: postId })
    : api.post<CreatedThread>('/student/threads/create-standalone', body)

export const connectionsForInvite = async (signal?: AbortSignal): Promise<InvitableConnection[]> => {
  const body = await api.raw.get<{ data?: Array<{ user: InvitableConnection }> }>('/student/connections/list', { signal, query: { limit: 200 } })
  return (body.data ?? []).map((c) => ({ id: c.user.id, name: c.user.name, username: c.user.username, avatar: c.user.avatar }))
}
export const inviteCandidatesKey = () => threadKeys.sub('invite-candidates')

// ---- the room ----

export const threadDetailKey = (threadId: number) => threadKeys.sub('detail', threadId)
export const chatKey = (threadId: number) => threadKeys.sub('chat', threadId)
export const pinnedKey = (threadId: number) => threadKeys.sub('pinned', threadId)
export const membersKey = (threadId: number) => threadKeys.sub('members', threadId)
export const searchKey = (threadId: number, q: string) => threadKeys.sub('search', threadId, q)

export const getThreadDetail = (threadId: number, signal?: AbortSignal) => api.get<ThreadDetailResponse>(`/student/threads/${threadId}`, { signal })

export async function getChatPage(threadId: number, beforeId: number | undefined, signal?: AbortSignal): Promise<ChatPage> {
  const d = await api.get<{ messages: ChatMessage[]; has_more: boolean; oldest_id: number | null }>(`/student/threads/${threadId}/messages`, {
    signal,
    query: { limit: 30, before_id: beforeId },
  })
  return { messages: d?.messages ?? [], hasMore: d?.has_more ?? false, oldestId: d?.oldest_id ?? null }
}

export const getPinned = async (threadId: number, signal?: AbortSignal) =>
  (await api.get<{ pinned_messages: PinnedMessage[] }>(`/student/threads/${threadId}/messages/pinned`, { signal }))?.pinned_messages ?? []
export const getThreadMembers = async (threadId: number, signal?: AbortSignal) =>
  (await api.get<{ members: ThreadMemberRow[] }>(`/student/threads/${threadId}/members`, { signal }))?.members ?? []
export const searchThreadMessages = async (threadId: number, q: string, signal?: AbortSignal) =>
  (await api.get<{ results: SearchHit[] }>(`/student/threads/${threadId}/messages/search`, { signal, query: { q } }))?.results ?? []

export const editThreadMessage = (threadId: number, messageId: number, text: string) =>
  api.patch(`/student/threads/${threadId}/messages/${messageId}`, { text_content: text })
export const deleteThreadMessage = (threadId: number, messageId: number) => api.delete(`/student/threads/${threadId}/messages/${messageId}`)

/** Attachments go straight to the API origin with a stream token (the Vercel proxy caps request bodies). */
export function uploadThreadAttachment(threadId: number, file: File, opts: { signal?: AbortSignal; onProgress?: (fraction: number) => void } = {}) {
  const form = new FormData()
  form.append('file', file)
  return api.upload<ChatAttachment>(`/student/threads/${threadId}/messages/upload`, form, opts)
}

export const leaveThread = (threadId: number) => api.post(`/student/threads/${threadId}/leave`)
export const removeThreadMember = (threadId: number, userId: number) => api.delete(`/student/threads/${threadId}/remove/${userId}`)
export const setMemberRole = (threadId: number, userId: number, role: 'member' | 'moderator') =>
  api.patch(`/student/threads/${threadId}/members/${userId}/role`, { role })
export const addThreadMembers = (threadId: number, userIds: number[]) => api.post<AddMembersResult>(`/student/threads/${threadId}/members/add`, { user_ids: userIds })

// ---- settings (owner only) ----

export const threadSettingsKey = (threadId: number) => threadKeys.sub('settings', threadId)

export interface ThreadSettings {
  is_open: boolean
  max_members: number
  requires_approval: boolean
  current_members: number
}
export const getThreadSettings = async (threadId: number, signal?: AbortSignal) =>
  (await api.get<{ settings: ThreadSettings }>(`/student/threads/${threadId}/settings`, { signal })).settings

export const updateThread = (threadId: number, body: { title?: string; description?: string; tags?: string[]; max_members?: number }) =>
  api.patch(`/student/threads/${threadId}`, body)
export const updateThreadAccess = (threadId: number, body: { requires_approval: boolean }) => api.patch(`/student/threads/${threadId}/settings`, body)
export const closeThread = (threadId: number) => api.post(`/student/threads/${threadId}/close`)
export const reopenThread = (threadId: number) => api.post(`/student/threads/${threadId}/reopen`)
export const transferOwnership = (threadId: number, userId: number) => api.post(`/student/threads/${threadId}/transfer-ownership`, { user_id: userId })
export const deleteThread = (threadId: number) => api.delete(`/student/threads/${threadId}`)

/** Avatars go straight to the API origin (image files only, under 5 MB). */
export function uploadThreadAvatar(threadId: number, file: File) {
  const form = new FormData()
  form.append('file', file)
  return api.upload<{ avatar_url: string }>(`/student/threads/${threadId}/avatar`, form)
}

export const meetingNotesKey = (threadId: number) => threadKeys.sub('meeting-notes', threadId)
export const getMeetingNotes = async (threadId: number, signal?: AbortSignal) =>
  (await api.get<{ notes: MeetingNotesEntry[] }>(`/student/threads/${threadId}/meeting-notes`, { signal, query: { limit: 5 } }))?.notes ?? []
/** AI summary of the latest `messageRange` messages (10 to 500). The server allows one run a minute per thread. */
export const generateMeetingNotes = (threadId: number, messageRange: number) =>
  api.post<{ notes: MeetingNotesEntry['notes_json']; note_id: number }>(`/student/threads/${threadId}/meeting-notes`, { message_range: messageRange })
