import { useQueryClient } from '@tanstack/react-query'
import { useSocketEvent } from '@/core/realtime/realtime'
import { useOnReconnect } from '@/lib/use-on-reconnect'
import { myThreadsKey, threadKeys } from './api'
import { applyListUpdate } from './cache'
import type { MyThread, ThreadListUpdate } from './types'

/**
 * Socket event -> query cache wiring for the thread lists (events: services/websocket_threads.py,
 * services/notification_types.py). The room has its own wiring (room/realtime.ts) while it is open.
 */
export function useThreadsRealtime() {
  const qc = useQueryClient()
  const refresh = () => void qc.invalidateQueries({ queryKey: threadKeys.all })

  // A new message in one of your threads: update its row without refetching the list.
  useSocketEvent<ThreadListUpdate>('thread_list_update', (u) => {
    const current = qc.getQueryData<MyThread[]>(myThreadsKey())
    if (!current) return
    const next = applyListUpdate(current, u)
    if (next) qc.setQueryData(myThreadsKey(), next)
    else void qc.invalidateQueries({ queryKey: myThreadsKey() })
  })

  // Invites, join requests, approvals, removals and deletions all arrive as thread_* notifications.
  useSocketEvent<{ type?: string }>('new_notification', (n) => {
    if (n.type?.startsWith('thread_')) refresh()
  })
  useOnReconnect(refresh)
}
