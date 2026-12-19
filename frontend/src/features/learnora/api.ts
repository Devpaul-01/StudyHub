import { api } from '@/core/api'
import { createQueryKeys } from '@/core/query/keys'
import type { ConversationPage, ConversationSummary, Mode, Quota } from './types'

export const learnoraKeys = createQueryKeys('learnora')

const BASE = '/student/learnora/api'

export const listConversations = (signal?: AbortSignal) => api.get<ConversationSummary[]>(`${BASE}/conversation/list`, { query: { limit: 100 }, signal })
export const getConversation = (id: number, before: string | undefined, signal?: AbortSignal) =>
  api.get<ConversationPage>(`${BASE}/conversations/${id}`, { query: { per_page: 50, before }, signal })
export const createConversation = () => api.post<{ conversation_id: number; title: string | null; reused?: boolean }>(`${BASE}/conversation/new`, {})
export const renameConversation = (id: number, title: string) => api.put<{ conversation_id: number; title: string }>(`${BASE}/conversation/${id}/title`, { title })
export const regenerateTitle = (id: number) => api.post<{ conversation_id: number; title: string }>(`${BASE}/chat/reset-title`, { conversation_id: id })
export const clearConversation = (id: number) => api.post<void>(`${BASE}/conversation/${id}/clear`, {})
export const archiveConversation = (id: number) => api.delete<void>(`${BASE}/conversation/${id}`)
export const getStats = (signal?: AbortSignal) => api.get<{ user_quota: Quota & { reset_date: string | null } }>(`${BASE}/stats`, { signal })

export interface ChatRequest {
  conversationId: number
  text: string
  mode: Mode
  files: File[]
  postId?: number
  isContinue?: boolean
}

/**
 * The chat endpoint reads every multipart *key* in `request.files` as one attachment, so each file needs its own
 * field name; repeating one name would send only the first file.
 */
export function buildChatForm(r: ChatRequest): FormData {
  const form = new FormData()
  form.set('conversation_id', String(r.conversationId))
  form.set('message', r.text)
  form.set('mode', r.mode)
  if (r.postId !== undefined) form.set('post_id', String(r.postId))
  if (r.isContinue) form.set('is_continue', 'true')
  r.files.forEach((file, i) => form.set(`file_${i}`, file, file.name))
  return form
}
