import { describe, expect, it } from 'vitest'
import { buildRegistry } from '@/app/registry'
import feature from './feature'

describe('settings feature', () => {
  it('claims /settings and a user-menu entry', () => {
    const r = buildRegistry([feature])
    expect(r.appRoutes.map((x) => x.path)).toEqual(['/settings'])
    expect(r.userMenu.map((m) => [m.id, m.to, m.order])).toEqual([['settings', '/settings', 110]])
  })
})
