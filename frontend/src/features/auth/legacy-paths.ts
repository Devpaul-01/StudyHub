import { paths } from '@/app/paths'

/**
 * `POST /student/login` can answer with a server-rendered path to continue at. Only the registration
 * one changes where the SPA goes (the user must finish registering first); everything else is
 * ignored in favour of `?next=` or home. The result is always an SPA path, never the legacy URL.
 */
export function registrationRedirect(redirect: string | undefined): string | undefined {
  if (!redirect) return undefined
  let url: URL
  try {
    url = new URL(redirect, 'http://placeholder.invalid')
  } catch {
    return undefined
  }
  if (url.origin !== 'http://placeholder.invalid' || url.pathname.replace(/\/$/, '') !== '/student/complete-registration') return undefined
  const email = url.searchParams.get('email')
  return email ? `${paths.completeRegistration}?${new URLSearchParams({ email })}` : paths.completeRegistration
}
