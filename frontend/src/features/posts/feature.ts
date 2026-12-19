import { defineFeature, handle } from '@/app/feature'
import { patterns, paths } from '@/app/paths'

/**
 * Posts (owned by the "Entry & Community" agent): post detail with comments, and (next slices) the
 * composer, bookmarks and tags. Other features use `./public.ts`, never this folder.
 */
export default defineFeature({
  id: 'posts',
  appRoutes: [
    {
      path: paths.newPost,
      lazy: async () => ({ Component: (await import('./pages/post-composer')).NewPostPage }),
      handle: handle({ title: 'New post' }),
    },
    {
      path: patterns.editPost,
      lazy: async () => ({ Component: (await import('./pages/post-composer')).EditPostPage }),
      handle: handle({ title: 'Edit post' }),
    },
    {
      path: patterns.post,
      lazy: async () => ({ Component: (await import('./pages/post-detail')).PostDetailPage }),
      handle: handle({ title: 'Post' }),
    },
  ],
  legacyRedirects: [{ from: '/student/posts/view/:postId', to: '/posts/:postId' }],
})
