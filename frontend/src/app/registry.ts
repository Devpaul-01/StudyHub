import { createElement } from 'react'
import type { RouteObject } from 'react-router'
import { LegacyRedirect as LegacyRedirectRoute } from '@/layouts/legacy-redirect'
import type { FeatureDefinition, HeaderAction, NavItem, RouteHandle, UserMenuItem } from './feature'

export interface FeatureRegistry {
  features: FeatureDefinition[]
  appRoutes: RouteObject[]
  guestRoutes: RouteObject[]
  publicRoutes: RouteObject[]
  standaloneRoutes: RouteObject[]
  nav: NavItem[]
  headerActions: HeaderAction[]
  userMenu: UserMenuItem[]
}

type Zone = 'appRoutes' | 'guestRoutes' | 'publicRoutes' | 'standaloneRoutes'
const ZONES: Zone[] = ['appRoutes', 'guestRoutes', 'publicRoutes', 'standaloneRoutes']

const isPlaceholder = (r: RouteObject) => (r.handle as RouteHandle | undefined)?.placeholder === true

/** Absolute path of every leaf route, for duplicate detection. */
function collectPaths(routes: RouteObject[], prefix = ''): { path: string; route: RouteObject }[] {
  const out: { path: string; route: RouteObject }[] = []
  for (const r of routes) {
    const segment = r.index ? '' : (r.path ?? '')
    const full = segment.startsWith('/') ? segment : `${prefix}/${segment}`.replace(/\/+/g, '/')
    if (r.children?.length) out.push(...collectPaths(r.children, full))
    else if (r.path !== undefined || r.index) out.push({ path: full === '' ? '/' : full.replace(/\/$/, '') || '/', route: r })
  }
  return out
}

/**
 * Merge every feature into one registry and fail loudly on mistakes that would otherwise surface
 * as a confusing runtime bug: duplicate feature ids, duplicate route paths, duplicate nav ids.
 */
export function buildRegistry(features: FeatureDefinition[]): FeatureRegistry {
  const ids = new Set<string>()
  for (const f of features) {
    if (ids.has(f.id)) throw new Error(`Duplicate feature id "${f.id}"`)
    ids.add(f.id)
  }

  const zones = Object.fromEntries(ZONES.map((z) => [z, [] as RouteObject[]])) as Record<Zone, RouteObject[]>
  const sameSlot = (a: RouteObject, b: RouteObject) => !!a.index === !!b.index && (a.path ?? '') === (b.path ?? '')
  for (const f of features) {
    for (const zone of ZONES) {
      for (const route of f[zone] ?? []) {
        const i = zones[zone].findIndex((r) => sameSlot(r, route))
        if (i === -1) zones[zone].push(route)
        else if (isPlaceholder(zones[zone][i]!) && !isPlaceholder(route)) zones[zone][i] = route // a real route replaces a stand-in
        else if (isPlaceholder(route)) continue // a stand-in never displaces anything
        else zones[zone].push(route) // two real routes: left in place so the duplicate check below reports it
      }
    }
  }

  for (const f of features) {
    for (const r of f.legacyRedirects ?? []) {
      zones.standaloneRoutes.push({ path: r.from, element: createElement(LegacyRedirectRoute, { to: r.to }) })
    }
  }

  const seen = new Map<string, string>()
  for (const zone of ZONES) {
    for (const { path } of collectPaths(zones[zone])) {
      const key = path
      if (seen.has(key)) throw new Error(`Duplicate route path "${key}" (zones: ${seen.get(key)} and ${zone})`)
      seen.set(key, zone)
    }
  }

  const nav = features.flatMap((f) => f.nav ?? [])
  const navIds = new Set<string>()
  for (const n of nav) {
    if (navIds.has(n.id)) throw new Error(`Duplicate nav item id "${n.id}"`)
    navIds.add(n.id)
  }

  return {
    features,
    ...zones,
    nav: nav.sort((a, b) => a.order - b.order),
    headerActions: features.flatMap((f) => f.headerActions ?? []).sort((a, b) => a.order - b.order),
    userMenu: features.flatMap((f) => f.userMenu ?? []).sort((a, b) => a.order - b.order),
  }
}

/** Auto-discover every feature's `feature.ts(x)` file. Adding a feature never touches this file. */
export function loadFeatures(): FeatureDefinition[] {
  const modules = import.meta.glob<{ default: FeatureDefinition }>('../features/*/feature.{ts,tsx}', { eager: true })
  return Object.entries(modules)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, m]) => m.default)
}

let cached: FeatureRegistry | undefined
export function getRegistry(): FeatureRegistry {
  cached ??= buildRegistry(loadFeatures())
  return cached
}
