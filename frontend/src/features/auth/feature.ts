import { defineFeature, handle } from '@/app/feature'

/**
 * Auth feature (owned by the "Entry & Community" agent). The foundation seeds it with the login
 * page as the reference implementation of a form + mutation + guarded redirect. Register, verify,
 * reset and complete-registration pages are added here slice by slice.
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
  // Old server-rendered URLs that still arrive from emails, OAuth redirects and bookmarks. Targets
  // that are not built yet land on the not-found page until their slice merges.
  legacyRedirects: [
    { from: '/student/login', to: '/login' },
    { from: '/student/register', to: '/register' },
    { from: '/student/verify-email/:token', to: '/verify-email/:token' },
    { from: '/student/verify-reset/:token', to: '/reset-password/:token' },
    { from: '/student/reset-password', to: '/forgot-password' },
    { from: '/student/complete-registration', to: '/complete-registration' },
    // The backend's `onboard/<email>` is where verify-email and Google sign-in send a new user next.
    // The plan maps it to complete-registration; the email is not carried (see docs/handoff).
    { from: '/student/onboard/:email', to: '/complete-registration' },
  ],
})
