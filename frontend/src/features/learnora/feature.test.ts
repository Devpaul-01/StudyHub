import { describe, expect, it } from 'vitest'
import { buildRegistry } from '@/app/registry'
import feature from './feature'

describe('learnora feature', () => {
  const r = buildRegistry([feature])
  it('owns both Learnora routes, full-bleed', () => {
    expect(r.appRoutes.map((x) => x.path)).toEqual(['/learnora', '/learnora/:conversationId'])
    expect(r.appRoutes.every((x) => (x.handle as { fullBleed?: boolean })?.fullBleed === true)).toBe(true)
  })
  it('sits at 310 in the mobile bar and redirects the old page', () => {
    expect(r.nav.map((n) => [n.id, n.order, n.mobile])).toEqual([['learnora', 310, true]])
    expect(r.standaloneRoutes.map((x) => x.path)).toEqual(['/student/learnora/'])
  })
})
