/** Checked against `routes/student/learnora/__init__.py`. */
export const MODES = [
  { value: 'fast_response', label: 'Quick answer' },
  { value: 'deep_think', label: 'Think it through' },
  { value: 'explain', label: 'Explain simply' },
  { value: 'programming', label: 'Programming help' },
  { value: 'research', label: 'Research' },
  { value: 'summarize', label: 'Summarize' },
] as const
export type Mode = (typeof MODES)[number]['value']

export interface Attachment {
  filename: string
  url: string
  size: number
  mime_type: string
  type: 'image' | 'document' | 'code' | string
}

/** Stored content is a string, or a list of parts when the turn carried images. */
export type MessageContent = string | { type?: string; text?: string }[]

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: MessageContent
  timestamp: string
  attachments?: Attachment[]
  /** `false` means the reply was cut short and can be continued. */
  is_complete?: boolean
  is_continue?: boolean
}

export interface ConversationSummary {
  conversation_id: number
  title: string | null
  total_messages: number
  tokens_used: number
  is_last_message_complete: boolean
  last_message_at: string | null
  created_at: string | null
}

export interface ConversationPage {
  id: number
  title: string | null
  messages: ChatMessage[]
  pagination: { page: number; per_page: number; total_messages: number; has_more: boolean }
  total_messages: number
  tokens_used: number
  is_last_message_complete: boolean
  last_message_at: string | null
  created_at: string | null
}

export interface Quota {
  daily_used: number
  daily_limit: number
  remaining: number
}

/** What the stream's `data:` lines mean, after parsing. */
export type StreamEvent =
  | { kind: 'start'; model?: string; provider?: string }
  | { kind: 'content'; text: string }
  | { kind: 'provider_switch'; provider?: string }
  | { kind: 'error'; message: string; code?: string }
  | { kind: 'done'; complete: boolean; canContinue: boolean; code?: string; quota?: Quota }
  | { kind: 'ignored' }
