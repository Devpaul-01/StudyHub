import { io, type Socket } from 'socket.io-client'
import { env } from '@/core/config/env'
import { getStreamToken, hasDirectOrigin } from '@/core/api/stream-token'

/**
 * Create the app's Socket.IO client (not yet connected).
 *
 * Production: connects straight to the Railway origin (the Vercel proxy has no documented
 * WebSocket support and a 120 s limit). The first-party cookie does not exist on that origin, so
 * the handshake carries a short-lived stream token. `auth` is a function so every (re)connect
 * mints a fresh token: a reconnect after the old token expired just works.
 *
 * Development: connects through the Vite proxy (`/api/socket.io`), which forwards WebSockets.
 */
export function createSocket(): Socket {
  const direct = hasDirectOrigin()
  return io(direct ? env.VITE_DIRECT_API_ORIGIN : window.location.origin, {
    path: direct ? '/socket.io' : `${env.VITE_API_BASE_PATH}/socket.io`,
    autoConnect: false,
    withCredentials: false,
    transports: ['websocket', 'polling'],
    reconnectionDelay: 1000,
    reconnectionDelayMax: 15_000,
    auth: (cb) => {
      void getStreamToken().then(
        (token) => cb({ token }),
        () => cb({}), // not signed in / server down: the handshake is refused and we retry later
      )
    },
  })
}
