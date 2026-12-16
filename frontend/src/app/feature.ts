import type { LucideIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import type { RouteObject } from 'react-router'
import type { Permission } from '@/core/auth/permissions'

/** Extra data a route can carry in `handle`. Read by the layouts. */
export interface RouteHandle {
  /** Used for `document.title` ("Title · StudyHub"). Pages with dynamic titles call `useDocumentTitle`. */
  title?: string
  /** Render the page edge-to-edge inside the shell (no max-width or padding): chat, editors. */
  fullBleed?: boolean
  /**
   * A foundation stand-in for a route a feature agent owns. A non-placeholder route with the same
   * path silently replaces it; two non-placeholder routes with the same path fail the build/tests.
   */
  placeholder?: boolean
}

export type SidebarSection = 'main' | 'secondary' | 'staff'

export interface NavItem {
  /** Globally unique, e.g. `threads.list`. Prefix with your feature id. */
  id: string
  label: string
  to: string
  icon: LucideIcon
  /** `main` (primary destinations), `secondary` (less frequent), `staff` (moderation/admin: needs `permission`). */
  section?: SidebarSection
  /** Lower numbers first. Features own 100-wide bands (see the plan) so orders never collide. */
  order: number
  /** Hide the item unless the user has this permission. */
  permission?: Permission
  /** Show in the mobile bottom bar (the bar fits 4; extra items fall back to the drawer). */
  mobile?: boolean
  /** Match the route exactly (use for `/`). */
  end?: boolean
  /** A React hook returning an unread/pending count; `undefined` or 0 hides the badge. Must follow the rules of hooks. */
  useBadge?: () => number | undefined
}

export interface HeaderAction {
  id: string
  order: number
  /** A small component rendered in the header (e.g. the notification bell). Receives nothing. */
  component: ComponentType
}

export interface UserMenuItem {
  id: string
  label: string
  to: string
  icon: LucideIcon
  order: number
}

/**
 * Everything one feature contributes to the app. Each feature has ONE file,
 * `src/features/<id>/feature.ts(x)`, whose default export is `defineFeature({...})`.
 * The app discovers it automatically (see registry.ts): nobody edits a shared file.
 */
/** Redirect an old server-rendered URL to its SPA equivalent: `{ from: '/student/posts/:id', to: '/posts/:id' }`. */
export interface LegacyRedirect {
  from: string
  to: string
}

export interface FeatureDefinition {
  id: string
  /** Signed-in-only pages, rendered inside the app shell. */
  appRoutes?: RouteObject[]
  /** Pages for visitors only (login, register). Signed-in users are redirected away. */
  guestRoutes?: RouteObject[]
  /** Pages anyone can open inside the public layout (verify-email, reset-password, terms). */
  publicRoutes?: RouteObject[]
  /** Pages anyone can open with no layout at all. */
  standaloneRoutes?: RouteObject[]
  /**
   * Old `/student/...` URLs that still arrive from emails, notifications, push links and OAuth
   * redirects. Declare the ones your domain emits so those links keep working.
   */
  legacyRedirects?: LegacyRedirect[]
  nav?: NavItem[]
  headerActions?: HeaderAction[]
  userMenu?: UserMenuItem[]
}

export function defineFeature(feature: FeatureDefinition): FeatureDefinition {
  return feature
}

/** Convenience for typed handles: `{ path: 'x', lazy, handle: handle({ title: 'X' }) }`. */
export function handle(h: RouteHandle): RouteHandle {
  return h
}
