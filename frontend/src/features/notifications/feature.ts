import { defineFeature } from '@/app/feature'
import { NotificationBell } from './components/notification-bell'

/**
 * Notifications (owned by the Collaboration & Messaging agent). The list and preferences pages
 * (`/notifications`, `/notifications/settings`) arrive with the notifications slice; this registers
 * the header bell and its unread count.
 */
export default defineFeature({
  id: 'notifications',
  headerActions: [{ id: 'notifications.bell', order: 200, component: NotificationBell }],
})
