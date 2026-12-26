import { useQueryClient } from '@tanstack/react-query'
import { useSocketEvent } from '@/core/realtime/realtime'
import { useOnReconnect } from '@/lib/use-on-reconnect'
import { connectionKeys, connectionListKeys, helpKeys } from './api'

/** Notification types (services/notification_types.py) that mean a connection list has changed. */
const CONNECTION_NOTIFICATIONS = new Set(['connection_request', 'connection_accepted', 'instant_connection'])

/**
 * Socket event -> query cache wiring for connections. A change to who is connected reaches the
 * client as a `new_notification` of a connection type; presence arrives as `user_status_changed`.
 */
export function useConnectionsRealtime() {
  const qc = useQueryClient()
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: connectionKeys.all })
    void qc.invalidateQueries({ queryKey: helpKeys.all })
  }

  useSocketEvent<{ type?: string }>('new_notification', (n) => {
    if (n.type && CONNECTION_NOTIFICATIONS.has(n.type)) void qc.invalidateQueries({ queryKey: connectionKeys.all })
  })
  // Someone came online or left: refresh the lists that show who is online (only if on screen).
  useSocketEvent('user_status_changed', () => {
    void qc.invalidateQueries({ queryKey: connectionListKeys.online() })
    void qc.invalidateQueries({ queryKey: connectionListKeys.pages('accepted') })
  })
  // The requester sees volunteers arrive on the open request page.
  useSocketEvent<{ help_request_id: number }>('help_volunteer_joined', ({ help_request_id }) => {
    void qc.invalidateQueries({ queryKey: helpKeys.detail(help_request_id) })
    void qc.invalidateQueries({ queryKey: helpKeys.sub('volunteers', help_request_id) })
  })
  useOnReconnect(refresh)
}
