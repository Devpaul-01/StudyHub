import { useQuery } from '@tanstack/react-query'
import { useSocket } from '@/core/realtime/realtime'
import { useCallback, useEffect, useRef } from 'react'
import { typingKey } from '../realtime'

/** Whether `partnerId` is typing to you right now. The value is written by the socket wiring. */
export function useIsTyping(partnerId: number): boolean {
  const { data } = useQuery({ queryKey: typingKey(partnerId), queryFn: () => false, enabled: false, initialData: false, staleTime: Infinity })
  return data
}

const STOP_AFTER_MS = 2500

/** Call the returned function on every keystroke; it tells the partner you are typing, then that you stopped. */
export function useSendTyping(partnerId: number) {
  const socket = useSocket()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const active = useRef(false)

  const stop = useCallback(() => {
    clearTimeout(timer.current)
    if (active.current) socket?.emit('typing', { receiver_id: partnerId, is_typing: false })
    active.current = false
  }, [socket, partnerId])

  const typed = useCallback(() => {
    if (!active.current) socket?.emit('typing', { receiver_id: partnerId, is_typing: true })
    active.current = true
    clearTimeout(timer.current)
    timer.current = setTimeout(stop, STOP_AFTER_MS)
  }, [socket, partnerId, stop])

  useEffect(() => stop, [stop])
  return { typed, stop }
}
