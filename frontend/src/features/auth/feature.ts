import { defineFeature, handle } from '@/app/feature'
import { patterns, paths } from '@/app/paths'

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
    {
      path: '/register',
      lazy: async () => ({ Component: (await import('./pages/register')).RegisterPage }),
      handle: handle({ title: 'Create your account' }),
    },
    {
      path: '/forgot-password',
      lazy: async () => ({ Component: (await import('./pages/forgot-password')).ForgotPasswordPage }),
      handle: handle({ title: 'Reset your password' }),
    },
  ],
  appRoutes: [
    {
      path: paths.onboarding,
      lazy: async () => ({ Component: (await import('./pages/onboarding')).OnboardingPage }),
      handle: handle({ title: 'Welcome' }),
    },
  ],
  // Reachable signed in or out: the emailed links open here, and a half-registered user is signed in
  // but must not be bounced away as if they were done (which is what a guest route would do).
  publicRoutes: [
    {
      path: patterns.verifyEmail,
      lazy: async () => ({ Component: (await import('./pages/verify-email')).VerifyEmailPage }),
      handle: handle({ title: 'Confirm your email' }),
    },
    {
      path: patterns.resetPassword,
      lazy: async () => ({ Component: (await import('./pages/reset-password')).ResetPasswordPage }),
      handle: handle({ title: 'Choose a new password' }),
    },
    {
      path: '/complete-registration',
      lazy: async () => ({ Component: (await import('./pages/complete-registration')).CompleteRegistrationPage }),
      handle: handle({ title: 'Finish signing up' }),
    },
  ],
  // Old server-rendered URLs that still arrive from emails, OAuth redirects and bookmarks.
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
