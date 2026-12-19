import { defineFeature } from '@/app/feature'

/** Feed (owned by the "Entry & Community" agent): the home timeline at `/` arrives in the feed slice. */
export default defineFeature({
  id: 'feed',
  legacyRedirects: [{ from: '/student/profile/homepage', to: '/' }],
})
