import { describe, expect, it } from 'vitest'
import { matchRoutes, type RouteObject } from 'react-router'
import type { RouteHandle } from './feature'
import { paths } from './paths'
import { buildRegistry, loadFeatures } from './registry'

const registry = buildRegistry(loadFeatures())
const all: RouteObject[] = [...registry.appRoutes, ...registry.guestRoutes, ...registry.publicRoutes, ...registry.standaloneRoutes]

/** The deepest matched route is the page that would render; a placeholder means the page is not built yet. */
function resolve(path: string): { found: boolean; placeholder: boolean } {
  const matches = matchRoutes(all, path)
  const leaf = matches?.at(-1)?.route
  return { found: !!leaf, placeholder: (leaf?.handle as RouteHandle | undefined)?.placeholder === true }
}

describe('Entry & Community routes', () => {
  const owned: Record<string, string> = {
    login: paths.login,
    register: paths.register,
    verifyEmail: paths.verifyEmail('tok'),
    forgotPassword: paths.forgotPassword,
    resetPassword: paths.resetPassword('tok'),
    completeRegistration: paths.completeRegistration,
    onboarding: paths.onboarding,
    home: paths.home,
    newPost: paths.newPost,
    myPosts: paths.myPosts,
    post: paths.post(1),
    editPost: paths.editPost(1),
    bookmarks: paths.bookmarks,
    tags: paths.tags,
    tag: paths.tag('python'),
    search: paths.search,
  }

  it.each(Object.entries(owned))('%s has a real page', (_name, path) => {
    expect(resolve(path)).toEqual({ found: true, placeholder: false })
  })

  it('does not mistake /posts/mine or /posts/new for a post id', () => {
    const leafPath = (p: string) => matchRoutes(all, p)?.at(-1)?.route.path
    expect(leafPath(paths.myPosts)).toBe('/posts/mine')
    expect(leafPath(paths.newPost)).toBe('/posts/new')
  })

  it('sends every legacy /student/... URL to a route that exists', () => {
    const redirects = registry.features.flatMap((f) => f.legacyRedirects ?? [])
    expect(redirects.length).toBeGreaterThan(0)
    for (const { from, to } of redirects) {
      const target = to.replace(/:[A-Za-z]+/g, 'x')
      const hit = resolve(target)
      expect(hit.found, `${from} -> ${to} has no route`).toBe(true)
      // A redirect into another agent's not-yet-built page is allowed; ours must all be real.
      if (!['/threads', '/connections', '/profile'].some((p) => to.startsWith(p))) expect(hit.placeholder, `${from} -> ${to} is a placeholder`).toBe(false)
    }
  })
})
