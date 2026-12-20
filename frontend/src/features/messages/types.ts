/** Reaction keys the server accepts (services/websocket_config.py `ALLOWED_REACTIONS`) and how they show. */
export const REACTIONS = {
  thumbs_up: '👍',
  love: '❤️',
  laugh: '😂',
  wow: '😮',
  sad: '😢',
  fire: '🔥',
  clap: '👏',
  pray: '🙏',
  thumbs_down: '👎',
  angry: '😡',
} as const
export type ReactionKey = keyof typeof REACTIONS

/** `{ love: { count: 2, users: [3, 9] } }` */
export type ReactionMap = Record<string, { count: number; users: number[] }>

export type ResourceType = 'image' | 'video' | 'audio' | 'document' | 'file'

/** An attachment, as returned by the upload route and stored on the message. */
export interface Resource {
  id?: string
  url: string
  type: ResourceType
  filename?: string
  size?: number
  cloudinary_public_id?: string
}

/** services/message_serializer.py `serialize_message`, for the signed-in viewer. */
export interface DirectMessage {
  id: number
  sender_id: number
  receiver_id: number
  body: string | null
  status: string
  reactions: ReactionMap
  resources: Resource[]
  sent_at: string | null
  is_read: boolean
  read_at: string | null
  from_me: boolean
  is_deleted: boolean
  client_temp_id: string | null
}

/** A message in the thread cache. `local` marks one that only exists on this device so far. */
export interface ThreadMessage extends DirectMessage {
  local?: 'sending' | 'failed'
  error?: string
}

export interface ThreadPage {
  /** Oldest first within the page. */
  messages: ThreadMessage[]
  hasMore: boolean
  /** Pass as `before_id` to load the next older page. */
  nextBeforeId: number | null
}

export interface Partner {
  id: number
  username: string
  name: string
  avatar: string | null
  last_active: string | null
}

export interface LastMessage {
  id: number
  preview: string
  sent_at: string | null
  body: string | null
  is_read: boolean
  is_deleted: boolean
  from_me: boolean
  resources: Resource[] | null
}

export interface Conversation {
  partner: Partner
  partner_online: boolean
  unread_count: number
  is_blocked_by_me: boolean
  blocked_by_partner: boolean
  last_message: LastMessage | null
}

/** GET /student/messages/conversations. */
export interface ConversationsData {
  conversations: Conversation[]
  total_unread: number
  total_conversations: number
}

/** GET /student/messages/conversation/<partner_id> (`data`). */
export interface ThreadResponse {
  messages: DirectMessage[]
  is_blocked_by_me: boolean
  blocked_by_partner: boolean
  pagination: { limit: number; has_more: boolean; next_before_id: number | null }
}

/** GET /student/messages/can-message/<user_id>. */
export interface CanMessage {
  can_message: boolean
  reason: string
  can_connect?: boolean
}

/** Socket `error` payload for a failed event. */
export interface SocketErrorPayload {
  message: string
  code?: string
  event?: string
  client_temp_id?: string
}

/** GET /student/messages/search item. */
export interface MessageSearchHit {
  message_id: number
  partner: { id: number; username: string; name: string }
  body: string
  sent_at: string
  from_me: boolean
}

export type SharedMediaType = 'all' | 'images' | 'videos' | 'documents' | 'links'

export interface SharedMediaItem {
  url: string
  type: 'images' | 'videos' | 'documents' | 'links'
  name: string | null
  size: number | null
  message_id: number
  sent_at: string
  from_me: boolean
}

/** GET /student/messages/shared-media/<partner_id> (`data`). */
export interface SharedMedia {
  media: SharedMediaItem[]
  counts: { images: number; videos: number; documents: number; links: number; total: number }
  pagination: { page: number; pages: number; has_next: boolean }
}
