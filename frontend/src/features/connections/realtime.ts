import { useQueryClient } from '@tanstack/react-query'
import { useSocketEvent } from '@/core/realtime/realtime'
import { useOnReconnect } from '@/lib/use-on-reconnect'
import { connectionKeys } from './api'

/** Notification types (services/notification_types.py) that mean a connection list has changed. */
const CONNECTION_NOTIFICATIONS = new Set(['connection_request', 'connection_accepted', 'instant_connection'])

/**
 * Socket event -> query cache wiring for connections. The server pushes no connection events of
 * its own; a change reaches the client as a `new_notification` of a connection type.
 */
export function useConnectionsRealtime() {
  const qc = useQueryClient()
  const refresh = () => void qc.invalidateQueries({ queryKey: connectionKeys.all })

  useSocketEvent<{ type?: string }>('new_notification', (n) => {
    if (n.type && CONNECTION_NOTIFICATIONS.has(n.type)) refresh()
  })
  useOnReconnect(refresh)
}
