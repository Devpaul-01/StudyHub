import { lazy } from 'react'
import { defineFeature, handle } from '@/app/feature'

/**
 * Foundation-owned routes: the home placeholder (replaced when the feed feature registers `/`)
 * and, in development only, the design-system gallery.
 */
export default defineFeature({
  id: 'foundation',
  appRoutes: [
    {
      index: true,
      lazy: async () => ({ Component: (await import('./pages/home-placeholder')).HomePlaceholder }),
      handle: handle({ title: 'Home', placeholder: true }),
    },
  ],
  standaloneRoutes: import.meta.env.DEV
    ? [{ path: '/design-system', Component: lazy(() => import('./pages/design-system')), handle: handle({ title: 'Design system' }) }]
    : [],
})
