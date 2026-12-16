import { describe, expect, it } from 'vitest'
import { Home } from 'lucide-react'
import { defineFeature, handle } from './feature'
import { buildRegistry, loadFeatures } from './registry'

const Page = () => null

describe('buildRegistry', () => {
  it('merges routes, nav items, header actions and user menu entries from every feature, ordered', () => {
    const r = buildRegistry([
      defineFeature({ id: 'b', appRoutes: [{ path: '/b', Component: Page }], nav: [{ id: 'b.x', label: 'B', to: '/b', icon: Home, order: 200 }] }),
      defineFeature({ id: 'a', appRoutes: [{ path: '/a', Component: Page }], nav: [{ id: 'a.x', label: 'A', to: '/a', icon: Home, order: 100 }], headerActions: [{ id: 'bell', order: 1, component: Page }] }),
    ])
    expect(r.appRoutes.map((x) => x.path)).toEqual(['/b', '/a'])
    expect(r.nav.map((n) => n.id)).toEqual(['a.x', 'b.x'])
    expect(r.headerActions).toHaveLength(1)
  })

  it('rejects duplicate feature ids', () => {
    expect(() => buildRegistry([defineFeature({ id: 'a' }), defineFeature({ id: 'a' })])).toThrow(/Duplicate feature id/)
  })

  it('rejects two features claiming the same path', () => {
    expect(() =>
      buildRegistry([
        defineFeature({ id: 'a', appRoutes: [{ path: '/posts', Component: Page }] }),
        defineFeature({ id: 'b', appRoutes: [{ path: '/posts', Component: Page }] }),
      ]),
    ).toThrow(/Duplicate route path "\/posts"/)
  })

  it('detects a duplicate path across zones and in nested routes', () => {
    expect(() =>
      buildRegistry([
        defineFeature({ id: 'a', appRoutes: [{ path: '/x', children: [{ path: 'y', Component: Page }] }] }),
        defineFeature({ id: 'b', publicRoutes: [{ path: '/x/y', Component: Page }] }),
      ]),
    ).toThrow(/Duplicate route path "\/x\/y"/)
  })

  it('rejects duplicate nav ids', () => {
    const item = { id: 'dup', label: 'D', to: '/d', icon: Home, order: 1 }
    expect(() => buildRegistry([defineFeature({ id: 'a', nav: [item] }), defineFeature({ id: 'b', nav: [item] })])).toThrow(/Duplicate nav item id/)
  })

  it('lets a real route replace a placeholder regardless of registration order', () => {
    const placeholder = { index: true, Component: Page, handle: handle({ placeholder: true }) }
    const real = { index: true, Component: () => null }
    for (const order of [[placeholder, real], [real, placeholder]]) {
      const r = buildRegistry(order.map((route, i) => defineFeature({ id: `f${i}`, appRoutes: [route] })))
      expect(r.appRoutes).toEqual([real])
    }
  })
})

describe('loadFeatures', () => {
  it('discovers the feature files on disk and they pass validation', () => {
    const features = loadFeatures()
    expect(features.map((f) => f.id)).toEqual(expect.arrayContaining(['auth', 'foundation']))
    expect(() => buildRegistry(features)).not.toThrow()
  })
})

describe('legacy redirects', () => {
  it('registers redirect routes and still detects collisions with real routes', () => {
    const r = buildRegistry([defineFeature({ id: 'posts', legacyRedirects: [{ from: '/student/posts/:id', to: '/posts/:id' }] })])
    expect(r.standaloneRoutes.map((x) => x.path)).toEqual(['/student/posts/:id'])
    expect(() =>
      buildRegistry([
        defineFeature({ id: 'a', legacyRedirects: [{ from: '/student/x', to: '/x' }] }),
        defineFeature({ id: 'b', appRoutes: [{ path: '/student/x', Component: Page }] }),
      ]),
    ).toThrow(/Duplicate route path/)
  })
})
