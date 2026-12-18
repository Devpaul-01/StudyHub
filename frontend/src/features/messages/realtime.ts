import { useQueryClient } from '@tanstack/react-query'
import { useSocketEvent } from '@/core/realtime/realtime'
import { useOnReconnect } from '@/lib/use-on-reconnect'
import { unreadMessagesKey } from './api'

/**
 * Socket event -> query cache wiring for direct messages. Mounted once (see
 * components/messages-realtime.tsx). Events are documented in services/websocket_messages.py.
 */
export function useMessagesRealtime() {
  const qc = useQueryClient()
  const refreshUnread = () => void qc.invalidateQueries({ queryKey: unreadMessagesKey() })

  useSocketEvent('new_message', refreshUnread)
  useSocketEvent('messages_read', refreshUnread)
  useSocketEvent('message_deleted_for_everyone', refreshUnread)
  // Answer to `request_unread_count`: the server already knows the number, so use it directly.
  useSocketEvent<{ count: number }>('unread_count', ({ count }) => {
    qc.setQueryData(unreadMessagesKey(), { unread_count: count })
  })
  useOnReconnect(refreshUnread)
}
