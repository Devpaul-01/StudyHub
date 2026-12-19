import { FileText, Home } from 'lucide-react'
import { defineFeature, handle } from '@/app/feature'
import { paths } from '@/app/paths'

/**
 * Feed (owned by the "Entry & Community" agent): the home timeline at `/` (replaces the
 * foundation's placeholder) and the viewer's own posts.
 */
export default defineFeature({
  id: 'feed',
  appRoutes: [
    {
      index: true,
      lazy: async () => ({ Component: (await import('./pages/feed')).FeedPage }),
      handle: handle({ title: 'Home' }),
    },
    {
      path: paths.myPosts,
      lazy: async () => ({ Component: (await import('./pages/my-posts')).MyPostsPage }),
      handle: handle({ title: 'My posts' }),
    },
  ],
  nav: [
    { id: 'feed.home', label: 'Home', to: paths.home, icon: Home, section: 'main', order: 100, end: true, mobile: true },
    { id: 'feed.mine', label: 'My posts', to: paths.myPosts, icon: FileText, section: 'secondary', order: 110 },
  ],
  legacyRedirects: [{ from: '/student/profile/homepage', to: '/' }],
})
