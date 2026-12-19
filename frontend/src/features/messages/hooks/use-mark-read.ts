import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { conversationsKey, markConversationRead, threadKey, unreadMessagesKey } from '../api'
import { clearUnread, markRead, type ThreadData } from '../cache'
import type { ConversationsData } from '../types'

function usePageVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
  return visible
}

/**
 * Marks the conversation read once unread messages are on screen and the tab is visible. The
 * server tells the sender (`messages_read`), and this clears the badges here. Each message is
 * sent once; a new unread message (a different id) triggers another request.
 */
export function useMarkConversationRead(partnerId: number, incomingUnreadIds: number[], listedUnread: number, enabled: boolean) {
  const qc = useQueryClient()
  const visible = usePageVisible()
  const sent = useRef({ ids: new Set<number>(), listed: false })

  const mutation = useMutation({
    mutationFn: () => markConversationRead(partnerId),
    meta: { errorToast: false },
    onSuccess: () => {
      qc.setQueryData<ConversationsData>(conversationsKey(), (old) => (old ? clearUnread(old, partnerId) : old))
      qc.setQueryData<ThreadData>(threadKey(partnerId), (old) => (old ? markRead(old, [...sent.current.ids]) : old))
      void qc.invalidateQueries({ queryKey: unreadMessagesKey() })
    },
    // Forget what was attempted so the next render tries again.
    onError: () => {
      sent.current = { ids: new Set(), listed: false }
    },
  })

  const key = incomingUnreadIds.join(',')
  const { mutate, isPending } = mutation
  useEffect(() => {
    if (!visible || !enabled || isPending) return
    const fresh = incomingUnreadIds.filter((id) => !sent.current.ids.has(id))
    const listedOnly = !sent.current.listed && listedUnread > 0
    if (fresh.length === 0 && !listedOnly) return
    fresh.forEach((id) => sent.current.ids.add(id))
    sent.current.listed = true
    mutate()
    // `key` changes only when the set of unread messages does, so this cannot loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, enabled, key, listedUnread > 0])
}
