import { useMessagesRealtime } from '../realtime'

/** Renders nothing. Registered as a header action only so the wiring mounts once inside the app shell. */
export function MessagesRealtime() {
  useMessagesRealtime()
  return null
}
