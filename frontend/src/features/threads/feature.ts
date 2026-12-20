import { MessagesSquare } from 'lucide-react'
import { defineFeature, handle } from '@/app/feature'
import { patterns, paths } from '@/app/paths'
import { ThreadsRealtime } from './components/threads-realtime'

/**
 * Study threads (owned by the Collaboration & Messaging agent): the threads page (mine, discover,
 * invites, requests), the nav entry, the socket wiring and the old server-rendered URLs that still
 * arrive from emails and push. Create, room and settings pages live here too.
 */
export default defineFeature({
  id: 'threads',
  nav: [{ id: 'threads.list', label: 'Threads', to: paths.threads, icon: MessagesSquare, order: 210, mobile: true }],
  appRoutes: [
    {
      path: '/threads',
      lazy: async () => ({ Component: (await import('./pages/threads')).ThreadsPage }),
      handle: handle({ title: 'Study threads' }),
    },
    {
      path: '/threads/new',
      lazy: async () => ({ Component: (await import('./pages/new-thread')).NewThreadPage }),
      handle: handle({ title: 'New thread' }),
    },
    {
      path: '/threads/:threadId/settings',
      lazy: async () => ({ Component: (await import('./pages/thread-settings')).ThreadSettingsPage }),
      handle: handle({ title: 'Thread settings' }),
    },
    {
      path: '/threads/:threadId',
      lazy: async () => ({ Component: (await import('./pages/thread-room')).ThreadRoomPage }),
      handle: handle({ title: 'Thread', fullBleed: true }),
    },
  ],
  headerActions: [{ id: 'threads.realtime', order: 292, component: ThreadsRealtime }],
  legacyRedirects: [
    { from: '/student/', to: paths.threads },
    { from: '/student/threads/view/:threadId', to: patterns.thread },
  ],
})
