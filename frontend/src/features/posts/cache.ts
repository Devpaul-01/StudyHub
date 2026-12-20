import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query'
import type { PostCardData, PostDetail } from './types'
import { postKeys } from './keys'

/**
 * Optimistic updates for a post that is on screen in more than one place (feed, my posts, a tag
 * page, the detail page). Every list of posts is cached under `postKeys.lists()` and the detail
 * under `postKeys.detail(id)`, so one patch reaches all of them.
 *
 * A list cache is either `InfiniteData<{ items }>` (cursor lists) or `{ items }` (offset lists);
 * both are handled here so a feature that adds a new list only has to use `postKeys.list(...)`.
 */
export interface PostPatch {
  card?: (post: PostCardData) => PostCardData
  detail?: (detail: PostDetail) => PostDetail
}

type Snapshot = [QueryKey, unknown][]

interface ListLike {
  items?: PostCardData[]
  posts?: PostCardData[] // the search "Top" result: { posts, users, threads }
  pages?: { items?: PostCardData[] }[]
}

function patchItems(items: PostCardData[] | undefined, postId: number, fn: (p: PostCardData) => PostCardData) {
  if (!items) return items
  let changed = false
  const next = items.map((item) => {
    if (item.id !== postId) return item
    changed = true
    return fn(item)
  })
  return changed ? next : items
}

function patchList(data: unknown, postId: number, fn: (p: PostCardData) => PostCardData): unknown {
  if (!data || typeof data !== 'object') return data
  const list = data as ListLike & InfiniteData<{ items?: PostCardData[] }>
  if (Array.isArray(list.pages)) {
    return { ...list, pages: list.pages.map((page) => ({ ...page, items: patchItems(page.items, postId, fn) })) }
  }
  if (Array.isArray(list.items)) return { ...list, items: patchItems(list.items, postId, fn) }
  if (Array.isArray(list.posts)) return { ...list, posts: patchItems(list.posts, postId, fn) }
  return data
}

/**
 * Apply `patch` to the post in every cached list and its detail. Returns a function that puts the
 * previous values back (call it when the server rejects the change).
 */
export function patchPostEverywhere(qc: QueryClient, postId: number, patch: PostPatch): () => void {
  const snapshot: Snapshot = []
  if (patch.card) {
    const fn = patch.card
    for (const [key, data] of qc.getQueriesData({ queryKey: postKeys.lists() })) {
      snapshot.push([key, data])
      qc.setQueryData(key, patchList(data, postId, fn))
    }
  }
  if (patch.detail) {
    const fn = patch.detail
    const key = postKeys.detail(postId)
    const data = qc.getQueryData<PostDetail>(key)
    if (data) {
      snapshot.push([key, data])
      qc.setQueryData(key, fn(data))
    }
  }
  return () => {
    for (const [key, data] of snapshot) qc.setQueryData(key, data)
  }
}

/** Remove a post from every cached list (after delete). The detail is dropped, not patched. */
export function removePostEverywhere(qc: QueryClient, postId: number) {
  for (const [key, data] of qc.getQueriesData({ queryKey: postKeys.lists() })) {
    qc.setQueryData(key, dropFromList(data, postId))
  }
  qc.removeQueries({ queryKey: postKeys.detail(postId) })
}

function dropFromList(data: unknown, postId: number): unknown {
  if (!data || typeof data !== 'object') return data
  const list = data as ListLike
  const drop = (items?: PostCardData[]) => items?.filter((p) => p.id !== postId)
  if (Array.isArray(list.pages)) return { ...list, pages: list.pages.map((page) => ({ ...page, items: drop(page.items) })) }
  if (Array.isArray(list.items)) return { ...list, items: drop(list.items) }
  if (Array.isArray(list.posts)) return { ...list, posts: drop(list.posts) }
  return data
}

// --- the two interactions every card has -----------------------------------------------------

const clamp = (n: number) => Math.max(0, n)

export function likePatch(liked: boolean, count?: number): PostPatch {
  return {
    card: (p) => {
      const was = p.user_interactions?.user_reacted ?? false
      const base = p.reactions_count ?? 0
      return {
        ...p,
        reactions_count: count ?? clamp(base + (liked === was ? 0 : liked ? 1 : -1)),
        user_interactions: { ...emptyInteractions, ...p.user_interactions, user_reacted: liked, reaction_type: liked ? 'like' : null },
      }
    },
    detail: (d) => {
      const was = d.user_interaction.reaction !== null
      return {
        ...d,
        stats: { ...d.stats, reactions_count: count ?? clamp(d.stats.reactions_count + (liked === was ? 0 : liked ? 1 : -1)) },
        user_interaction: { ...d.user_interaction, reaction: liked ? 'like' : null },
      }
    },
  }
}

export function bookmarkPatch(bookmarked: boolean, count?: number): PostPatch {
  return {
    card: (p) => {
      const was = p.user_interactions?.bookmarked ?? false
      const base = p.bookmark_count ?? 0
      return {
        ...p,
        bookmark_count: count ?? clamp(base + (bookmarked === was ? 0 : bookmarked ? 1 : -1)),
        user_interactions: { ...emptyInteractions, ...p.user_interactions, bookmarked, bookmark_folder_id: bookmarked ? (p.user_interactions?.bookmark_folder_id ?? null) : null },
      }
    },
    detail: (d) => {
      const was = d.user_interaction.bookmarked
      return {
        ...d,
        stats: { ...d.stats, bookmark_count: count ?? clamp(d.stats.bookmark_count + (bookmarked === was ? 0 : bookmarked ? 1 : -1)) },
        user_interaction: { ...d.user_interaction, bookmarked },
      }
    },
  }
}

const emptyInteractions = {
  user_reacted: false,
  reaction_type: null as string | null,
  user_followed: false,
  requested_thread: null as boolean | null,
  is_thread_member: false,
  bookmarked: false,
  bookmark_folder_id: null as number | null,
}
