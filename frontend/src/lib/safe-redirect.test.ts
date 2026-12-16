import { describe, expect, it } from 'vitest'
import { safeRedirectPath } from './safe-redirect'

describe('safeRedirectPath', () => {
  it.each([
    ['/posts/4?tab=comments#c2', '/posts/4?tab=comments#c2'],
    ['/', '/'],
  ])('allows %s', (input, expected) => expect(safeRedirectPath(input)).toBe(expected))

  it.each(['//evil.example', 'https://evil.example', '/\\evil.example', 'javascript:alert(1)', '', null, undefined, 'relative/path'])('rejects %s', (input) => {
    expect(safeRedirectPath(input as string, '/home')).toBe('/home')
  })
})
