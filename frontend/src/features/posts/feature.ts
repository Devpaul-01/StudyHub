import { Bookmark, Tags } from 'lucide-react'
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
      path: paths.tags,
      lazy: async () => ({ Component: (await import('./tags/tags-pages')).TagsPage }),
      handle: handle({ title: 'Tags' }),
    },
    {
      path: patterns.tag,
      lazy: async () => ({ Component: (await import('./tags/tags-pages')).TagPage }),
      handle: handle({ title: 'Tag' }),
    },
    {
      path: paths.bookmarks,
      lazy: async () => ({ Component: (await import('./bookmarks/bookmarks-page')).BookmarksPage }),
      handle: handle({ title: 'Bookmarks' }),
    },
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
  nav: [
    { id: 'posts.bookmarks', label: 'Bookmarks', to: paths.bookmarks, icon: Bookmark, section: 'secondary', order: 120 },
    { id: 'posts.tags', label: 'Tags', to: paths.tags, icon: Tags, section: 'secondary', order: 130 },
  ],
  legacyRedirects: [{ from: '/student/posts/view/:postId', to: '/posts/:postId' }],
})
