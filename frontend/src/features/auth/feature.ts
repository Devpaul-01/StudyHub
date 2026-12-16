import { defineFeature, handle } from '@/app/feature'

/**
 * Auth feature (owned by the "Entry & Community" agent). The foundation seeds it with the login
 * page as the reference implementation of a form + mutation + guarded redirect. Register, verify,
 * reset and onboarding pages are added here by that agent.
 */
export default defineFeature({
  id: 'auth',
  guestRoutes: [
    {
      path: '/login',
      lazy: async () => ({ Component: (await import('./pages/login')).LoginPage }),
      handle: handle({ title: 'Sign in' }),
    },
  ],
})
