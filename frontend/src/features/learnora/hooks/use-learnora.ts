import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as a from '../api'
import { learnoraKeys } from '../api'
import type { ChatMessage, ConversationPage } from '../types'

export const useConversations = () => useQuery({ queryKey: learnoraKeys.lists(), queryFn: ({ signal }) => a.listConversations(signal) })
export const useQuota = () => useQuery({ queryKey: learnoraKeys.sub('stats'), queryFn: ({ signal }) => a.getStats(signal), select: (d) => d.user_quota })

const conversationKey = (id: number) => learnoraKeys.detail(id)

/** How one conversation is fetched; shared so a new chat can be loaded before the page moves to it. */
export const conversationQuery = (id: number | undefined) => ({
  queryKey: conversationKey(id ?? 0),
  initialPageParam: undefined as string | undefined,
  queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) => a.getConversation(id as number, pageParam, signal),
  getNextPageParam: (last: ConversationPage) => (last.pagination.has_more ? last.messages[0]?.timestamp : undefined),
})

/** Newest 50 messages first; `fetchNextPage` loads earlier ones using the oldest loaded timestamp as the cursor. */
export function useConversation(id: number | undefined) {
  const q = useInfiniteQuery({ ...conversationQuery(id), enabled: id !== undefined })
  const pages = q.data?.pages ?? []
  // pages[0] is the newest slice; show oldest first.
  const messages: ChatMessage[] = [...pages].reverse().flatMap((p) => p.messages)
  const head = pages[0]
  return { ...q, messages, title: head?.title ?? null, lastIsIncomplete: head ? head.is_last_message_complete === false : false }
}

function useRefreshConversation() {
  const qc = useQueryClient()
  return (id?: number) =>
    Promise.all([qc.invalidateQueries({ queryKey: learnoraKeys.lists() }), id !== undefined ? qc.invalidateQueries({ queryKey: conversationKey(id) }) : undefined])
}

export function useRenameConversation() {
  const refresh = useRefreshConversation()
  return useMutation({ mutationFn: ({ id, title }: { id: number; title: string }) => a.renameConversation(id, title), meta: { successMessage: 'Renamed' }, onSuccess: (_d, v) => refresh(v.id) })
}
export function useRegenerateTitle() {
  const refresh = useRefreshConversation()
  return useMutation({ mutationFn: (id: number) => a.regenerateTitle(id), meta: { successMessage: 'Title updated' }, onSuccess: (_d, id) => refresh(id) })
}
export function useClearConversation() {
  const refresh = useRefreshConversation()
  return useMutation({ mutationFn: (id: number) => a.clearConversation(id), meta: { successMessage: 'Conversation cleared' }, onSuccess: (_d, id) => refresh(id) })
}
export function useDeleteConversation() {
  const refresh = useRefreshConversation()
  return useMutation({ mutationFn: (id: number) => a.archiveConversation(id), meta: { successMessage: 'Conversation deleted' }, onSuccess: () => refresh() })
}
