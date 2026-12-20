import { describe, expect, it } from 'vitest'
import { buildRegistry } from '@/app/registry'
import feature from './feature'

describe('progress feature', () => {
  const r = buildRegistry([feature])
  it('owns the four routes', () => {
    expect(r.appRoutes.map((x) => x.path)).toEqual(['/leaderboard', '/badges', '/reputation', '/analytics'])
  })
  it('keeps nav inside the 300-399 band and adds Reputation to the user menu', () => {
    expect(r.nav.map((n) => [n.id, n.order])).toEqual([['leaderboard', 320], ['badges', 330], ['analytics', 340]])
    expect(r.nav.every((n) => n.order >= 300 && n.order < 400)).toBe(true)
    expect(r.userMenu.map((m) => [m.id, m.to, m.order])).toEqual([['reputation', '/reputation', 120]])
  })
})
