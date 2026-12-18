import { defineFeature } from '@/app/feature'

/**
 * Posts (owned by the "Entry & Community" agent): post detail, composer, my posts, bookmarks and
 * tags are added here slice by slice. Other features use `./public.ts`, never this folder.
 */
export default defineFeature({
  id: 'posts',
  legacyRedirects: [{ from: '/student/posts/view/:postId', to: '/posts/:postId' }],
})
