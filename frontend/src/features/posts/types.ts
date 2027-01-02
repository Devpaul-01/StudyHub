/**
 * Post payloads, written against the backend responses (not guessed):
 *  - cards:  `hydrate_post_cards()` in services/post_hydration_service.py (feed, my posts, lists)
 *  - detail: `GET /student/posts/<id>` in routes/student/posts/crud.py (grouped shape)
 */

export type PostType = 'question' | 'discussion' | 'announcement' | 'resource' | 'problem'

export interface PostAuthor {
  id: number
  username: string | null
  name: string
  avatar: string | null
  reputation?: number
  reputation_level?: string | null
}

export interface PostResource {
  [key: string]: unknown
}

/** One post as it appears in a list. Only `id` and `title` are guaranteed for embedded uses. */
export interface PostCardData {
  id: number
  title: string
  /** The backend sends the (possibly truncated) body as `excerpt` in lists. */
  excerpt?: string | null
  post_type?: PostType | string
  department?: string | null
  tags?: string[]
  resources?: PostResource[]
  thread_enabled?: boolean
  thread_id?: number | null
  /** `null` for post types that cannot be solved. */
  is_solved?: boolean | null
  /** Only sent to the author. */
  is_pinned?: boolean | null
  reactions_count?: number
  comments_count?: number
  views_count?: number
  bookmark_count?: number
  posted_at?: string
  is_author?: boolean
  connection_status?: string | null
  author?: PostAuthor | null
  /** Up to a few latest comments; empty until someone comments. */
  comments_preview?: unknown[]
  user_interactions?: {
    user_reacted: boolean
    reaction_type: string | null
    user_followed: boolean
    /** `null` when the post has no thread to request. */
    requested_thread: boolean | null
    is_thread_member: boolean
    bookmarked: boolean
    bookmark_folder_id: number | null
  }
}

export interface PostDetail {
  /** The study thread started from this post, if it has one. */
  thread?: { id: number; is_member: boolean } | null
  post: {
    id: number
    title: string
    text_content: string
    post_type: PostType | string
    department: string | null
    tags: string[] | null
    resources: PostResource[] | null
    thread_enabled: boolean
    is_solved: boolean
    is_pinned: boolean
    is_locked: boolean
    posted_at: string
    edited_at: string | null
    solved_at: string | null
  }
  stats: {
    reactions_count: number
    comments_count: number
    views: number
    bookmark_count: number
    reactions: Record<string, number>
  }
  author: (PostAuthor & { department: string | null }) | null
  user_interaction: {
    reaction: string | null
    bookmarked: boolean
    following: boolean
    is_author: boolean
  }
  permissions: {
    can_edit: boolean
    can_delete: boolean
    can_mark_solved: boolean
    can_comment: boolean
    connection_with_author: string
  }
}

export interface CommentAuthor {
  /** `null` for a deleted comment. */
  id: number | null
  name: string
  username: string | null
  avatar: string | null
}

/**
 * A comment as the SPA uses it. The three comment endpoints disagree on field names
 * (`has_liked` / `liked`, `is_you` / `is_author`); `normalizeComment` in `comments/api.ts` maps
 * all of them to this one shape.
 */
export interface PostComment {
  id: number
  post_id: number
  parent_id: number | null
  text_content: string
  resources: PostResource[]
  likes_count: number
  replies_count: number
  helpful_count: number
  is_solution: boolean
  is_deleted: boolean
  /** Written by the post's author. */
  is_op: boolean
  /** Written by the signed-in user. */
  is_you: boolean
  depth_level: number
  can_reply: boolean
  posted_at: string
  author: CommentAuthor
  liked: boolean
  marked_helpful: boolean
  replies: PostComment[]
}
