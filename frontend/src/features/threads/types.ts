export interface ThreadPerson {
  id: number
  username: string
  name: string
  avatar: string | null
  reputation_level?: string | null
}

/** A thread as the discovery routes list it (recommended, open, popular). Fields vary a little by route. */
export interface ThreadSummary {
  id: number
  title: string
  description?: string | null
  department?: string | null
  tags: string[] | null
  avatar: string | null
  member_count: number
  max_members: number
  requires_approval?: boolean
  message_count?: number
  last_activity?: string
  is_full?: boolean
  creator?: ThreadPerson | null
  has_pending_request?: boolean
  /** Recommended only: why it was suggested. */
  reasons?: string[]
  popularity_metrics?: { is_trending: boolean }
}

export interface LastMessagePreview {
  text: string
  sender: string
  sender_id: number
  sent_at: string
  status: string
}

/** GET /student/threads/my-threads item. */
export interface MyThread {
  id: number
  title: string
  avatar: string | null
  department: string | null
  tags: string[]
  member_count: number
  max_members: number
  message_count: number
  is_open: boolean
  is_creator: boolean
  last_activity: string
  last_message: LastMessagePreview | null
  unread_count: number
  your_role: ThreadRole
}

export type ThreadRole = 'creator' | 'moderator' | 'member'

export interface ThreadInvite {
  invite_id: number
  thread: { id: number; title: string; description: string | null; member_count: number; max_members: number; tags: string[] | null; department: string | null; avatar: string | null }
  invited_by: ThreadPerson | null
  message: string | null
  invited_at: string | null
}

/** A join request you sent. */
export interface SentJoinRequest {
  request_id: number
  thread: { id: number; title: string; member_count: number; max_members: number; is_full: boolean }
  requested_at: string | null
}

/** A join request waiting for you to approve (you created or moderate the thread). */
export interface PendingJoinRequest {
  request_id: number
  thread: { id: number; title: string; member_count: number; max_members: number }
  requester: ThreadPerson
  message: string | null
  requested_at: string | null
}

/** POST /student/threads/<id>/join: joined right away, or a request was sent. */
export interface JoinResult {
  joined: boolean
  thread_id?: number
  request_id?: number
}

/** Socket `thread_list_update` (to members who are not the sender). */
export interface ThreadListUpdate {
  thread_id: number
  last_message: LastMessagePreview
  last_activity: string
}

export interface CreateThreadBody {
  title: string
  description?: string
  tags: string[]
  max_members: number
  requires_approval: boolean
  member_ids: number[]
}

/** POST /student/threads/create(-standalone) (`data`). */
export interface CreatedThread {
  thread: { id: number; title: string; max_members: number; member_count: number; created_at: string }
  added_members: Array<{ id: number; username: string; name: string }>
}

/** A connection you can add when creating a thread. */
export interface InvitableConnection {
  id: number
  name: string
  username: string
  avatar: string | null
}
