import { defineFeature, handle } from '@/app/feature'
import { NotificationBell } from './components/notification-bell'

/**
 * Notifications (owned by the Collaboration & Messaging agent): the list and settings pages, plus
 * the header bell with its unread count.
 */
export default defineFeature({
  id: 'notifications',
  appRoutes: [
    {
      path: '/notifications',
      lazy: async () => ({ Component: (await import('./pages/notifications')).NotificationsPage }),
      handle: handle({ title: 'Notifications' }),
    },
    {
      path: '/notifications/settings',
      lazy: async () => ({ Component: (await import('./pages/notification-settings')).NotificationSettingsPage }),
      handle: handle({ title: 'Notification settings' }),
    },
  ],
  headerActions: [{ id: 'notifications.bell', order: 200, component: NotificationBell }],
})
