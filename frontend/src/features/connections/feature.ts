import { Users } from 'lucide-react'
import { defineFeature, handle } from '@/app/feature'
import { patterns, paths } from '@/app/paths'
import { ConnectionsRealtime } from './components/connections-realtime'
import { usePendingRequestCount } from './hooks/use-pending-request-count'

/**
 * Connections and help requests (owned by the Collaboration & Messaging agent): the connections
 * page (connections, requests, suggestions, blocked), help requests, the nav badge, the old help
 * URL and the socket wiring.
 */
export default defineFeature({
  id: 'connections',
  nav: [{ id: 'connections.list', label: 'Connections', to: paths.connections, icon: Users, order: 200, mobile: true, useBadge: usePendingRequestCount }],
  appRoutes: [
    {
      path: '/connections',
      lazy: async () => ({ Component: (await import('./pages/connections')).ConnectionsPage }),
      handle: handle({ title: 'Connections' }),
    },
    {
      path: '/connections/help/:requestId',
      lazy: async () => ({ Component: (await import('./pages/help-request')).HelpRequestPage }),
      handle: handle({ title: 'Help request' }),
    },
  ],
  headerActions: [{ id: 'connections.realtime', order: 291, component: ConnectionsRealtime }],
  legacyRedirects: [{ from: '/student/connections/help/:requestId', to: patterns.helpRequest }],
})
