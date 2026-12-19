import { UserRound } from 'lucide-react'
import { defineFeature, handle } from '@/app/feature'
import { patterns, paths } from '@/app/paths'

export default defineFeature({
  id: 'profile',
  appRoutes: [
    {
      path: patterns.profile,
      lazy: async () => ({ Component: (await import('./pages/profile')).ProfilePage }),
      handle: handle({ title: 'Profile' }),
    },
    {
      path: paths.myProfile,
      lazy: async () => ({ Component: (await import('./pages/profile')).MyProfilePage }),
      handle: handle({ title: 'My profile' }),
    },
  ],
  userMenu: [{ id: 'profile.me', label: 'Profile', to: paths.myProfile, icon: UserRound, order: 100 }],
  legacyRedirects: [
    { from: '/student/profile/view/:username', to: patterns.profile },
    { from: '/student/profile/me', to: paths.myProfile },
    { from: '/student/profile/homepage', to: paths.home },
  ],
})
