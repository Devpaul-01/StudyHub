import { Shield } from 'lucide-react'
import { createElement } from 'react'
import { paths } from '@/app/paths'
import { defineFeature, handle } from '@/app/feature'
import { RequirePermission } from '@/core/auth/guards'

/** Staff panel: moderation queue (admin, moderator) and operations (admin, system). */
export default defineFeature({
  id: 'admin',
  appRoutes: [
    {
      element: createElement(RequirePermission, { permission: 'moderation.access' }),
      children: [
        {
          path: paths.admin,
          lazy: async () => ({ Component: (await import('./pages/admin')).AdminPage }),
          handle: handle({ title: 'Admin' }),
        },
      ],
    },
  ],
  nav: [{ id: 'admin.panel', label: 'Admin', to: paths.admin, icon: Shield, section: 'staff', permission: 'moderation.access', order: 900 }],
})
