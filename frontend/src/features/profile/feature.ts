import { defineFeature } from '@/app/feature'

/**
 * Profile feature (Agent C). Routes, the user-menu entries and the `/student/profile/*` legacy
 * redirects are added together with the screens that back them, so the shared branch never links
 * to a page that does not exist yet. `public.ts` is already live for other features.
 */
export default defineFeature({ id: 'profile' })
