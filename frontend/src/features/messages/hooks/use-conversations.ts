import { useQuery } from '@tanstack/react-query'
import { conversationsKey, getConversations } from '../api'

/** Every connection with its latest message and unread count. Kept current by the socket. */
export function useConversations() {
  return useQuery({ queryKey: conversationsKey(), queryFn: ({ signal }) => getConversations(signal), staleTime: 60_000 })
}

/** The same query as `useConversations`, narrowed to the rows (for list UIs). */
export function useConversationRows() {
  return useQuery({ queryKey: conversationsKey(), queryFn: ({ signal }) => getConversations(signal), staleTime: 60_000, select: (d) => d.conversations })
}
