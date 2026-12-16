/** Cross-tab session sync: signing out (or in) in one tab updates the others. */
export type AuthMessage = { type: 'logout' } | { type: 'login' }

const NAME = 'studyhub-auth'

export function broadcastAuth(message: AuthMessage) {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(NAME)
  channel.postMessage(message)
  channel.close()
}

export function listenAuth(handler: (message: AuthMessage) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {}
  const channel = new BroadcastChannel(NAME)
  channel.onmessage = (e: MessageEvent<AuthMessage>) => handler(e.data)
  return () => channel.close()
}
