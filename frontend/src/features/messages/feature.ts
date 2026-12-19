import { MessageSquare } from 'lucide-react'
import { defineFeature, handle } from '@/app/feature'
import { paths } from '@/app/paths'
import { MessagesRealtime } from './components/messages-realtime'
import { useUnreadMessageCount } from './hooks/use-unread-message-count'

/**
 * Direct messages (owned by the Collaboration & Messaging agent): the inbox and conversation
 * (`/messages`, `/messages/:partnerId`), the nav entry with its unread badge, and the socket wiring.
 */
export default defineFeature({
  id: 'messages',
  nav: [{ id: 'messages.inbox', label: 'Messages', to: paths.messages, icon: MessageSquare, order: 220, mobile: true, useBadge: useUnreadMessageCount }],
  appRoutes: [
    {
      path: '/messages',
      lazy: async () => ({ Component: (await import('./pages/messages')).MessagesPage }),
      handle: handle({ title: 'Messages', fullBleed: true }),
    },
    {
      path: '/messages/:partnerId',
      lazy: async () => ({ Component: (await import('./pages/messages')).MessagesPage }),
      handle: handle({ title: 'Messages', fullBleed: true }),
    },
  ],
  headerActions: [{ id: 'messages.realtime', order: 290, component: MessagesRealtime }],
})
