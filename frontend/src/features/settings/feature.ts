import { Settings } from 'lucide-react'
import { defineFeature, handle } from '@/app/feature'
import { paths } from '@/app/paths'

export default defineFeature({
  id: 'settings',
  appRoutes: [
    {
      path: paths.settings,
      lazy: async () => ({ Component: (await import('./pages/settings')).SettingsPage }),
      handle: handle({ title: 'Settings' }),
    },
  ],
  userMenu: [{ id: 'settings', label: 'Settings', to: paths.settings, icon: Settings, order: 110 }],
})
