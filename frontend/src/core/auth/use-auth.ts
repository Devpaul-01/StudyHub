import { useSessionStore } from './session-store'
import { hasPermission, hasRole, type Permission } from './permissions'
import type { CurrentUser, UserRole } from './types'

export interface AuthView {
  status: ReturnType<typeof useSessionStore.getState>['status']
  user: CurrentUser | null
  isAuthenticated: boolean
  isLoading: boolean
  can: (permission: Permission) => boolean
  hasRole: (...roles: UserRole[]) => boolean
}

/** The one hook for "who is the user?". `user` is non-null whenever `isAuthenticated` is true. */
export function useAuth(): AuthView {
  const status = useSessionStore((s) => s.status)
  const user = useSessionStore((s) => s.user)
  return {
    status,
    user,
    isAuthenticated: status === 'authenticated' && user !== null,
    isLoading: status === 'initializing',
    can: (p) => hasPermission(user, p),
    hasRole: (...roles) => hasRole(user, ...roles),
  }
}

/** For components that only render inside `<RequireAuth>`: the user is guaranteed. */
export function useCurrentUser(): CurrentUser {
  const user = useSessionStore((s) => s.user)
  if (!user) throw new Error('useCurrentUser() was used outside an authenticated route')
  return user
}
