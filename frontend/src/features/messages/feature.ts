import { MessageSquare } from 'lucide-react'
import { defineFeature } from '@/app/feature'
import { paths } from '@/app/paths'
import { MessagesRealtime } from './components/messages-realtime'
import { useUnreadMessageCount } from './hooks/use-unread-message-count'

/**
 * Direct messages (owned by the Collaboration & Messaging agent). Routes (`/messages`,
 * `/messages/:partnerId`) arrive with the messages slice; this registers the nav entry, its unread
 * badge and the socket wiring.
 */
export default defineFeature({
  id: 'messages',
  nav: [{ id: 'messages.inbox', label: 'Messages', to: paths.messages, icon: MessageSquare, order: 220, mobile: true, useBadge: useUnreadMessageCount }],
  headerActions: [{ id: 'messages.realtime', order: 290, component: MessagesRealtime }],
})
