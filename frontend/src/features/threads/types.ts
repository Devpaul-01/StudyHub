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

// ---- the room ----

/** GET /student/threads/<id> (`data.thread`). Members and pending requests come only for members/moderators. */
export interface ThreadDetail {
  id: number
  title: string
  description: string | null
  department: string | null
  tags: string[] | null
  avatar: string | null
  is_open: boolean
  member_count: number
  max_members: number
  is_full: boolean
  requires_approval: boolean
  created_at: string
  last_activity: string
  creator_id: number
  creator: ThreadPerson | null
  post: { id: number; title: string; post_type: string } | null
  is_standalone: boolean
  members?: ThreadMemberRow[]
  message_count?: number
  pending_requests?: Array<{ request_id: number; user: ThreadPerson; message: string | null; requested_at: string | null }>
}

export interface ThreadUserStatus {
  is_member: boolean
  is_creator: boolean
  your_role: ThreadRole | null
  has_pending_request: boolean
  can_join: boolean
  requires_approval: boolean
}

export interface ThreadDetailResponse {
  thread: ThreadDetail
  user_status: ThreadUserStatus
}

export interface ThreadMemberRow {
  id: number
  username: string
  name: string
  avatar: string | null
  role: ThreadRole
  joined_at: string
  messages_sent: number
  online?: boolean
}

export interface ChatAttachment {
  attachment_url: string
  attachment_name: string | null
  attachment_type: string | null
  attachment_size: number | null
  sort_order?: number
  cloudinary_public_id?: string | null
}

export type ChatReactions = Record<string, { emoji: string; count: number; users: number[] }>

/** One message in a thread (REST list and the `new_thread_message` event share this shape). */
export interface ChatMessage {
  id: number
  thread_id: number
  sender_id: number
  sender: { id: number; name: string; username: string; avatar: string | null }
  text_content: string
  is_ai_response: boolean
  ai_personality?: string | null
  is_edited: boolean
  is_pinned: boolean
  reply_to: { id: number; text: string; sender: string; sender_id: number } | null
  reply_to_id: number | null
  attachments: ChatAttachment[]
  reactions: ChatReactions
  status: string
  sent_at: string
  edited_at: string | null
  client_temp_id?: string | null
}

/** A message in the cache. `local` marks one that only exists on this device so far. */
export interface RoomMessage extends ChatMessage {
  local?: 'sending' | 'failed'
  error?: string
}

export interface ChatPage {
  /** Oldest first within the page. */
  messages: RoomMessage[]
  hasMore: boolean
  /** Pass as `before_id` to load older messages. */
  oldestId: number | null
}

export interface PinnedMessage {
  id: number
  text_content: string
  sender: { id: number; name: string }
  pinned_by: { id: number; name: string } | null
  sent_at: string
  attachment_url: string | null
}

export interface SearchHit {
  id: number
  text_content: string
  sender: { id: number; name: string; avatar: string | null }
  sent_at: string
  is_pinned: boolean
}

/** POST /student/threads/<id>/members/add (`data`). People who could not be added (already in, not connected) are skipped. */
export interface AddMembersResult {
  added: Array<{ id: number; username: string; name: string; avatar: string | null }>
  skipped: number[]
}

export interface MeetingNotes {
  topics_discussed: string[]
  decisions_made: string[]
  action_items: string[]
  open_questions: string[]
  summary: string
}

export interface MeetingNotesEntry {
  id: number
  notes_json: MeetingNotes
  message_count: number
  message_range: number
  created_at: string
}
