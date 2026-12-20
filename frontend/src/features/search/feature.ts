import { Search } from 'lucide-react'
import { defineFeature, handle } from '@/app/feature'
import { paths } from '@/app/paths'

/** Search (owned by the "Entry & Community" agent): one page at `/search` with Top, Posts, People and Threads. */
export default defineFeature({
  id: 'search',
  appRoutes: [
    {
      path: paths.search,
      lazy: async () => ({ Component: (await import('./pages/search')).SearchPage }),
      handle: handle({ title: 'Search' }),
    },
  ],
  nav: [{ id: 'search.search', label: 'Search', to: paths.search, icon: Search, section: 'main', order: 105, mobile: true }],
  legacyRedirects: [{ from: '/student/search', to: '/search' }],
})
