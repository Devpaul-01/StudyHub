import { useEffect, useRef } from 'react'
import { useRealtimeStatus } from '@/core/realtime/realtime'

/**
 * Runs `callback` each time the realtime connection comes back after a drop. It does not run on
 * the first connect, so a page that has just loaded its data does not fetch it twice. Use it to
 * refetch whatever socket events were missed while offline.
 */
export function useOnReconnect(callback: () => void) {
  const status = useRealtimeStatus()
  const latest = useRef(callback)
  const wasDown = useRef(false)

  useEffect(() => {
    latest.current = callback
  })

  useEffect(() => {
    if (status === 'disconnected') {
      wasDown.current = true
    } else if (status === 'connected' && wasDown.current) {
      wasDown.current = false
      latest.current()
    }
  }, [status])
}
