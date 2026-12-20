import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { bookmarkPatch, likePatch, patchPostEverywhere, removePostEverywhere } from './cache'
import { postKeys } from './keys'
import type { PostCardData } from './types'

const card = (id: number, over: Partial<PostCardData> = {}): PostCardData => ({ id, title: `Post ${id}`, reactions_count: 1, ...over })

function setup() {
  const qc = new QueryClient()
  const feed = postKeys.list({ filter: 'all' })
  const offset = postKeys.list({ search: 'posts', q: 'zebra' })
  const top = postKeys.list({ search: 'all', q: 'zebra' })
  qc.setQueryData(feed, { pages: [{ items: [card(1), card(2)] }], pageParams: [null] })
  qc.setQueryData(offset, { items: [card(1, { user_interactions: { user_reacted: false, bookmarked: false } as never })] })
  qc.setQueryData(top, { posts: [card(1)], users: [], threads: [] })
  return { qc, feed, offset, top }
}

describe('patchPostEverywhere', () => {
  it('patches infinite lists, offset lists and the search "Top" result together, and rolls back', () => {
    const { qc, feed, offset, top } = setup()
    const rollback = patchPostEverywhere(qc, 1, likePatch(true))
    expect(qc.getQueryData<{ pages: { items: PostCardData[] }[] }>(feed)!.pages[0]!.items[0]!.user_interactions?.user_reacted).toBe(true)
    expect(qc.getQueryData<{ items: PostCardData[] }>(offset)!.items[0]!.reactions_count).toBe(2)
    expect(qc.getQueryData<{ posts: PostCardData[] }>(top)!.posts[0]!.user_interactions?.user_reacted).toBe(true)
    // another post is untouched
    expect(qc.getQueryData<{ pages: { items: PostCardData[] }[] }>(feed)!.pages[0]!.items[1]!.reactions_count).toBe(1)
    rollback()
    expect(qc.getQueryData<{ posts: PostCardData[] }>(top)!.posts[0]!.user_interactions).toBeUndefined()
  })

  it('bookmark patch reaches search results', () => {
    const { qc, top } = setup()
    patchPostEverywhere(qc, 1, bookmarkPatch(true))
    expect(qc.getQueryData<{ posts: PostCardData[] }>(top)!.posts[0]!.user_interactions?.bookmarked).toBe(true)
  })
})

describe('removePostEverywhere', () => {
  it('drops the post from every list shape', () => {
    const { qc, feed, offset, top } = setup()
    removePostEverywhere(qc, 1)
    expect(qc.getQueryData<{ pages: { items: PostCardData[] }[] }>(feed)!.pages[0]!.items.map((p) => p.id)).toEqual([2])
    expect(qc.getQueryData<{ items: PostCardData[] }>(offset)!.items).toEqual([])
    expect(qc.getQueryData<{ posts: PostCardData[] }>(top)!.posts).toEqual([])
  })
})
