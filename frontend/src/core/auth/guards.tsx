import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router'
import type { ReactNode } from 'react'
import { ErrorState } from '@/components/ui/error-state'
import { ApiError } from '@/core/api'
import { FullPageLoader } from '@/components/feedback/full-page-loader'
import { safeRedirectPath } from '@/lib/safe-redirect'
import { AUTH_PATHS } from './paths'
import { isRegistrationComplete, type Permission } from './permissions'
import { initializeSession } from './auth-service'
import { useAuth } from './use-auth'

/**
 * Layout-route guard: everything nested under it requires a signed-in, fully registered user.
 * Unauthenticated users are sent to the login page with `?next=` so they return afterwards.
 */
export function RequireAuth() {
  const { status, user } = useAuth()
  const location = useLocation()

  if (status === 'initializing') return <FullPageLoader />
  if (status === 'unavailable') {
    return (
      <div className="mx-auto max-w-lg p-6">
        <ErrorState
          error={new ApiError({ kind: 'network', message: '' })}
          onRetry={() => void initializeSession().catch(() => {})}
        />
      </div>
    )
  }
  if (!user) {
    // Guard against a redirect loop if no feature registered the login route.
    if (location.pathname === AUTH_PATHS.login) {
      return <ErrorState error={new ApiError({ kind: 'not_found', message: 'The sign-in page is not available.' })} />
    }
    const next = location.pathname + location.search + location.hash
    const params = new URLSearchParams()
    if (next !== '/') params.set('next', next)
    if (status === 'expired') params.set('reason', 'expired')
    const qs = params.toString()
    return <Navigate to={`${AUTH_PATHS.login}${qs ? `?${qs}` : ''}`} replace />
  }
  if (!isRegistrationComplete(user)) return <Navigate to={AUTH_PATHS.completeRegistration} replace />
  return <Outlet />
}

/** Login/register pages: signed-in users are bounced to where they were going (or home). */
export function PublicOnly() {
  const { status, user } = useAuth()
  const [params] = useSearchParams()
  if (status === 'initializing') return <FullPageLoader />
  if (user && isRegistrationComplete(user)) return <Navigate to={safeRedirectPath(params.get('next'), AUTH_PATHS.home)} replace />
  return <Outlet />
}

/** Route-level role gate. Place under `RequireAuth`. Renders a 403 state rather than redirecting. */
export function RequirePermission({ permission }: { permission: Permission }) {
  const { can } = useAuth()
  if (!can(permission)) {
    return <ErrorState error={new ApiError({ kind: 'forbidden', message: 'You don’t have access to this area.' })} />
  }
  return <Outlet />
}

/** Inline conditional UI: `<Can permission="admin.access">…</Can>`. */
export function Can({ permission, children, fallback = null }: { permission: Permission; children: ReactNode; fallback?: ReactNode }) {
  const { can } = useAuth()
  return <>{can(permission) ? children : fallback}</>
}
