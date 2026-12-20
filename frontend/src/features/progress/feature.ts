import { Award, BarChart3, Medal, Trophy } from 'lucide-react'
import { defineFeature, handle } from '@/app/feature'
import { paths } from '@/app/paths'

export default defineFeature({
  id: 'progress',
  appRoutes: [
    { path: paths.leaderboard, lazy: async () => ({ Component: (await import('./pages/leaderboard')).LeaderboardPage }), handle: handle({ title: 'Leaderboard' }) },
    { path: paths.badges, lazy: async () => ({ Component: (await import('./pages/badges')).BadgesPage }), handle: handle({ title: 'Badges' }) },
    { path: paths.reputation, lazy: async () => ({ Component: (await import('./pages/reputation')).ReputationPage }), handle: handle({ title: 'Reputation' }) },
    { path: paths.analytics, lazy: async () => ({ Component: (await import('./pages/analytics')).AnalyticsPage }), handle: handle({ title: 'Analytics' }) },
  ],
  nav: [
    { id: 'leaderboard', label: 'Leaderboard', to: paths.leaderboard, icon: Trophy, order: 320 },
    { id: 'badges', label: 'Badges', to: paths.badges, icon: Award, order: 330 },
    { id: 'analytics', label: 'Analytics', to: paths.analytics, icon: BarChart3, order: 340, section: 'secondary' },
  ],
  userMenu: [{ id: 'reputation', label: 'Reputation', to: paths.reputation, icon: Medal, order: 120 }],
})
