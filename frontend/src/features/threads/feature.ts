import { MessagesSquare } from 'lucide-react'
import { defineFeature } from '@/app/feature'
import { patterns, paths } from '@/app/paths'

/**
 * Study threads (owned by the Collaboration & Messaging agent). Routes (`/threads`,
 * `/threads/new`, `/threads/:threadId` and settings) arrive with the threads slice; this
 * registers the nav entry and the old server-rendered URLs that still arrive from emails and push.
 */
export default defineFeature({
  id: 'threads',
  nav: [{ id: 'threads.list', label: 'Threads', to: paths.threads, icon: MessagesSquare, order: 210, mobile: true }],
  legacyRedirects: [
    { from: '/student/', to: paths.threads },
    { from: '/student/threads/view/:threadId', to: patterns.thread },
  ],
})
