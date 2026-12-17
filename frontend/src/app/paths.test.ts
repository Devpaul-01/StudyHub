import { generatePath, matchPath } from 'react-router'
import { paths, patterns } from './paths'

describe('paths', () => {
  it('builds every parameterised path from its pattern', () => {
    const cases: [keyof typeof patterns, string][] = [
      ['verifyEmail', paths.verifyEmail('abc')],
      ['resetPassword', paths.resetPassword('abc')],
      ['post', paths.post(7)],
      ['editPost', paths.editPost(7)],
      ['tag', paths.tag('c++')],
      ['helpRequest', paths.helpRequest(3)],
      ['thread', paths.thread(4)],
      ['threadSettings', paths.threadSettings(4)],
      ['conversation', paths.conversation(9)],
      ['profile', paths.profile('alice_codes')],
      ['learnoraConversation', paths.learnoraConversation(5)],
    ]
    for (const [name, built] of cases) {
      expect(matchPath(patterns[name], built), `${name} -> ${built}`).not.toBeNull()
    }
  })

  it('round-trips values through generatePath', () => {
    expect(generatePath(patterns.post, { postId: '12' })).toBe(paths.post(12))
  })

  it('encodes unsafe characters', () => {
    expect(paths.tag('a b/c')).toBe('/tags/a%20b%2Fc')
    expect(paths.verifyEmail('x/../y')).toBe('/verify-email/x%2F..%2Fy')
  })

  it('keeps static paths free of duplicates', () => {
    const statics = (Object.values(paths) as unknown[]).filter((v): v is string => typeof v === 'string')
    expect(new Set(statics).size).toBe(statics.length)
    for (const p of statics) expect(p.startsWith('/')).toBe(true)
  })
})
