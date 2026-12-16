import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Socket } from 'socket.io-client'
import { useAuth } from '@/core/auth/use-auth'
import { createSocket } from './socket'

export type RealtimeStatus = 'idle' | 'connecting' | 'connected' | 'disconnected'

interface RealtimeContextValue {
  socket: Socket | null
  status: RealtimeStatus
}

const RealtimeContext = createContext<RealtimeContextValue>({ socket: null, status: 'idle' })

const RETRY_MIN_MS = 2_000
const RETRY_MAX_MS = 30_000

/**
 * Owns the single Socket.IO connection for the signed-in app. Mounted by the app shell, so there is
 * never a socket for visitors. Features subscribe with `useSocketEvent`; they never create sockets.
 */
export function RealtimeProvider({ children, factory = createSocket }: { children: ReactNode; factory?: () => Socket }) {
  const { isAuthenticated } = useAuth()
  const [socket, setSocket] = useState<Socket | null>(null)
  const [status, setStatus] = useState<RealtimeStatus>('idle')
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    if (!isAuthenticated) return
    const s = factory()
    let attempts = 0
    let disposed = false

    const connect = () => {
      if (disposed) return
      setStatus('connecting')
      s.connect()
    }
    s.on('connect', () => {
      attempts = 0
      setStatus('connected')
    })
    s.on('disconnect', (reason) => {
      setStatus('disconnected')
      // The server hung up on purpose (e.g. token rejected): socket.io will not retry on its own.
      if (reason === 'io server disconnect') scheduleRetry()
    })
    // A handshake the server refused (expired/invalid token) is not retried by socket.io either.
    s.on('connect_error', () => {
      setStatus('disconnected')
      if (!s.active) scheduleRetry()
    })

    function scheduleRetry() {
      if (disposed) return
      attempts += 1
      const delay = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** (attempts - 1)) * (0.75 + Math.random() * 0.5)
      retryTimer.current = setTimeout(connect, delay)
    }

    setSocket(s) // eslint-disable-line react-hooks/set-state-in-effect -- publishing the connection we just created
    connect()
    return () => {
      disposed = true
      clearTimeout(retryTimer.current)
      s.removeAllListeners()
      s.disconnect()
      setSocket(null)
      setStatus('idle')
    }
  }, [isAuthenticated, factory])

  const value = useMemo(() => ({ socket, status }), [socket, status])
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>
}

export function useRealtimeStatus(): RealtimeStatus {
  return useContext(RealtimeContext).status
}

/** The raw socket, for `emit`. It is null until the first connection attempt starts. */
export function useSocket(): Socket | null {
  return useContext(RealtimeContext).socket
}

/**
 * Subscribe to a server event for the lifetime of the component. The handler may change every
 * render without resubscribing.
 *
 *     useSocketEvent<{ thread_id: number }>('new_message', (msg) => queryClient.invalidateQueries(...))
 */
export function useSocketEvent<TPayload = unknown>(event: string, handler: (payload: TPayload) => void) {
  const socket = useSocket()
  const latest = useRef(handler)
  useEffect(() => {
    latest.current = handler
  })
  useEffect(() => {
    if (!socket) return
    const listener = (payload: TPayload) => latest.current(payload)
    socket.on(event, listener)
    return () => {
      socket.off(event, listener)
    }
  }, [socket, event])
}
