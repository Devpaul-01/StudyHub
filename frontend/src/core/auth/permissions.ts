import type { CurrentUser, UserRole } from './types'

/**
 * Coarse, role-based capabilities used to show or hide navigation and whole routes.
 *
 * This is a UX convenience, NOT a security boundary: the backend enforces every permission.
 * Object-level permissions (can this user edit this post?) always come from the API response
 * (`permissions.can_edit`, `is_author`, …). Never recompute them on the client.
 */
export type Permission = 'app.use' | 'moderation.access' | 'admin.access'

const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  student: ['app.use'],
  moderator: ['app.use', 'moderation.access'],
  admin: ['app.use', 'moderation.access', 'admin.access'],
  system: ['app.use', 'moderation.access', 'admin.access'],
}

export function hasRole(user: CurrentUser | null | undefined, ...roles: UserRole[]): boolean {
  return !!user && roles.includes(user.role)
}

export function hasPermission(user: CurrentUser | null | undefined, permission: Permission): boolean {
  return !!user && (ROLE_PERMISSIONS[user.role] ?? []).includes(permission)
}

/** `approved` accounts may use the product; pending ones must finish registration first. */
export function isRegistrationComplete(user: CurrentUser | null | undefined): boolean {
  return !!user && user.status === 'approved'
}
