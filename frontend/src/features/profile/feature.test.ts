import { describe, expect, it } from 'vitest'
import { buildRegistry } from '@/app/registry'
import feature from './feature'

describe('profile feature', () => {
  const registry = buildRegistry([feature])

  it('claims the profile routes and the user-menu entry', () => {
    expect(registry.appRoutes.map((r) => r.path)).toEqual(['/u/:username', '/profile'])
    expect(registry.userMenu.map((m) => [m.id, m.to, m.order])).toEqual([['profile.me', '/profile', 100]])
  })

  it('redirects the old server-rendered profile URLs', () => {
    expect(registry.standaloneRoutes.map((r) => r.path).sort()).toEqual(['/student/profile/homepage', '/student/profile/me', '/student/profile/view/:username'])
  })
})
