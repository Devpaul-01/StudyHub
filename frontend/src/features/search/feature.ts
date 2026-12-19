import { defineFeature } from '@/app/feature'

/** Search (owned by the "Entry & Community" agent): the `/search` page arrives in the search slice. */
export default defineFeature({
  id: 'search',
  legacyRedirects: [{ from: '/student/search', to: '/search' }],
})
