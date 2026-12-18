import { Users } from 'lucide-react'
import { defineFeature } from '@/app/feature'
import { patterns, paths } from '@/app/paths'
import { ConnectionsRealtime } from './components/connections-realtime'
import { usePendingRequestCount } from './hooks/use-pending-request-count'

/**
 * Connections and help requests (owned by the Collaboration & Messaging agent). Routes
 * (`/connections`, `/connections/help/:requestId`) arrive with the connections slice; this
 * registers the nav entry, its badge, the legacy URL and the socket wiring.
 */
export default defineFeature({
  id: 'connections',
  nav: [{ id: 'connections.list', label: 'Connections', to: paths.connections, icon: Users, order: 200, mobile: true, useBadge: usePendingRequestCount }],
  headerActions: [{ id: 'connections.realtime', order: 291, component: ConnectionsRealtime }],
  legacyRedirects: [{ from: '/student/connections/help/:requestId', to: patterns.helpRequest }],
})
